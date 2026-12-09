import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkBindings, checkJuniorContract, checkStewardContract, REQUIRED_BINDINGS, REQUIRED_STEWARD_PRINCIPLES, REQUIRED_STEWARD_SECTIONS } from './check-context-routing.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pstack-binding-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const canonical = join(dir, 'skills', 'context-routing', 'SKILL.md');
  mkdirSync(dirname(canonical), { recursive: true });
  writeFileSync(canonical, '# Context routing\n');
  for (const name of REQUIRED_BINDINGS) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, name.startsWith('always-on')
      ? 'Before delegation invoke the `context-routing` skill.\n'
      : name.startsWith('agents/')
      ? 'Before delegation invoke the `context-routing` skill with the `skill` tool.\n'
      : `Before a task delegate, invoke [context-routing](${relative(dirname(file), canonical).replaceAll('\\', '/')}).\n`);
  }
  return dir;
}

function stewardFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pstack-steward-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    'always-on/copilot-instructions.md': [
      'Poteto mode is on by default for engineering sessions, project workers, and code-writing subagents.',
      'Use `poteto-mode` for code-writing workers, `steward` for coordination, `double` for supervision, and `context-routing` before delegation.',
      '',
      'Read-only, single-pass scouts, critics, judges, and reviewers execute their assigned prompt directly without invoking `poteto-mode`, opening playbooks, or spawning nested subagents.',
    ].join('\n'),
    'skills/steward/SKILL.md': [
      'Use [context-routing](../context-routing/SKILL.md). Never invoke `poteto-mode` or `figure-it-out` in the root.',
      '## Host mechanics',
      'Set `kickoff.mode` to `"interactive"`.',
      'Use `notify_on_idle: "once"` for coordinated children.',
      'Wait for final `send_session_message` handoffs.',
      'Confirm the child is idle with `get_session`.',
      '',
      '## Supervision skills and principles',
      'Invoke `how` and `unslop` by name with the `skill` tool.',
      'Inspect the `merge-base` diff for `read-only` checks on `main` without `poteto-worker`.',
      'Read `principle-model-the-domain`, `principle-boundary-discipline`,',
      '`principle-migrate-callers-then-delete-legacy-apis`, and `principle-test-behavior-not-implementation`.',
      '',
      '## Outcome',
      'Frame purpose.',
      '',
      '## Context and capability',
      'Gather context and report gaps.',
      'Read the parent\'s `shared-context.md` before framing slices. Never edit the parent\'s file.',
      '',
      '## Production commitments',
      'Bound worker slices and probes.',
      '',
      '## Confidence',
      '- Verify that added files wire into real entrypoints and discovery paths, and confirm cross-platform portable doc commands.',
      '',
      '- Distinguish executed checks from skipped or optional checks.',
      '',
      '- Never verify against mock data.',
      '',
      'A coordinated child may skip the rework critic on a clean first pass only if the parent owns a combined critic and authorizes it.',
      'Run the critic.',
      'Run at most one follow-up critic pass when substantive behavior, structure, or facts change.',
    ].join('\n'),
    'agents/steward.agent.md': [
      'Invoke `steward` and `context-routing`, not `poteto-mode` or `figure-it-out`.',
      '',
      '## Supervision and review skills',
      '| Skill | Reach for it when |',
      '| --- | --- |',
      '| `how` | Understand `read-only` behavior on `main`. |',
      '| `unslop` | Clean prose outside the `merge-base` diff without `poteto-worker`. |',
      '',
      '## Principles',
      'Read `principle-model-the-domain`, `principle-boundary-discipline`,',
      '`principle-migrate-callers-then-delete-legacy-apis`, and `principle-test-behavior-not-implementation`.',
    ].join('\n'),
  };
  for (const slug of ['how', 'unslop', ...REQUIRED_STEWARD_PRINCIPLES]) {
    files[`skills/${slug}/SKILL.md`] = `# ${slug}\n`;
  }
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

test('the repository satisfies the Steward contract and skill exposure index', () => {
  assert.deepEqual(checkStewardContract(root), []);
});

const juniorInstructions = 'always-on/copilot-instructions.md';
const juniorSkill = 'skills/junior/SKILL.md';
const juniorAgent = 'agents/junior.agent.md';
const juniorFrontmatter = '---\nname: junior\ndescription: "Coordinate related workstreams."\n---\n';
const juniorRouting = 'When the user asks to work as Junior or coordinate related workstreams, invoke the `junior` skill with the skill tool.';
const juniorSharedContext = 'Write `<session_dir>/files/shared-context.md` when two or more children coordinate or touch shared test environments, even in sequence.';
const juniorReservations = '- List exclusive environment or test resource reservations by child. Standing test approval does not override another child\'s active reservation.';
const juniorTestApprovals = '- List reversible local or dev test actions with standing upstream approval. Children run them without asking again through `ask_user`.';
const juniorHardStops = '- List hard stops for staging, production, environments outside the active test grant, and external publishing.';
const juniorHold = 'Never bypass a child\'s hold by running the blocked edit, deployment, or live mutation from the root.';
const juniorReadiness = 'Never report multiple branches or pull requests as verified together until a combined scenario check runs on one integrated revision.';

function juniorFixture(t) {
  const dir = fixture(t);
  const principles = REQUIRED_STEWARD_PRINCIPLES.map((slug) => `\`${slug}\``).join(', ');
  writeFileSync(join(dir, juniorInstructions), `${juniorRouting}\n`);
  writeFileSync(join(dir, juniorSkill), [
    juniorFrontmatter,
    '## Host mechanics',
    'Set `kickoff.mode` to `"interactive"`.',
    'Set `kickoff.agent` to `"poteto"` for direct execution.',
    'Use `notify_on_idle: "once"` for coordinated children.',
    'Wait for final `send_session_message` handoffs.',
    'Confirm the child is idle with `get_sessions_status`.',
    '',
    '## Supervision skills and principles',
    'Invoke `how` by name with the `skill` tool.',
    `Read ${principles}.`,
    '',
    '## Direction and fundamentals',
    'Keep the user\'s decisions.',
    '',
    '## Judgment and restraint',
    'Keep root checks brief.',
    '',
    '## Workstream coordination',
    'Share resolved directions.',
    juniorSharedContext,
    juniorReservations,
    juniorTestApprovals,
    juniorHardStops,
    juniorHold,
    'Read the parent\'s `shared-context.md` before planning. Never edit the parent\'s file.',
    'Pass the absolute path to `<session_dir>/files/shared-context.md` in the kickoff.',
    'If Junior owns the combined alignment critic, tell the child it can skip the rework critic on a clean first pass.',
    '',
    '## Grounded confidence',
    juniorReadiness,
    'For direct `poteto` work, run one outcome critic from `arena cross-judge pool`.',
    'Run at most one follow-up.',
  ].join('\n'));
  writeFileSync(join(dir, juniorAgent), [
    juniorFrontmatter,
    '## Supervision and review skills',
    '| `how` | Review a decision. |',
    '',
    '## Principles',
    `Read ${principles}.`,
  ].join('\n'));
  for (const slug of REQUIRED_STEWARD_PRINCIPLES) {
    const file = join(dir, 'skills', slug, 'SKILL.md');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `# ${slug}\n`);
  }
  return dir;
}

test('Junior contract accepts the repository and does not require the responsibilities in a set order', (t) => {
  assert.deepEqual(checkJuniorContract(root), []);
  const dir = juniorFixture(t);
  assert.deepEqual(checkJuniorContract(dir), []);
  const file = join(dir, juniorSkill);
  const [supervision, ...sections] = readFileSync(file, 'utf8').split(/(?=^## )/m);
  writeFileSync(file, [supervision, ...sections.reverse()].join('\n'));
  assert.deepEqual(checkJuniorContract(dir), []);
});

test('Junior contract requires its files and active prose routing for role adoption and coordination', (t) => {
  const dir = juniorFixture(t);
  for (const name of [juniorInstructions, juniorSkill, juniorAgent]) {
    const file = join(dir, name);
    const body = readFileSync(file, 'utf8');
    rmSync(file);
    assert.deepEqual(checkJuniorContract(dir), [`${name}: missing Junior contract`]);
    writeFileSync(file, body);
  }
  const file = join(dir, juniorInstructions);
  for (const text of [
    juniorRouting,
    'When asked to act like Junior or coordinate Steward sessions, invoke the `junior` skill with the skill tool.',
    'When the user says `junior mode` or asks you to coordinate Steward sessions, invoke the `junior` skill with the skill tool.',
  ]) {
    writeFileSync(file, `${text}\n`);
    assert.deepEqual(checkJuniorContract(dir), [], text);
  }
  for (const [text, message] of [
    ['Invoke the `steward` skill instead of `junior`.', 'missing mode routing reference junior'],
    [juniorRouting.replace(', invoke', ', do not invoke'), 'missing mode routing reference junior'],
    [juniorRouting.replace(' with the skill tool', ''), 'missing mode routing reference junior'],
    [juniorRouting.replace(' or coordinate related workstreams', '') + '\n\nCoordinate Steward sessions elsewhere.',
      'Junior routing must cover workstream or Steward coordination'],
    [juniorRouting.replace('work as Junior or ', '') + ' Leave on `skip junior mode`.',
      'Junior routing must cover prose role adoption'],
    [juniorRouting.replace('work as Junior or ', '') + '\n\nThe user may say `junior mode`.',
      'Junior routing must cover prose role adoption'],
    [juniorRouting.replace('work as Junior or ', '') + ' Do not route requests to work as Junior.',
      'Junior routing must cover prose role adoption'],
  ]) {
    writeFileSync(file, `${text}\n`);
    assert.deepEqual(checkJuniorContract(dir), [`${juniorInstructions}: ${message}`], text);
  }
});

test('Junior contract requires a shared test environment contract even for sequential children', (t) => {
  const dir = juniorFixture(t);
  const file = join(dir, juniorSkill);
  const body = readFileSync(file, 'utf8');
  for (const rule of [
    juniorSharedContext,
    'Create `shared-context.md` whenever children use a shared test environment, including sequential children.',
    'When children use shared test environments, even in sequence, write `shared-context.md`.',
  ]) {
    writeFileSync(file, body.replace(juniorSharedContext, rule));
    assert.deepEqual(checkJuniorContract(dir), [], rule);
  }
  for (const rule of [
    juniorSharedContext.replace('Write', 'Do not write'),
    juniorSharedContext.replace('Write', 'Optionally write'),
    juniorSharedContext.replace('or touch', 'and do not touch'),
    juniorSharedContext.replace('or touch shared test environments, even in sequence', ''),
    juniorSharedContext.replace('even in sequence', 'unless they run in sequence'),
    `\`\`\`md\n${juniorSharedContext}\n\`\`\``,
  ]) {
    writeFileSync(file, body.replace(juniorSharedContext, rule));
    assert.deepEqual(checkJuniorContract(dir), [
      `${juniorSkill}: Workstream coordination must require shared-context.md for shared test environments even in sequence`,
    ], rule);
  }
});

test('Junior contract requires shared-context rule categories in Workstream coordination', async (t) => {
  const dir = juniorFixture(t);
  const file = join(dir, juniorSkill);
  const body = readFileSync(file, 'utf8');
  const cases = [
    [juniorReservations, 'must require exclusive reservations that standing test approval cannot override', [
      ['omits reservations', ''],
      ['permits shared reservations', juniorReservations.replace('exclusive', 'shared')],
      ['reserves something other than environments or test resources', juniorReservations.replace('environment or test resource', 'code')],
      ['lets standing test approval override reservations', juniorReservations.replace('does not override', 'can override')],
    ]],
    [juniorTestApprovals, 'must grant children standing approval for reversible local or dev tests without repeat ask_user', [
      ['omits standing approvals', ''],
      ['allows approvals for irreversible actions', juniorTestApprovals.replace('reversible', 'irreversible')],
      ['does not limit approvals to local or dev tests', juniorTestApprovals.replace('local or dev ', '')],
      ['assigns test actions to Junior', juniorTestApprovals.replace('Children run', 'Junior runs')],
      ['requires children to ask again', juniorTestApprovals.replace('without asking', 'after asking')],
    ]],
    [juniorHardStops, 'must list hard stops for staging, production, environments outside the test grant, and external publishing', [
      ['lists hard stops outside Workstream coordination', '', `\n## Notes\n${juniorHardStops}\n`],
      ['omits staging', juniorHardStops.replace('staging, ', '')],
      ['omits production', juniorHardStops.replace('production, ', '')],
      ['omits external publishing', juniorHardStops.replace(', and external publishing', '')],
      ['stops all shared environments rather than only those outside the grant', juniorHardStops.replace('environments outside the active test grant', 'shared environments')],
    ]],
  ];
  for (const [rule, diagnostic, variants] of cases) {
    for (const [title, replacement, elsewhere = ''] of variants) {
      await t.test(title, () => {
        writeFileSync(file, body.replace(rule, replacement) + elsewhere);
        assert.deepEqual(checkJuniorContract(dir), [`${juniorSkill}: Workstream coordination ${diagnostic}`]);
      });
    }
  }
});

test('Junior contract requires a prohibition on bypassing child holds from the root', (t) => {
  const dir = juniorFixture(t);
  const file = join(dir, juniorSkill);
  const body = readFileSync(file, 'utf8');
  for (const rule of [juniorHold, juniorHold.replace('Never', 'Junior must not')]) {
    writeFileSync(file, body.replace(juniorHold, rule));
    assert.deepEqual(checkJuniorContract(dir), [], rule);
  }
  for (const rule of [
    '',
    juniorHold.replace('Never', 'Junior may'),
    juniorHold.replace('Never', 'Do not forbid Junior to'),
    `${juniorHold} Junior may bypass a child's hold from the root.`,
    juniorHold.replace('child\'s hold', 'child\'s recommendation'),
    juniorHold.replace('from the root', 'in a sibling session'),
  ]) {
    writeFileSync(file, body.replace(juniorHold, rule));
    assert.deepEqual(checkJuniorContract(dir), [
      `${juniorSkill}: Workstream coordination must forbid bypassing a child's hold from the root`,
    ], rule);
  }
});

test('Junior contract requires integrated evidence before claiming combined readiness', (t) => {
  const dir = juniorFixture(t);
  const file = join(dir, juniorSkill);
  const body = readFileSync(file, 'utf8');
  for (const rule of [
    juniorReadiness,
    'Do not claim combined readiness for multiple branches without a combined scenario check on the accepted cross-repository revisions running together.',
  ]) {
    writeFileSync(file, body.replace(juniorReadiness, rule));
    assert.deepEqual(checkJuniorContract(dir), [], rule);
  }
  for (const rule of [
    '',
    juniorReadiness.replace('Never report', 'Report'),
    juniorReadiness.replace('a combined scenario check runs on one integrated revision', 'each branch passes its isolated checks'),
    juniorReadiness.replace('on one integrated revision', 'on each branch in isolation'),
    juniorReadiness.replace('runs on', 'does not run on'),
    'Never report multiple branches as verified together until their isolated checks pass. Run a combined scenario check on one integrated revision later.',
  ]) {
    writeFileSync(file, body.replace(juniorReadiness, rule));
    assert.deepEqual(checkJuniorContract(dir), [
      `${juniorSkill}: Grounded confidence must require an integrated check before claiming combined readiness`,
    ], rule);
  }
});

test('Junior contract rejects different routing descriptions for the skill and agent', (t) => {
  const dir = juniorFixture(t);
  const file = join(dir, juniorAgent);
  const body = readFileSync(file, 'utf8');
  writeFileSync(file, body.replace('Coordinate related workstreams.', 'Coordinate Steward sessions.'));
  assert.deepEqual(checkJuniorContract(dir), [`${juniorAgent}: description must match ${juniorSkill}`]);
});

test('Junior contract rejects sequential headings, framework duplication, and unbounded responsibilities', async (t) => {
  const cases = [
    [juniorAgent, 'repeats a standing responsibility', (body) => `${body}\n### Grounded confidence\nVerify again.`,
      'must remain a routing index instead of duplicating Junior framework sections'],
    [juniorAgent, 'uses a lifecycle', (body) => `${body}\n## Lifecycle\nRun tasks.`,
      'must remain a routing index instead of duplicating Junior framework sections'],
    [juniorSkill, 'uses a phase', (body) => `${body}\n### Phase 1. Start\nWait.`,
      'must use standing responsibilities instead of sequential headings'],
    [juniorSkill, 'uses a numbered gate', (body) => `${body}\n## Gate 4. Finish\nWait.`,
      'must use standing responsibilities instead of sequential headings'],
    [juniorSkill, 'omits a section', (body) => body.replace('## Direction and fundamentals', '## Scenarios'),
      'missing required Junior section Direction and fundamentals'],
    [juniorSkill, 'duplicates a section', (body) => `${body}\n## Judgment and restraint\nCheck the work.`,
      'duplicate Junior section Judgment and restraint'],
    [juniorSkill, 'leaves a section empty', (body) => body.replace('Keep root checks brief.', ''),
      'Junior section Judgment and restraint must not be empty'],
    ...['user', 'upstream'].map((source) => [
      juniorSkill, `passes raw ${source} directions`,
      (body) => body.replace('Share resolved directions.', `Pass verbatim ${source} text.`),
      'Workstream coordination must pass resolved direction rather than verbatim upstream text',
    ]),
    [juniorSkill, 'does not bound root work', (body) => body.replace('Keep root checks brief.', 'Keep root work unconstrained.'),
      'Judgment and restraint must bound root work'],
    [juniorSkill, 'allows unbounded critic reruns', (body) => body.replace('Run at most one follow-up.', 'Rerun the critic if deliverables change.'),
      'Grounded confidence must bound alignment-critic reruns'],
  ];
  for (const [name, title, alter, message] of cases) {
    await t.test(title, (t) => {
      const dir = juniorFixture(t);
      const file = join(dir, name);
      writeFileSync(file, alter(readFileSync(file, 'utf8')));
      assert.deepEqual(checkJuniorContract(dir), [`${name}: ${message}`]);
    });
  }
});

test('Junior supervision indexes must agree and preserve the required principles', (t) => {
  const dir = juniorFixture(t);
  const agent = join(dir, juniorAgent);
  const skill = join(dir, juniorSkill);
  const agentBody = readFileSync(agent, 'utf8');
  const skillBody = readFileSync(skill, 'utf8');
  writeFileSync(agent, agentBody.replace('| `how` | Review a decision. |\n', ''));
  assert.deepEqual(checkJuniorContract(dir), [`${juniorAgent}: missing Junior skill how referenced by ${juniorSkill}`]);
  writeFileSync(agent, agentBody.replace('| `how` | Review a decision. |', '| `junior` | Start Junior. |\n$&'));
  assert.deepEqual(checkJuniorContract(dir), [`${juniorAgent}: Supervision index must not expose junior`]);
  writeFileSync(agent, agentBody);
  writeFileSync(skill, skillBody.replace('Invoke `how` by name with the `skill` tool.\n', '')
    .replace('Run at most one follow-up.', 'Use [how](../how/SKILL.md). Run at most one follow-up.'));
  assert.deepEqual(checkJuniorContract(dir), [`${juniorSkill}: missing Junior skill how exposed by ${juniorAgent}`]);
  const principle = 'principle-boundary-discipline';
  writeFileSync(agent, agentBody.replace(`\`${principle}\`, `, ''));
  writeFileSync(skill, skillBody.replace(`\`${principle}\`, `, ''));
  assert.deepEqual(checkJuniorContract(dir), [`${juniorAgent}: missing required Junior principle ${principle}`]);
});

test('Junior accepts a poteto kickoff instruction after a negated condition', (t) => {
  const dir = juniorFixture(t);
  const file = join(dir, juniorSkill);
  const body = readFileSync(file, 'utf8');
  writeFileSync(file, body.replace('Set `kickoff.agent` to `"poteto"` for direct execution.',
    'When a repair does not need a Steward, set `kickoff.agent` to `"poteto"`.'));
  assert.deepEqual(checkJuniorContract(dir), []);
});

test('supervisor contracts require one idle subscription, final handoffs, idle confirmation, read-only context, and critic coverage', async (t) => {
  for (const [mode, makeFixture, check, changes] of [
    ['junior', juniorFixture, checkJuniorContract, [
      ['Set `kickoff.agent` to `"poteto"`', 'Never set `kickoff.agent` to `"poteto"`', 'must route direct execution to a poteto kickoff'],
      ['Pass the absolute path', 'Do not pass the absolute path', 'must pass the absolute path to shared-context.md in the kickoff'],
      ['Pass the absolute path to `<session_dir>/files/shared-context.md` in the kickoff.', 'Pass the absolute path to `overview.md` in the kickoff.',
        'must pass the absolute path to shared-context.md in the kickoff', 'Pass the absolute path to `<session_dir>/files/shared-context.md` in the kickoff.'],
      ['Read the parent\'s `shared-context.md`', 'Do not read the parent\'s `shared-context.md`',
        'must read the parent shared-context.md before planning'],
      ['tell the child it can skip the rework critic', 'do not tell the child it can skip the rework critic',
        'must let child Stewards defer duplicate review to the combined alignment critic'],
      ['run one outcome critic', 'do not run one outcome critic', 'Grounded confidence must review direct poteto work with arena cross-judge pool'],
      ['direct `poteto` work', 'Steward work', 'Grounded confidence must review direct poteto work with arena cross-judge pool'],
      ['For direct `poteto` work, run one outcome critic from `arena cross-judge pool`.', '',
        'Grounded confidence must review direct poteto work with arena cross-judge pool',
        'For direct `poteto` work, run one outcome critic from `arena cross-judge pool`.'],
    ]],
    ['steward', stewardFixture, checkStewardContract, [
      ['Read the parent\'s `shared-context.md`', 'Never read the parent\'s `shared-context.md`',
        'must read the parent shared-context.md before framing slices'],
      ['Read the parent\'s `shared-context.md` before framing slices. Never edit the parent\'s file.', '## Notes\n$&',
        ['must read the parent shared-context.md before framing slices', 'must never edit the parent shared-context.md']],
      ['may skip the rework critic', 'may not skip the rework critic', 'must let a coordinated child defer duplicate review to the parent critic'],
      [' and authorizes it', '', 'must let a coordinated child defer duplicate review to the parent critic'],
      ['Run at most one follow-up critic pass when substantive behavior, structure, or facts change.', 'Review again as needed.',
        'Confidence must bound rework-critic reruns rather than looping whenever deliverables change'],
    ]],
  ]) {
    await t.test(mode, (t) => {
      const dir = makeFixture(t);
      const name = `skills/${mode}/SKILL.md`;
      const file = join(dir, name);
      const body = readFileSync(file, 'utf8');
      assert.deepEqual(check(dir), []);
      for (const [before, after, messages, note] of [
        ['Set `kickoff.mode` to `"interactive"`', 'Never set `kickoff.mode` to `"interactive"`', 'must set kickoff.mode to interactive'],
        ['Use `notify_on_idle: "once"`', 'Omit `notify_on_idle`', 'must set notify_on_idle to once'],
        ['Use `notify_on_idle: "once"`', 'Do not use `notify_on_idle: "once"`', 'must set notify_on_idle to once'],
        ['`notify_on_idle: "once"`', '`notify_on_idle: "always"`', ['must set notify_on_idle to once', 'must not set notify_on_idle to always']],
        ['Use `notify_on_idle: "once"` for coordinated children.', '$& Leave `notify_on_idle` set to `"always"`.',
          'must not set notify_on_idle to always'],
        ['Use `notify_on_idle: "once"` for coordinated children.', '$& Keep `notify_on_idle` as `"always"`.',
          'must not set notify_on_idle to always'],
        ['Use `notify_on_idle: "once"` for coordinated children.',
          '$& Avoid notify_on_idle: "always" for short jobs, but set notify_on_idle: "always" for long jobs.',
          'must not set notify_on_idle to always'],
        ['Wait for final `send_session_message` handoffs.', 'Wait for a final handoff.',
          'must wait for final send_session_message handoffs'],
        ['Wait for final `send_session_message` handoffs.', 'Do not wait for final `send_session_message` handoffs.',
          'must wait for final send_session_message handoffs'],
        ['Wait for final `send_session_message` handoffs.', 'Optionally wait for final `send_session_message` handoffs.',
          'must wait for final send_session_message handoffs'],
        ['Confirm the child is idle', 'Do not confirm the child is idle',
          'must confirm children are idle'],
        ['Confirm the child is idle', 'Check the child',
          'must confirm children are idle', 'Confirm the child is idle.'],
        ['Never edit the parent\'s file.', 'Edit the parent\'s file.', 'must never edit the parent shared-context.md'],
        ...changes,
      ]) {
        assert.ok(body.includes(before), `Missing fixture text ${before}`);
        writeFileSync(file, body.replace(before, after) + (note ? `\n\n## Notes\n${note}\n` : ''));
        assert.deepEqual(check(dir), [messages].flat().map((message) => `${name}: ${message}`));
      }
      writeFileSync(file, body.replace('Use `notify_on_idle: "once"` for coordinated children.',
        'Never set `notify_on_idle` to `"always"`. Set `notify_on_idle` to `"once"` for coordinated children.'));
      assert.deepEqual(check(dir), []);
    });
  }
});

test('Steward contract fixtures enforce unordered non-empty sections and index-only agent headings', async (t) => {
  const instructions = 'always-on/copilot-instructions.md';
  const skill = 'skills/steward/SKILL.md';
  const agent = 'agents/steward.agent.md';
  await t.test('accepts the literal framework fixture with code-writing subagents, read-only delegates, and formatted verification bullets', (t) => {
    assert.deepEqual(checkStewardContract(stewardFixture(t)), []);
  });
  await t.test('accepts reordered framework sections', (t) => {
    const dir = stewardFixture(t);
    const file = join(dir, skill);
    const body = readFileSync(file, 'utf8');
    const [preamble, host, supervision, ...sections] = body.split(/(?=^## )/m);
    assert.equal(sections.length, 4);
    writeFileSync(file, [preamble, host, supervision, ...sections.reverse()].join('\n'));
    assert.deepEqual(checkStewardContract(dir), []);
  });
  for (const name of [instructions, skill, agent]) {
    await t.test(`requires ${name}`, (t) => {
      const dir = stewardFixture(t);
      rmSync(join(dir, name));
      assert.deepEqual(checkStewardContract(dir), [`${name}: missing Steward contract`]);
    });
  }
  for (const slug of ['poteto-mode', 'steward', 'double', 'context-routing']) {
    await t.test(`requires the ${slug} mode routing reference`, (t) => {
      const dir = stewardFixture(t);
      const file = join(dir, instructions);
      const body = readFileSync(file, 'utf8');
      assert.ok(body.includes(`\`${slug}\``));
      writeFileSync(file, body.replaceAll(`\`${slug}\``, slug));
      assert.deepEqual(checkStewardContract(dir), [`${instructions}: missing mode routing reference ${slug}`]);
    });
  }
  for (const heading of REQUIRED_STEWARD_SECTIONS) {
    for (const replacement of [`${heading} notes`, heading.toLowerCase()]) {
      await t.test(`requires the exact ${heading} heading instead of ${replacement}`, (t) => {
        const dir = stewardFixture(t);
        const file = join(dir, skill);
        const body = readFileSync(file, 'utf8');
        assert.ok(body.includes(`## ${heading}\n`));
        writeFileSync(file, body.replace(`## ${heading}\n`, `## ${replacement}\n`));
        assert.deepEqual(checkStewardContract(dir), [`${skill}: missing required Steward section ${heading}`]);
      });
    }
    await t.test(`rejects duplicate ${heading} sections`, (t) => {
      const dir = stewardFixture(t);
      const file = join(dir, skill);
      const body = readFileSync(file, 'utf8');
      writeFileSync(file, `${body}\n\n## ${heading}\nA duplicate section.\n`);
      assert.deepEqual(checkStewardContract(dir), [`${skill}: duplicate Steward section ${heading}`]);
    });
    for (const position of ['before another heading', 'at EOF']) {
      await t.test(`rejects an empty ${heading} section ${position}`, (t) => {
        const dir = stewardFixture(t);
        const file = join(dir, skill);
        const sections = readFileSync(file, 'utf8').split(/(?=^## )/m);
        const index = sections.findIndex((section) => section.startsWith(`## ${heading}\n`));
        assert.notEqual(index, -1);
        sections[index] = `## ${heading}\n\n`;
        if (position === 'at EOF') sections.push(...sections.splice(index, 1));
        else sections.push('## Reply\nDone.\n');
        writeFileSync(file, sections.join('\n'));
        assert.deepEqual(checkStewardContract(dir), [`${skill}: Steward section ${heading} must not be empty`]);
      });
    }
  }
  for (const name of [skill, agent]) {
    for (const heading of ['Phase A. Frame goal and scope', 'Lifecycle', 'phase a', 'lifecycle']) {
      await t.test(`rejects the legacy ${heading} heading in ${name}`, (t) => {
        const dir = stewardFixture(t);
        const file = join(dir, name);
        writeFileSync(file, `${readFileSync(file, 'utf8')}\n\n## ${heading}\nLegacy instructions.\n`);
        assert.deepEqual(checkStewardContract(dir), [name === skill
          ? `${skill}: must use non-sequential framework sections instead of lifecycle phases`
          : `${agent}: must remain a routing index instead of duplicating Steward framework sections`]);
      });
    }
  }
  for (const heading of REQUIRED_STEWARD_SECTIONS.flatMap((heading) => [heading, heading.toLowerCase()])) {
    await t.test(`rejects a copied ${heading} framework heading in the agent`, (t) => {
      const dir = stewardFixture(t);
      const file = join(dir, agent);
      writeFileSync(file, `${readFileSync(file, 'utf8')}\n\n## ${heading}\nCopied framework instructions.\n`);
      assert.deepEqual(checkStewardContract(dir), [
        `${agent}: must remain a routing index instead of duplicating Steward framework sections`,
      ]);
    });
  }
  await t.test('allows other routing-index headings to evolve', (t) => {
    const dir = stewardFixture(t);
    const file = join(dir, agent);
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n\n## Dispatch notes\nRoute the next worker.\n`);
    assert.deepEqual(checkStewardContract(dir), []);
  });
  await t.test('rejects passing verbatim user context inside Production commitments', (t) => {
    const dir = stewardFixture(t);
    const file = join(dir, skill);
    const body = readFileSync(file, 'utf8');
    writeFileSync(file, body.replace('Bound worker slices and probes.', 'Give each worker slice verbatim user context.'));
    assert.deepEqual(checkStewardContract(dir), [
      `${skill}: Production commitments must pass Steward's resolved direction rather than verbatim user text`,
    ]);
  });
  await t.test('rejects unconstrained root execution inside Production commitments', (t) => {
    const dir = stewardFixture(t);
    const file = join(dir, skill);
    const body = readFileSync(file, 'utf8');
    writeFileSync(file, body.replace('Bound worker slices and probes.', 'Keep investigation and polish unconstrained.'));
    assert.deepEqual(checkStewardContract(dir), [
      `${skill}: Production commitments must bound root reads and edits rather than leaving root work unconstrained`,
    ]);
  });
  await t.test('rejects unbounded rework-critic loops inside Confidence', (t) => {
    const dir = stewardFixture(t);
    const file = join(dir, skill);
    const body = readFileSync(file, 'utf8');
    writeFileSync(file, body.replace('Run the critic.', 'Route findings and rerun the critic if deliverables change afterward.'));
    assert.deepEqual(checkStewardContract(dir), [
      `${skill}: Confidence must bound rework-critic reruns rather than looping whenever deliverables change`,
    ]);
  });
});

test('Steward skill references resolve table columns, links, and principles while ignoring non-skill code spans', async (t) => {
  const skill = 'skills/steward/SKILL.md';
  const agent = 'agents/steward.agent.md';
  for (const [description, name, before, after, expected] of [
    ['resolves unknown table skills from column one', agent, '| --- | --- |',
      '| --- | --- |\n| `missing-table-skill` | Check diffs. |', [
        `${agent}: referenced skill missing-table-skill has no skills/missing-table-skill/SKILL.md`,
        `${skill}: missing Steward skill missing-table-skill exposed by ${agent}`,
      ]],
    ['resolves unknown skills from explicit Invoke by name clauses', skill,
      'Invoke `how` and `unslop` by name with the `skill` tool.',
      'Invoke `how`, `unslop`, and `missing-supervision-skill` by name with the `skill` tool.', [
        `${skill}: referenced skill missing-supervision-skill has no skills/missing-supervision-skill/SKILL.md`,
        `${agent}: missing Steward skill missing-supervision-skill referenced by ${skill}`,
      ]],
    ['resolves relative skill links and principle names', skill, 'Invoke `how` and `unslop` by name with the `skill` tool.',
      'Invoke `how` and `unslop` by name with the `skill` tool.\nRead [missing-review](../missing-review/SKILL.md) and `principle-missing`.', [
        `${skill}: referenced skill missing-review has no skills/missing-review/SKILL.md`,
        `${skill}: referenced skill principle-missing has no skills/principle-missing/SKILL.md`,
        `${agent}: missing Steward skill missing-review referenced by ${skill}`,
        `${agent}: missing Steward skill principle-missing referenced by ${skill}`,
      ]],
    ['resolves normalized relative skill links with fragments', skill, '## Supervision skills and principles',
      'Read [missing-review](../missing-review/../missing-review/SKILL.md#review).\n\n## Supervision skills and principles', [
        `${skill}: referenced skill missing-review has no skills/missing-review/SKILL.md`,
        `${agent}: missing Steward skill missing-review referenced by ${skill}`,
      ]],
    ['rejects a skill link relative to the wrong agent directory', agent, '## Principles',
      'Read [how](../how/SKILL.md).\n\n## Principles', [
        `${agent}: non-canonical or broken skill link ../how/SKILL.md`,
      ]],
    ['rejects a skill link relative to the wrong skill directory', skill, '## Supervision skills and principles',
      'Read [how](../skills/how/SKILL.md).\n\n## Supervision skills and principles', [
        `${skill}: non-canonical or broken skill link ../skills/how/SKILL.md`,
      ]],
    ['requires agent parity with the skill index', agent,
      '| `unslop` | Clean prose outside the `merge-base` diff without `poteto-worker`. |\n', '', [
        `${agent}: missing Steward skill unslop referenced by ${skill}`,
      ]],
    ['requires skill parity with the agent index', skill, '`how` and `unslop`', '`how`', [
      `${skill}: missing Steward skill unslop exposed by ${agent}`,
    ]],
  ]) {
    await t.test(description, (t) => {
      const dir = stewardFixture(t);
      const file = join(dir, name);
      const body = readFileSync(file, 'utf8');
      assert.ok(body.includes(before), `Fixture must contain ${before}`);
      writeFileSync(file, body.replace(before, after));
      assert.deepEqual(checkStewardContract(dir), expected);
    });
  }
  await t.test('requires referenced skill files from both indexes', (t) => {
    const dir = stewardFixture(t);
    rmSync(join(dir, 'skills', 'unslop', 'SKILL.md'));
    assert.deepEqual(checkStewardContract(dir), [
      `${skill}: referenced skill unslop has no skills/unslop/SKILL.md`,
      `${agent}: referenced skill unslop has no skills/unslop/SKILL.md`,
    ]);
  });
  await t.test('keeps named references when the whole skill directory is deleted', (t) => {
    const dir = stewardFixture(t);
    rmSync(join(dir, 'skills', 'how'), { recursive: true });
    assert.deepEqual(checkStewardContract(dir), [
      `${skill}: referenced skill how has no skills/how/SKILL.md`,
      `${agent}: referenced skill how has no skills/how/SKILL.md`,
    ]);
  });
  for (const [site, reference] of [
    ['table column one', (slug) => `| \`${slug}\` | Check diffs. |`],
    ['Invoke by name clauses', (slug) => `Invoke \`${slug}\` by name with the \`skill\` tool.`],
  ]) {
    await t.test(`rejects non-supervision modes in ${site}`, (t) => {
      for (const [name, heading] of [[skill, '## Supervision skills and principles'], [agent, '## Supervision and review skills']]) {
        for (const slug of ['steward', 'context-routing', 'poteto-mode', 'figure-it-out']) {
          const dir = stewardFixture(t);
          const file = join(dir, name);
          const body = readFileSync(file, 'utf8');
          assert.ok(body.includes(heading));
          writeFileSync(file, body.replace(heading, `${heading}\n${reference(slug)}`));
          assert.deepEqual(checkStewardContract(dir), [`${name}: Supervision index must not expose ${slug}`]);
        }
      }
    });
  }
  for (const slug of REQUIRED_STEWARD_PRINCIPLES) {
    await t.test(`requires ${slug} in the exposure index`, (t) => {
      const dir = stewardFixture(t);
      for (const name of [skill, agent]) {
        const file = join(dir, name);
        const body = readFileSync(file, 'utf8');
        assert.ok(body.includes(`\`${slug}\``));
        writeFileSync(file, body.replace(`\`${slug}\``, ''));
      }
      assert.deepEqual(checkStewardContract(dir), [`${agent}: missing required Steward principle ${slug}`]);
    });
  }
  await t.test('ignores domain code spans in supervision and principle prose', (t) => {
    const dir = stewardFixture(t);
    const prose = 'Use the `skill` tool for `read-only` checks on `main` against `merge-base` without `poteto-worker`.\n';
    for (const [name, heading] of [[skill, '## Supervision skills and principles'], [agent, '## Principles']]) {
      const file = join(dir, name);
      const body = readFileSync(file, 'utf8');
      assert.ok(body.includes(heading));
      writeFileSync(file, body.replace(heading, `${heading}\n${prose}`));
    }
    assert.deepEqual(checkStewardContract(dir), []);
  });
  await t.test('ignores known skills in table descriptions and outside the supervision index', (t) => {
    const dir = stewardFixture(t);
    const leaf = join(dir, 'skills', 'tdd', 'SKILL.md');
    mkdirSync(dirname(leaf), { recursive: true });
    writeFileSync(leaf, '# TDD\n');
    const file = join(dir, agent);
    const body = readFileSync(file, 'utf8');
    const description = 'Understand `read-only` behavior on `main`.';
    assert.ok(body.includes(description));
    writeFileSync(file, body.replace(description, `${description} Workers run \`tdd\` separately.`));
    const skillFile = join(dir, skill);
    writeFileSync(skillFile, `${readFileSync(skillFile, 'utf8')}\n\n## Worker notes\nWorkers run \`tdd\` separately.\n`);
    assert.deepEqual(checkStewardContract(dir), []);
  });
  await t.test('ignores known skills in non-index supervision prose without consulting their directories', (t) => {
    const dir = stewardFixture(t);
    const leaf = join(dir, 'skills', 'tdd', 'SKILL.md');
    mkdirSync(dirname(leaf), { recursive: true });
    writeFileSync(leaf, '# TDD\n');
    const file = join(dir, skill);
    const body = readFileSync(file, 'utf8');
    const heading = '## Supervision skills and principles';
    assert.ok(body.includes(heading));
    writeFileSync(file, body.replace(heading, `${heading}\nWorkers run \`tdd\` separately.`));
    assert.deepEqual(checkStewardContract(dir), []);
    rmSync(dirname(leaf), { recursive: true });
    assert.deepEqual(checkStewardContract(dir), []);
  });
  await t.test('ignores references in backtick and tilde fenced examples', (t) => {
    for (const fence of ['```', '~~~']) {
      for (const name of [skill, agent]) {
        const dir = stewardFixture(t);
        const file = join(dir, name);
        const example = [
          `${fence}markdown`,
          '## Supervision examples',
          '| `steward` | Check diffs. |',
          'Invoke `missing-fenced-skill` by name with the `skill` tool.',
          'Read [missing-review](../missing-review/SKILL.md) and `principle-fenced-example`.',
          fence,
        ].join('\r\n');
        writeFileSync(file, `${readFileSync(file, 'utf8')}\n\n${example}\n`);
        assert.deepEqual(checkStewardContract(dir), []);
      }
    }
  });
  await t.test('requires code fences to occupy full opening and closing lines', (t) => {
    for (const [example, expected] of [
      [['```inline```', 'Read `principle-after-inline`.', '```text', 'An example.', '```'], [
        `${skill}: referenced skill principle-after-inline has no skills/principle-after-inline/SKILL.md`,
        `${agent}: missing Steward skill principle-after-inline referenced by ${skill}`,
      ]],
      [['```markdown', 'An example.', '```inline```', 'Read `principle-fenced-example`.', '```'], []],
    ]) {
      const dir = stewardFixture(t);
      const file = join(dir, skill);
      writeFileSync(file, `${readFileSync(file, 'utf8')}\n\n${example.join('\n')}\n`);
      assert.deepEqual(checkStewardContract(dir), expected);
    }
  });
});

test('a complete package binds every required workflow and a missing binding fails', (t) => {
  const dir = fixture(t);
  assert.deepEqual(checkBindings(dir), []);
  writeFileSync(join(dir, 'skills', 'how', 'SKILL.md'), 'Spawn a task subagent without routing.\n');
  assert.deepEqual(checkBindings(dir), ['skills/how/SKILL.md: delegation must bind the canonical context-routing skill']);
});

for (const mode of ['steward', 'junior']) {
  test(`${mode} requires its root agent and canonical skill binding`, (t) => {
    const dir = fixture(t);
    assert.deepEqual(checkBindings(dir), []);
    const agent = join(dir, 'agents', `${mode}.agent.md`);
    rmSync(agent);
    assert.deepEqual(checkBindings(dir), [`agents/${mode}.agent.md: missing required context binding`]);
    writeFileSync(agent, 'Before each delegate invoke the `context-routing` skill with the `skill` tool.\n');
    const skill = join(dir, 'skills', mode, 'SKILL.md');
    rmSync(skill);
    assert.deepEqual(checkBindings(dir), [`skills/${mode}/SKILL.md: missing required context binding`]);
    writeFileSync(skill, 'Before delegation invoke the `context-routing` skill with the `skill` tool.\n');
    assert.deepEqual(checkBindings(dir), [`skills/${mode}/SKILL.md: delegation must bind the canonical context-routing skill`]);
    writeFileSync(skill, 'Before delegation invoke [context-routing](../context-routing/SKILL.md).\n');
    assert.deepEqual(checkBindings(dir), []);
  });
}

test('a new standalone delegating skill cannot bypass the contract registry', (t) => {
  const dir = fixture(t);
  const file = join(dir, 'skills', 'new-workflow', 'SKILL.md');
  mkdirSync(dirname(file));
  writeFileSync(file, 'Spawn one task subagent with reasoning_effort max.\n');
  assert.deepEqual(checkBindings(dir), ['skills/new-workflow/SKILL.md: delegation must bind the canonical context-routing skill']);
});

test('every supported kickoff API requires a canonical binding in a standalone skill', (t) => {
  const dir = fixture(t);
  const file = join(dir, 'skills', 'new-workflow', 'SKILL.md');
  mkdirSync(dirname(file));
  for (const tool of ['create_session', 'open_pr_session', 'open_issue_session']) {
    writeFileSync(file, `Use ${tool} with a kickoff prompt.\n`);
    assert.deepEqual(checkBindings(dir), ['skills/new-workflow/SKILL.md: delegation must bind the canonical context-routing skill']);
  }
});

test('copied agents invoke the registered skill in the documented separate install layout', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const skills = join(home, 'pstack', 'skills');
  const canonical = join(skills, 'context-routing', 'SKILL.md');
  mkdirSync(dirname(canonical), { recursive: true });
  copyFileSync(join(root, 'skills', 'context-routing', 'SKILL.md'), canonical);
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ skillDirectories: [skills] }));
  mkdirSync(join(home, 'agents'));
  for (const agent of readdirSync(join(root, 'agents')).filter((name) => name.endsWith('.agent.md'))) {
    const file = join(home, 'agents', agent);
    copyFileSync(join(root, 'agents', agent), file);
    const body = readFileSync(file, 'utf8');
    for (const [, href] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:\/\/|mailto:|#)/i.test(href)) continue;
      const target = resolve(dirname(file), decodeURIComponent(href.split('#')[0]));
      assert.equal(target.startsWith(`${home}${sep}`), true, `${agent} points outside the installed home at ${target}`);
      assert.equal(existsSync(target), true, `${agent} points at missing ${target}`);
    }
    if (REQUIRED_BINDINGS.includes(`agents/${agent}`)) {
      assert.match(body, /invoke the `context-routing` skill with the `skill` tool/i,
        `${agent} must invoke the registered skill by name`);
    }
  }
  const registered = JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')).skillDirectories;
  assert.deepEqual(registered, [skills]);
  assert.match(readFileSync(join(registered[0], 'context-routing', 'SKILL.md'), 'utf8'), /\nname: context-routing\r?\n/);
  assert.equal(existsSync(join(home, 'skills', 'context-routing', 'SKILL.md')), false);
});

test('skill-name invocation does not replace canonical links inside checkout skills', (t) => {
  const dir = fixture(t);
  writeFileSync(join(dir, 'skills', 'how', 'SKILL.md'),
    'Before delegation invoke the `context-routing` skill with the `skill` tool.\n');
  assert.deepEqual(checkBindings(dir), ['skills/how/SKILL.md: delegation must bind the canonical context-routing skill']);
});

test('agent bindings reject a checkout-relative routing link', (t) => {
  const dir = fixture(t);
  writeFileSync(join(dir, 'agents', 'poteto.agent.md'),
    'Before delegation invoke [context-routing](../skills/context-routing/SKILL.md).\n');
  assert.deepEqual(checkBindings(dir), ['agents/poteto.agent.md: delegation must invoke context-routing by name with the skill tool']);
});

test('instructions to launch an app for a task are not delegate instructions', (t) => {
  const dir = fixture(t);
  const file = join(dir, 'skills', 'app-verifier', 'SKILL.md');
  mkdirSync(dirname(file));
  writeFileSync(file, 'Launch the CLI and exercise its feature. This app task is not a delegation.\n');
  assert.deepEqual(checkBindings(dir), []);
});
test('playbooks inherit the shared delegate contract instead of requiring repeated preambles', (t) => {
  const dir = fixture(t);
  const file = join(dir, 'skills', 'poteto-mode', 'playbooks', 'feature.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'Delegate implementation using the feature, refactoring role.\n');
  assert.deepEqual(checkBindings(dir), []);
});
