import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { configurePolicy, loadContextPolicy, resolveRole, routeToolCall } from './context-routing.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const script = fileURLToPath(new URL('./context-routing.mjs', import.meta.url));

function fixture(t, mode = 'adaptive') {
  const dir = mkdtempSync(join(tmpdir(), 'pstack-context-'));
  const home = join(dir, 'home');
  mkdirSync(home);
  copyFileSync(join(root, 'models.default.md'), join(dir, 'models.default.md'));
  copyFileSync(join(root, 'context.default.json'), join(dir, 'context.default.json'));
  if (mode !== null) writeFileSync(join(home, 'pstack-context.json'), JSON.stringify({ schemaVersion: 1, default: mode }));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    root: dir, home,
    write: (name, value) => writeFileSync(join(home, name), typeof value === 'string' ? value : JSON.stringify(value)),
    run: (...args) => spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8', env: { ...process.env, COPILOT_HOME: home },
    }),
  };
}

function request(overrides = {}) {
  return {
    role: 'feature, refactoring',
    model: 'gpt-6.2-sol',
    effort: 'max',
    workload: 'bounded',
    why: 'Read the named helper.',
    inputs: ['scripts\\install-always-on.mjs'],
    support: 'supported',
    source: 'Current exact-model task schema',
    hostContext: true,
    hostSource: 'Current task context_tier schema',
    ...overrides,
  };
}

function event(result, args = {}) {
  return {
    toolName: 'task',
    toolArgs: {
      description: 'Read the helper',
      agent_type: 'general-purpose',
      mode: 'background',
      name: 'pstack-reader',
      ...result.toolArguments,
      prompt: `${result.declaration}\nRead the helper without writing files.`,
      ...args,
    },
  };
}

test('shipped policy requires long context when no personal policy exists', (t) => {
  const f = fixture(t, null);
  const result = resolveRole(request(), f);
  assert.deepEqual(result.toolArguments, {
    model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'long_context',
  });
  assert.deepEqual(result.decision, {
    role: 'feature, refactoring', effectiveModel: 'gpt-6.2-sol', workload: 'bounded',
    policy: 'always_long', evidence: [
      join(f.root, 'context.default.json'), 'Current task context_tier schema', 'Current exact-model task schema',
    ], diagnostics: [], status: 'resolved', tier: 'long_context', reason: 'policy-long',
  });
  assert.deepEqual(routeToolCall(event(result, { context_tier: 'default' }), f).output, {
    modifiedArgs: event(result).toolArgs,
  });
  for (const alias of ['auto', 'inherit-parent']) {
    const resolved = resolveRole(request({ model: alias, effort: undefined, support: 'unknown' }), f);
    assert.equal(resolved.decision.status, 'blocked');
    assert.equal(resolved.decision.reason, 'required-long-unproven');
    assert.equal(Object.hasOwn(resolved, 'toolArguments'), false);
    assert.equal(resolved.decision.effectiveModel, null);
  }
  for (const support of ['unknown', 'unsupported']) {
    const blocked = resolveRole(request({ support }), f);
    assert.equal(blocked.decision.status, 'blocked');
    assert.equal(blocked.decision.reason, 'required-long-unproven');
  }
  f.write('pstack-context.json', { schemaVersion: 1, default: 'adaptive' });
  assert.equal(resolveRole(request(), f).toolArguments.context_tier, 'default');
});

test('supported joint large-corpus work gets long context without changing the model or effort', (t) => {
  const f = fixture(t);
  const result = resolveRole(request({ workload: 'large-corpus' }), f);
  assert.deepEqual(result.toolArguments, {
    model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'long_context',
  });
  assert.equal(result.decision.reason, 'eligible-large-corpus');
});

test('exact role policy overrides the global mode', (t) => {
  const f = fixture(t);
  f.write('pstack-context.json', {
    schemaVersion: 1, default: 'always_long', roles: { 'feature, refactoring': 'default' },
  });
  const result = resolveRole(request({ workload: 'large-corpus' }), f);
  assert.deepEqual(result.toolArguments, {
    model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'default',
  });
  assert.equal(result.decision.reason, 'policy-default');
});

test('always_long ignores workload size but still needs current host and model support', (t) => {
  const f = fixture(t);
  f.write('pstack-context.json', { schemaVersion: 1, default: 'always_long' });
  for (const workload of ['bounded', 'large-corpus']) {
    const supported = resolveRole(request({ workload }), f);
    assert.deepEqual(supported.toolArguments, {
      model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'long_context',
    });
    assert.equal(supported.decision.policy, 'always_long');
    assert.equal(supported.decision.reason, 'policy-long');
    assert.deepEqual(routeToolCall(event(supported, { context_tier: 'default' }), f).output, {
      modifiedArgs: event(supported).toolArgs,
    });
  }
  for (const support of ['unknown', 'unsupported']) {
    const result = resolveRole(request({ support }), f);
    assert.equal(result.decision.status, 'blocked');
    assert.equal(result.decision.reason, 'required-long-unproven');
    assert.equal(Object.hasOwn(result, 'toolArguments'), false);
  }
});

test('fixed policies select the same tier for tasks and every kickoff target regardless of workload', (t) => {
  const f = fixture(t);
  for (const [mode, tier] of [['default', 'default'], ['always_long', 'long_context']]) {
    configurePolicy({ defaultMode: mode }, f);
    for (const workload of ['bounded', 'large-corpus']) {
      for (const target of ['task', 'create_session', 'open_pr_session', 'open_issue_session']) {
        const result = resolveRole(request({ target, workload }), f);
        const args = { model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: tier };
        assert.deepEqual(result.toolArguments, target === 'task' ? args : { kickoff: args });
        if (target === 'create_session') {
          assert.deepEqual(resolveRole(request({ target, workload, sessionFormat: 'native' }), f).toolArguments,
            { model: 'gpt-6.2-sol', reasoningEffort: 'max', contextTier: tier });
        }
      }
    }
  }
  f.write('pstack-context.json', { schemaVersion: 1, roles: { 'feature, refactoring': 'always_long' } });
  assert.deepEqual(resolveRole(request(), f).toolArguments, {
    model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'long_context',
  });
  for (const invalid of [
    { schemaVersion: 1, default: 'long_context' },
    { schemaVersion: 1, roles: { 'feature, refactoring': 'long_context' } },
  ]) {
    f.write('pstack-context.json', invalid);
    assert.throws(() => loadContextPolicy(f), /expected adaptive, default, or always_long/);
  }
});

test('adaptive unknown and unsupported support select default with explicit diagnostics', (t) => {
  const f = fixture(t);
  for (const [support, reason] of [
    ['unknown', 'model-support-unknown'],
    ['unsupported', 'model-long-context-unsupported'],
  ]) {
    const result = resolveRole(request({ workload: 'large-corpus', support }), f);
    assert.deepEqual(result.toolArguments, {
      model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'default',
    });
    assert.equal(result.decision.reason, reason);
    assert.deepEqual(result.decision.diagnostics, [reason]);
  }
});

test('known unavailable models and unproven host fields block rather than replace a model or drop a field', (t) => {
  const f = fixture(t);
  for (const [overrides, reason] of [
    [{ support: 'unavailable' }, 'model-unavailable'],
    [{ hostContext: null }, 'host-context-field-unproven'],
    [{ hostContext: false }, 'host-context-field-unproven'],
  ]) {
    const result = resolveRole(request(overrides), f);
    assert.equal(result.decision.status, 'blocked');
    assert.equal(result.decision.reason, reason);
    assert.equal(Object.hasOwn(result, 'toolArguments'), false);
  }
});

test('Double resolves the original shipped multi-vendor pool without personal overrides', (t) => {
  const f = fixture(t, null);
  const choices = [
    { model: 'claude-opus-5.5', reasoning_effort: 'max', context_tier: 'long_context' },
    { model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'long_context' },
    { model: 'gemini-4-argon', reasoning_effort: 'high', context_tier: 'long_context' },
  ];
  for (const [member, expected] of choices.entries()) {
    const result = resolveRole(request({
      role: 'double verifier', member, model: undefined, effort: undefined, target: 'create_session',
    }), f);
    assert.deepEqual(result.toolArguments, { kickoff: expected });
  }
  assert.deepEqual(resolveRole(request({ model: undefined, effort: undefined }), f).toolArguments, {
    model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'long_context',
  });
});

test('a single-model Double override replaces the entire default pool', (t) => {
  const f = fixture(t, null);
  f.write('pstack-models.md', 'double verifier: gpt-6.2-sol / xhigh\n');
  const launch = request({
    role: 'double verifier', member: 0, model: undefined, effort: undefined, target: 'create_session',
  });
  assert.deepEqual(resolveRole(launch, f).toolArguments, {
    kickoff: { model: 'gpt-6.2-sol', reasoning_effort: 'xhigh', context_tier: 'long_context' },
  });
  assert.throws(() => resolveRole({ ...launch, member: 1 }, f), /invalid panel member/);
});

test('legacy model configuration and mixed panels resolve every member independently', (t) => {
  const f = fixture(t);
  const models = '# budget: unlimited (max)\n'
    + 'arena runners: claude-opus-5.5 / max, gpt-6.2-sol / max, grok-4.7 / xhigh, gemini-3.8-flash / high\n';
  f.write('pstack-models.md', models);
  const states = ['supported', 'supported', 'unknown', 'unsupported'];
  const results = states.map((support, member) => resolveRole({
    role: 'arena runners', member, workload: 'large-corpus', why: 'Compare the same corpus together.',
    inputs: ['skills', 'always-on'], support, source: 'Current per-member tool evidence',
    hostContext: true, hostSource: 'Current task schema',
  }, f));
  assert.deepEqual(results.map((result) => result.toolArguments), [
    { model: 'claude-opus-5.5', reasoning_effort: 'max', context_tier: 'long_context' },
    { model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'long_context' },
    { model: 'grok-4.7', reasoning_effort: 'xhigh', context_tier: 'default' },
    { model: 'gemini-3.8-flash', reasoning_effort: 'high', context_tier: 'default' },
  ]);
  assert.deepEqual(results.map((result) => result.decision.reason), [
    'eligible-large-corpus', 'eligible-large-corpus', 'model-support-unknown', 'model-long-context-unsupported',
  ]);
  assert.equal(readFileSync(join(f.home, 'pstack-models.md'), 'utf8'), models);
});

test('both aliases preserve omitted model and effort and leave task and kickoff identities unresolved', (t) => {
  const f = fixture(t);
  for (const alias of ['auto', 'inherit-parent']) {
    const unknown = resolveRole(request({ model: alias, effort: undefined, workload: 'large-corpus' }), f);
    assert.deepEqual(unknown.toolArguments, { context_tier: 'default' });
    assert.equal(unknown.decision.effectiveModel, null);
    assert.equal(unknown.decision.reason, 'task-model-unresolved');
    const kickoff = resolveRole(request({
      target: 'create_session', model: alias, effort: undefined, workload: 'large-corpus',
    }), f);
    assert.deepEqual(kickoff.toolArguments, { kickoff: { context_tier: 'default' } });
    assert.deepEqual(resolveRole(request({
      target: 'create_session', sessionFormat: 'native', model: alias, effort: undefined, workload: 'large-corpus',
    }), f).toolArguments, { contextTier: 'default' });
    assert.equal(kickoff.decision.reason, 'kickoff-model-unresolved');
  }
});

test('parent capability cannot authorize an omitted model selected by built-in or custom-agent preferences', (t) => {
  const f = fixture(t);
  f.write('settings.json', {
    subagents: { agents: {
      'general-purpose': { model: 'gpt-5.4-mini' },
      'receipt-reader': { model: 'gpt-5.4-mini' },
    } },
  });
  for (const mode of ['adaptive', 'default', 'always_long']) {
    configurePolicy({ defaultMode: mode }, f);
    const known = resolveRole(request({ workload: 'large-corpus' }), f);
    for (const agent_type of ['general-purpose', 'receipt-reader']) {
      const routed = routeToolCall(event(known, {
        agent_type, model: undefined, reasoning_effort: undefined, context_tier: 'long_context',
      }), f);
      assert.equal(routed.decision.effectiveModel, null);
      if (mode === 'always_long') {
        assert.deepEqual(routed.output, {
          permissionDecision: 'deny', permissionDecisionReason: 'pstack context routing: required-long-unproven',
        });
      } else {
        assert.deepEqual(routed.output, { modifiedArgs: event(known, {
          agent_type, model: undefined, reasoning_effort: undefined, context_tier: 'default',
        }).toolArgs });
      }
    }
    for (const alias of ['auto', 'inherit-parent']) {
      const resolved = resolveRole(request({
        model: alias, effort: undefined, workload: 'large-corpus',
      }), f);
      assert.equal(resolved.decision.effectiveModel, null);
      if (mode === 'always_long') {
        assert.equal(resolved.decision.status, 'blocked');
        assert.equal(resolved.decision.reason, 'required-long-unproven');
        assert.equal(Object.hasOwn(resolved, 'toolArguments'), false);
      } else {
        assert.deepEqual(resolved.toolArguments, { context_tier: 'default' });
      }
    }
  }
});

test('parent settings do not enable long context for a bounded child', (t) => {
  const f = fixture(t);
  f.write('settings.json', { contextTier: 'long_context', subagents: { agents: { 'general-purpose': { contextTier: 'long_context' } } } });
  assert.deepEqual(resolveRole(request(), f).toolArguments, {
    model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'default',
  });
});

test('managed task and kickoff binding preserves all other arguments and is idempotent', (t) => {
  const f = fixture(t);
  const result = resolveRole(request({ workload: 'large-corpus' }), f);
  const original = event(result, { context_tier: 'default', extra: { preserved: true } });
  const routed = routeToolCall(original, f);
  assert.deepEqual(routed.output, { modifiedArgs: { ...original.toolArgs, context_tier: 'long_context' } });
  assert.equal(Object.hasOwn(routed.output, 'permissionDecision'), false);
  assert.deepEqual(routeToolCall({ ...original, toolArgs: routed.output.modifiedArgs }, f).output, routed.output);
  const session = resolveRole(request({ target: 'create_session', workload: 'large-corpus' }), f);
  const kickoff = { ...session.toolArguments.kickoff, prompt: `${session.declaration}\nRead the corpus.`, mode: 'autopilot' };
  const args = { name: 'Corpus review', execution_location: 'cloud', kickoff, notify_on_idle: 'once' };
  assert.deepEqual(routeToolCall({ toolName: 'create_session', toolArgs: args }, f).output, {
    modifiedArgs: { ...args, kickoff: { ...kickoff, context_tier: 'long_context' } },
  });
});

test('unmanaged calls remain unchanged even when policy is malformed', (t) => {
  const f = fixture(t);
  f.write('pstack-context.json', '{');
  const ordinary = { toolName: 'task', toolArgs: { name: 'ordinary', prompt: 'Read the helper.', context_tier: 'long_context' } };
  assert.deepEqual(routeToolCall(ordinary, f), {
    scope: 'unmanaged', reason: 'no-pstack-declaration', output: {},
  });
});

test('managed invalid declarations and evidence mismatches cannot look successful', (t) => {
  const f = fixture(t);
  assert.throws(() => routeToolCall({ toolName: 'task', toolArgs: { name: 'pstack-reader', prompt: 'No header' } }, f),
    /needs a PSTACK_CONTEXT_V1 declaration/);
  const launch = event(resolveRole(request(), f));
  assert.throws(() => routeToolCall({ ...launch, toolArgs: { ...launch.toolArgs, prompt: 'PSTACK_CONTEXT_V1 {}\nRead.' } }, f),
    /unknown role/);
  const mismatch = routeToolCall({ ...launch, toolArgs: { ...launch.toolArgs, model: 'claude-opus-5.5' } }, f);
  assert.deepEqual(mismatch.output, {
    permissionDecision: 'deny', permissionDecisionReason: 'pstack context routing: model-support-evidence-mismatch',
  });
});

test('malformed policy, duplicate JSON keys, unknown roles, and malformed legacy model config fail loudly', (t) => {
  const f = fixture(t);
  for (const raw of [
    '{', '{}', '{"schemaVersion":1,"default":"forever"}', '{"schemaVersion":1,"roles":{"retired role":"default"}}',
    '{"schemaVersion":1,"default":"default","default":"adaptive"}', '{"schemaVersion":1,"extra":true}',
  ]) {
    f.write('pstack-context.json', raw);
    assert.throws(() => loadContextPolicy(f));
  }
  f.write('pstack-context.json', { schemaVersion: 1 });
  for (const raw of [
    'feature, refactoring: gpt-6.2-sol / impossible\n', 'feature, refactoring: auto / max\n',
    'bad line\n',
    'feature, refactoring: auto\nfeature, refactoring: inherit-parent\n',
  ]) {
    f.write('pstack-models.md', raw);
    assert.throws(() => resolveRole(request(), f));
  }
});

test('retired valid model-role lines are diagnostic and never rewritten or allowed to block context-only setup', (t) => {
  const f = fixture(t);
  const models = 'how critics: gpt-6.2-sol / max\nfeature, refactoring: gpt-6.2-sol / max\n';
  f.write('pstack-models.md', models);
  configurePolicy({ defaultMode: 'adaptive' }, f);
  const result = resolveRole(request(), f);
  assert.deepEqual(result.toolArguments, { model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'default' });
  assert.deepEqual(result.decision.diagnostics, ['retired-model-role:how critics']);
  assert.equal(readFileSync(join(f.home, 'pstack-models.md'), 'utf8'), models);
  assert.deepEqual(routeToolCall(event(result), f).output, { modifiedArgs: event(result).toolArgs });
  f.write('pstack-models.md', 'how critics: invalid / impossible\n');
  assert.throws(() => resolveRole(request(), f), /invalid model \/ effort/);
});
test('policy-only configuration is idempotent and preserves a full 18-role model map and parent preferences', (t) => {
  const f = fixture(t);
  const models = readFileSync(join(root, 'models.default.md'), 'utf8').match(/```\r?\n([\s\S]*?)\r?\n```/)[1];
  f.write('pstack-models.md', models);
  f.write('settings.json', '{"contextTier":"default"}\n');
  const changed = configurePolicy({ defaultMode: 'adaptive', roles: { 'how explainer': 'default' } }, f);
  assert.deepEqual(changed.policy, { schemaVersion: 1, default: 'adaptive', roles: { 'how explainer': 'default' } });
  const once = readFileSync(changed.policyFile, 'utf8');
  configurePolicy({ defaultMode: 'adaptive', roles: { 'how explainer': 'default' } }, f);
  assert.equal(readFileSync(changed.policyFile, 'utf8'), once);
  assert.equal(loadContextPolicy(f).roles.size, 18);
  assert.equal(readFileSync(join(f.home, 'pstack-models.md'), 'utf8'), models);
  assert.equal(readFileSync(join(f.home, 'settings.json'), 'utf8'), '{"contextTier":"default"}\n');
});

test('role-only updates persist only personal overrides and keep inheriting shipped changes', (t) => {
  const f = fixture(t, null);
  writeFileSync(join(f.root, 'context.default.json'), JSON.stringify({
    schemaVersion: 1, default: 'always_long', roles: { 'how explainer': 'default' },
  }));
  for (const personal of [null, { schemaVersion: 1 }, { schemaVersion: 1, roles: { 'bug-fix': 'adaptive' } }]) {
    if (personal === null) rmSync(join(f.home, 'pstack-context.json'), { force: true });
    else f.write('pstack-context.json', personal);
    const changed = configurePolicy({ roles: { 'swarm workers': 'default' } }, f);
    assert.deepEqual(JSON.parse(readFileSync(changed.policyFile, 'utf8')), {
      schemaVersion: 1, ...(personal ?? {}), roles: { ...personal?.roles, 'swarm workers': 'default' },
    });
    assert.equal(loadContextPolicy(f).policy.default, 'always_long');
  }
  writeFileSync(join(f.root, 'context.default.json'), JSON.stringify({
    schemaVersion: 1, default: 'adaptive', roles: { 'how explainer': 'always_long' },
  }));
  assert.deepEqual(loadContextPolicy(f).policy, {
    schemaVersion: 1, default: 'adaptive',
    roles: { 'how explainer': 'always_long', 'bug-fix': 'adaptive', 'swarm workers': 'default' },
  });
  f.write('pstack-context.json', { schemaVersion: 1, default: 'default' });
  configurePolicy({}, f);
  assert.deepEqual(JSON.parse(readFileSync(join(f.home, 'pstack-context.json'), 'utf8')), {
    schemaVersion: 1, default: 'default',
  });
});

test('the executable resolver returns tool arguments and rejects invalid CLI options', (t) => {
  const f = fixture(t);
  const shown = f.run('show');
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(JSON.parse(shown.stdout).modelFile, join(f.home, 'pstack-models.md'));
  assert.equal(JSON.parse(shown.stdout).personalFile, join(f.home, 'pstack-context.json'));
  const args = [
    'resolve', '--role', 'feature, refactoring', '--workload', 'bounded', '--why', 'Read one helper.',
    '--model', 'gpt-6.2-sol', '--effort', 'max', '--host-context', 'supported', '--host-source', 'Current task schema',
    '--support', 'supported', '--source', 'Current exact-model evidence',
  ];
  const result = f.run(...args);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).toolArguments, {
    model: 'gpt-6.2-sol', reasoning_effort: 'max', context_tier: 'default',
  });

  for (const extra of [['--role', 'bug-fix'], ['--member', '1.5'], ['--nope', 'value'], ['--default', 'adaptive'], ['--parent-model', 'gpt-6.2-sol']]) {
    const failed = f.run(...args, ...extra);
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, '');
    assert.equal(JSON.parse(failed.stderr).status, 'error');
  }
});

test('role discovery and resolution use the same configured panel, including aliases', (t) => {
  const f = fixture(t);
  f.write('pstack-models.md', 'arena runners: gpt-6.2-sol / high, auto\n');
  const shown = f.run('show', '--role', 'arena runners');
  assert.equal(shown.status, 0, shown.stderr);
  assert.deepEqual(JSON.parse(shown.stdout), {
    role: 'arena runners', models: [{ model: 'gpt-6.2-sol', reasoning_effort: 'high' }, { alias: 'auto' }], diagnostics: [],
  });
  for (const [member, expected] of [
    [0, { model: 'gpt-6.2-sol', reasoning_effort: 'high', context_tier: 'default' }],
    [1, { context_tier: 'default' }],
  ]) {
    const resolved = f.run('resolve', '--role', 'arena runners', '--member', String(member),
      '--workload', 'bounded', '--why', 'Read one helper.', '--host-context', 'supported', '--host-source', 'Current schema');
    assert.equal(resolved.status, 0, resolved.stderr);
    assert.deepEqual(JSON.parse(resolved.stdout).toolArguments, expected);
  }
  const defaults = f.run('show', '--role', 'how explainer');
  assert.equal(defaults.status, 0, defaults.stderr);
  assert.deepEqual(JSON.parse(defaults.stdout).models, [{ model: 'claude-opus-5.5', reasoning_effort: 'max' }]);
  const invalid = f.run('show', '--role', 'not a role');
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.match(JSON.parse(invalid.stderr).error, /unknown role/);
});
