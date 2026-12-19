import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { REQUIRED_BINDINGS } from './check-context-routing.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const watchScript = join(root, 'skills', 'double', 'scripts', 'double_watch.py');

function runPy(code, env = {}) {
  return execFileSync('python', ['-c', code], {
    cwd: root,
    env: { ...process.env, COPILOT_HOME: '', ...env, PYTHONDONTWRITEBYTECODE: '1' },
    encoding: 'utf8',
  });
}

function runWatcher(code, env = {}) {
  return runPy(`
import importlib.util, json, os, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
${code}
`, env);
}

function writeEvents(sessionDir, events) {
  writeFileSync(join(sessionDir, 'events.jsonl'), `${events.map((event) => JSON.stringify(event)).join('\n')}\n`);
}

function watcherFixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'double-child-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const sessionDir = join(home, 'session-state', 'steward');
  const outDir = join(sessionDir, 'files', 'double-replay');
  mkdirSync(sessionDir, { recursive: true });
  const run = (...args) => execFileSync('python', [watchScript, 'steward', '--out-dir', outDir, ...args], {
    env: { ...process.env, COPILOT_HOME: home, PYTHONDONTWRITEBYTECODE: '1' },
    encoding: 'utf8',
  });
  const poll = () => {
    run('--once');
    const bundle = join(outDir, 'double-wake-bundle.json');
    return existsSync(bundle) ? JSON.parse(readFileSync(bundle, 'utf8')) : [];
  };
  const cursor = () => JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8'));
  return { home, sessionDir, outDir, run, poll, cursor };
}

const auditHeader = 'ts\tevent_range\ttrigger\tverdict\tclaim\tevidence_pointer\tobserved_fact\n';
const auditRow = (range, verdict = 'VERIFIED', claim = 'claim', evidence = 'artifact', observed = 'observed') => `2026-11-02T00:00:00Z\t${range}\tT1_HUMAN_GATE\t${verdict}\t${claim}\t${evidence}\t${observed}\n`;

test('extract_file_writes parses apply_patch headers and preserves edit/create path when content contains File:', () => {
  const out = runPy(`
import importlib.util, json
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)

patch_arg = "*** Begin Patch\\n*** Update File: src/app.py\\n@@\\n+# File: comment inside hunk\\n+print('ok')\\n*** Add File: tests/test_app.py\\n+assert True\\n*** End Patch\\n"
edit_arg = {"path": "skills/double/scripts/double_watch.py", "old_str": "a\\nFile: fake.py\\nb", "new_str": "c"}
create_arg = {"path": "docs/note.md", "file_text": "Header\\nFile: another_fake.md\\nBody"}

print(json.dumps({
  "patch": [write.path for write in dw.extract_file_writes(patch_arg)],
  "edit": [write.path for write in dw.extract_file_writes(edit_arg)],
  "create": [write.path for write in dw.extract_file_writes(create_arg)],
}))
`);
  assert.deepEqual(JSON.parse(out), {
    patch: ['src/app.py', 'tests/test_app.py'],
    edit: ['skills/double/scripts/double_watch.py'],
    create: ['docs/note.md'],
  });
});

test('extract_range_context captures failed tool error.message and handles explicit null result', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'double-ctx-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lines = [
    JSON.stringify({ type: 'session.start', data: { sessionId: 'sess-1' } }),
    JSON.stringify({
      type: 'tool.execution_complete',
      data: {
        toolCallId: 'call_fail',
        success: false,
        error: { message: 'Error: Failed to find expected lines in src/app.py', code: 'failure' },
      },
    }),
    JSON.stringify({
      type: 'tool.execution_complete',
      data: {
        toolCallId: 'call_null',
        success: false,
        result: null,
        error: { message: 'Null result failure' },
      },
    }),
  ];
  const out = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
lines = ${JSON.stringify(lines)}
ctx = dw.extract_range_context(pathlib.Path(${JSON.stringify(dir)}), lines, 0, 0, len(lines) - 1)
print(json.dumps(ctx["range_events"]))
`);
  assert.deepEqual(JSON.parse(out), [
    {
      event: 1,
      type: 'tool.execution_complete',
      success: false,
      output_truncated: false,
      output_total_chars: 50,
      output_preview: 'Error: Failed to find expected lines in src/app.py',
    },
    {
      event: 2,
      type: 'tool.execution_complete',
      success: false,
      output_truncated: false,
      output_total_chars: 19,
      output_preview: 'Null result failure',
    },
  ]);
});

test('scan_events bundles tool.execution_start shell redirections and tool.execution_complete outputs with their triggering assistant.message', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'double-turn-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sessionDir = join(dir, 'worker-1');
  mkdirSync(sessionDir, { recursive: true });
  const events = [
    { type: 'session.start', data: { sessionId: 'worker-1' } },
    {
      type: 'assistant.message',
      data: {
        content: 'All tests passed and output was written.',
        toolRequests: [{ toolCallId: 'call_1', name: 'powershell', arguments: { command: 'pytest > test_out.txt' } }],
      },
    },
    {
      type: 'tool.execution_start',
      data: {
        toolCallId: 'call_1',
        toolName: 'powershell',
        arguments: { command: 'pytest > test_out.txt' },
        shellToolInfo: { hasWriteFileRedirection: true, possiblePaths: ['test_out.txt'] },
      },
    },
    {
      type: 'tool.execution_complete',
      data: {
        toolCallId: 'call_1',
        success: true,
        result: { content: '12 passed in 0.4s' },
      },
    },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const outDir = join(dir, 'out');
  mkdirSync(outDir, { recursive: true });
  const out = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))
print((pathlib.Path(${JSON.stringify(outDir)}) / "double-wake-bundle.json").read_text(encoding="utf-8"))
`);
  const bundle = JSON.parse(out);
  assert.equal(bundle.length, 1);
  assert.deepEqual(bundle[0].event_range, [0, 3]);
  assert.deepEqual(bundle[0].touched_files, ['test_out.txt']);
  assert.equal(bundle[0].range_events.length, 2);
  assert.equal(bundle[0].range_events[1].output_preview, '12 passed in 0.4s');
});

for (const [writer, requests] of [
  ['edit', [
    { name: 'edit', toolCallId: 'source', arguments: { path: 'src/engine.js', old_str: '1', new_str: '2' } },
    { name: 'edit', toolCallId: 'tests', arguments: { path: 'test/engine.test.mjs', old_str: '1', new_str: '2' } },
  ]],
  ['create', [
    { name: 'create', toolCallId: 'source', arguments: JSON.stringify({ path: 'src/engine.js', file_text: 'export const engine = 2;' }) },
    { name: 'create', toolCallId: 'tests', arguments: { path: 'test/engine.test.mjs', file_text: 'assert.equal(engine, 2);' } },
  ]],
  ['apply_patch', [{
    name: 'apply_patch', toolCallId: 'patch',
    arguments: '*** Begin Patch\n*** Update File: src/engine.js\n@@\n+export const engine = 2;\n*** Add File: test/engine.test.mjs\n+assert.equal(engine, 2);\n*** End Patch\n',
  }]],
  ['shell', [{
    name: 'powershell', toolCallId: 'child-shell',
    arguments: { command: "'export const engine = 2;' > src/engine.js; 'assert.equal(engine, 2);' > test/engine.test.mjs" },
  }]],
]) {
  test(`inline ${writer} writes and outputs reach the root wake without child prose`, (t) => {
    const { sessionDir, poll, cursor } = watcherFixture(t);
    const events = [
      { type: 'session.start', data: { sessionId: 'steward' } },
      { type: 'assistant.message', data: {
        parentToolCallId: 'inline-task', content: 'Verified the child implementation.',
        reasoningText: 'Confirmed private child reasoning.',
        toolRequests: [...requests, { name: 'view', toolCallId: 'read', arguments: { path: 'README.md' } }],
      } },
      ...requests.map((request) => ({ type: 'tool.execution_start', data: {
        ...request, toolName: request.name, parentToolCallId: 'inline-task',
        ...(writer === 'shell' ? { shellToolInfo: {
          hasWriteFileRedirection: true, possiblePaths: ['src/engine.js', 'test/engine.test.mjs', 'src/engine.js'],
        } } : {}),
      } })),
      ...requests.map((request) => ({ type: 'tool.execution_complete', data: {
        toolCallId: request.toolCallId, parentToolCallId: 'inline-task',
        success: true, result: { content: `Saved ${request.toolCallId}.` },
      } })),
      { type: 'tool.execution_complete', data: {
        parentToolCallId: 'inline-task', toolCallId: 'read', toolName: 'view',
        success: true, result: { content: 'Read-only content.' },
      } },
      { type: 'assistant.turn_end', data: { parentToolCallId: 'inline-task' } },
    ];
    writeEvents(sessionDir, events);
    assert.deepEqual(poll(), []);
    assert.deepEqual(cursor().touched, ['src/engine.js', 'test/engine.test.mjs']);
    events.push({ type: 'assistant.message', data: { content: 'Verified the engine passes its tests.' } });
    writeEvents(sessionDir, events);
    const [wake] = poll();
    assert.equal(wake.trigger, 'T1_HUMAN_GATE');
    assert.deepEqual(wake.touched_files, ['src/engine.js', 'test/engine.test.mjs']);
    assert.deepEqual(wake.claims, ['Verified the engine passes its tests.']);
    const children = wake.range_events.filter((event) => event.child);
    assert.deepEqual(children.map((event) => event.parent_tool_call_id), Array(writer === 'shell' ? 1 : requests.length + 1).fill('inline-task'));
    assert.deepEqual(children.flatMap((event) => event.tools || []).map((tool) => tool.name),
      writer === 'shell' ? [] : requests.map((request) => request.name));
    assert.deepEqual(children.filter((event) => event.type === 'tool.execution_complete').map((event) => event.output_preview),
      requests.map((request) => `Saved ${request.toolCallId}.`));
    assert.equal(children.some((event) => 'content' in event || 'reasoning' in event), false);
  });
}

for (const parentToolCallId of [undefined, 'inline-task']) {
  test(`${parentToolCallId ? 'child' : 'root'} shell metadata cannot turn read-only commands or fd duplication into writes`, (t) => {
    const { sessionDir, poll, cursor } = watcherFixture(t);
    const events = [];
    for (const command of [
      'node --test scripts/double-watch.test.mjs 2>&1',
      'node -e "const f = x => y;"',
      'python -c "def f() -> int: return 1"',
      'pytest bar.py',
      'node check.mjs 1>&2',
      'node check.mjs >&1',
      'node check.mjs >&2',
      'node check.mjs > nul',
      'node check.mjs >> "/dev/null" 2>&1',
      'node check.mjs > $null',
      'node check.mjs 2>$null',
      'node check.mjs 2>$NULL',
    ]) {
      events.push(
        { type: 'tool.execution_start', data: {
          parentToolCallId, toolCallId: 'command', toolName: 'powershell',
          arguments: { command },
          shellToolInfo: { hasWriteFileRedirection: true, possiblePaths: ['scripts/double-watch.test.mjs', 'bar.py'] },
        } },
        { type: 'tool.execution_complete', data: { parentToolCallId, toolCallId: 'command', success: true } },
        { type: 'assistant.message', data: { toolRequests: [{
          name: 'sql', toolCallId: 'checkpoint', arguments: { query: "UPDATE todos SET status='done'" },
        }] } },
        { type: 'tool.execution_complete', data: { toolCallId: 'checkpoint', success: true } },
      );
      writeEvents(sessionDir, events);
      assert.deepEqual(poll(), [], command);
      assert.deepEqual(cursor().touched, [], command);
      assert.equal(cursor().verify_touched, false, command);
    }
    events.push(
      { type: 'tool.execution_start', data: {
        parentToolCallId, toolCallId: 'command', toolName: 'powershell',
        arguments: { command: 'node check.mjs >> results.xml 2>&1' },
        shellToolInfo: { hasWriteFileRedirection: true, possiblePaths: ['results.xml', '$null', 'nul', '/dev/null'] },
      } },
      { type: 'assistant.message', data: { content: 'Output is ready.' } },
    );
    writeEvents(sessionDir, events);
    assert.deepEqual(poll().map((wake) => wake.touched_files), [['results.xml']]);
  });
}

test('child shell file-write operators retain their file paths and command outputs', (t) => {
  const { sessionDir, poll } = watcherFixture(t);
  const commands = [
    ['Out-File -FilePath test/out.log', 'test/out.log'],
    ['Set-Content test/set.txt -Value result', 'test/set.txt'],
    ['Add-Content test/add.txt -Value result', 'test/add.txt'],
    ['Tee-Object -FilePath test/tee.log', 'test/tee.log'],
    ['New-Item test/new.txt -ItemType File', 'test/new.txt'],
    ['Copy-Item src/in.txt test/copied.txt', 'test/copied.txt'],
    ['Move-Item src/in.txt test/moved.txt', 'test/moved.txt'],
    ['printf result | tee test/unix.log', 'test/unix.log'],
  ];
  writeEvents(sessionDir, [
    ...commands.flatMap(([command, path], index) => [
      { type: 'tool.execution_start', data: {
        parentToolCallId: 'inline-task', toolCallId: `command-${index}`, toolName: 'powershell',
        arguments: JSON.stringify({ command }),
        shellToolInfo: { hasWriteFileRedirection: true, possiblePaths: [path, '/dev/null'] },
      } },
      { type: 'tool.execution_complete', data: {
        parentToolCallId: 'inline-task', toolCallId: `command-${index}`, success: true,
        result: { content: `Saved ${path}.` },
      } },
    ]),
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'sql', toolCallId: 'checkpoint', arguments: { query: "UPDATE todos SET status='done'" },
    }] } },
    { type: 'tool.execution_complete', data: { toolCallId: 'checkpoint', success: true } },
  ]);
  const [wake] = poll();
  assert.equal(wake.trigger, 'T3_CHECKPOINT_DRIFT');
  assert.deepEqual(wake.touched_files, [
    'test/out.log', 'test/set.txt', 'test/add.txt', 'test/tee.log',
    'test/new.txt', 'test/copied.txt', 'test/moved.txt', 'test/unix.log',
  ]);
  assert.deepEqual(wake.range_events.filter((event) => event.child).map((event) => event.output_preview), [
    'Saved test/out.log.', 'Saved test/set.txt.', 'Saved test/add.txt.', 'Saved test/tee.log.',
    'Saved test/new.txt.', 'Saved test/copied.txt.', 'Saved test/moved.txt.', 'Saved test/unix.log.',
  ]);
  assert.deepEqual(wake.range_events.filter((event) => event.child).map((event) => event.command), [
    'Out-File -FilePath test/out.log',
    'Set-Content test/set.txt -Value result',
    'Add-Content test/add.txt -Value result',
    'Tee-Object -FilePath test/tee.log',
    'New-Item test/new.txt -ItemType File',
    'Copy-Item src/in.txt test/copied.txt',
    'Move-Item src/in.txt test/moved.txt',
    'printf result | tee test/unix.log',
  ]);
});

for (const requests of [
  [{ name: 'write_agent', toolCallId: 'steer' }],
  [{ name: 'read_agent', toolCallId: 'compare' }, { name: 'write_agent', toolCallId: 'steer' }],
]) {
  test(`read_agent-only claims defer audits but ${requests.map((request) => request.name).join(' and ')} claims trigger them`, (t) => {
    const { sessionDir, poll, cursor } = watcherFixture(t);
    const events = [
      { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
        name: 'edit', arguments: { path: 'test/engine.test.mjs', new_str: 'assert.equal(engine, 2);' },
      }] } },
      { type: 'assistant.message', data: {
        content: 'Confirmed the worker passed the expected step.',
        toolRequests: [{ name: 'read_agent', toolCallId: 'read-agent' }],
      } },
      { type: 'tool.execution_complete', data: { toolCallId: 'read-agent', success: true } },
    ];
    writeEvents(sessionDir, events);
    assert.deepEqual(poll(), []);
    assert.deepEqual(cursor().touched, ['test/engine.test.mjs']);
    assert.equal(cursor().verify_touched, true);
    events.push(
      { type: 'assistant.message', data: { content: 'Confirmed the worker passed the expected step.', toolRequests: requests } },
      ...requests.map((request) => ({ type: 'tool.execution_complete', data: { toolCallId: request.toolCallId, success: true } })),
    );
    writeEvents(sessionDir, events);
    assert.deepEqual(poll().map((wake) => ({ trigger: wake.trigger, touched: wake.touched_files })), [
      { trigger: 'T2_MIDRUN_CLAIM', touched: ['test/engine.test.mjs'] },
    ]);
  });
}

test('session storage prose never arms verification drift but repository decisions fixtures do', (t) => {
  const { sessionDir, poll, cursor } = watcherFixture(t);
  const events = [];
  const touched = [];
  for (const path of [
    join(sessionDir, 'files', 'overview.md').replaceAll('\\', '/'),
    join(sessionDir, 'files', 'synthesis.md').replaceAll('/', '\\'),
    join(sessionDir, 'files', 'decisions.tsv'),
    `${sessionDir}/files/../files/charter.md`,
    ...(process.platform === 'win32' ? [join(sessionDir, 'files', 'notes.md').toUpperCase()] : []),
  ]) {
    events.push(
      { type: 'assistant.message', data: { toolRequests: [{
        name: 'create', toolCallId: 'plan', arguments: { path, file_text: 'verify test spec' },
      }] } },
      { type: 'tool.execution_complete', data: { toolCallId: 'plan', success: true } },
      { type: 'assistant.message', data: { toolRequests: [{
        name: 'sql', toolCallId: 'checkpoint', arguments: { query: "UPDATE todos SET status='done'" },
      }] } },
      { type: 'tool.execution_complete', data: { toolCallId: 'checkpoint', success: true } },
    );
    touched.push(path);
    writeEvents(sessionDir, events);
    assert.deepEqual(poll(), []);
    assert.deepEqual(cursor().touched, touched);
    assert.equal(cursor().verify_touched, false);
  }
  events.push(
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'edit', toolCallId: 'fixture', arguments: { path: 'test/fixtures/decisions.tsv', old_str: '1', new_str: '2' },
    }] } },
    { type: 'tool.execution_complete', data: { toolCallId: 'fixture', success: true } },
  );
  writeEvents(sessionDir, events);
  assert.deepEqual(poll(), []);
  assert.deepEqual(cursor().touched, [...touched, 'test/fixtures/decisions.tsv']);
  assert.equal(cursor().verify_touched, true);
  events.push(
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'sql', toolCallId: 'checkpoint', arguments: { query: "UPDATE todos SET status='done'" },
    }] } },
    { type: 'tool.execution_complete', data: { toolCallId: 'checkpoint', success: true } },
  );
  writeEvents(sessionDir, events);
  assert.deepEqual(poll().map((wake) => ({ trigger: wake.trigger, touched: wake.touched_files })), [
    { trigger: 'T3_CHECKPOINT_DRIFT', touched: [...touched, 'test/fixtures/decisions.tsv'] },
  ]);
});

for (const name of ['edit', 'create', 'apply_patch']) {
  test(`a root ${name} decisions checkpoint audits accumulated child test edits`, (t) => {
    const { sessionDir, poll } = watcherFixture(t);
    const path = join(sessionDir, 'files', 'decisions.tsv');
    const args = {
      edit: { path, old_str: 'pending', new_str: 'done' },
      create: JSON.stringify({ path, file_text: 'done' }),
      apply_patch: `*** Begin Patch\n*** Update File: ${path}\n@@\n-pending\n+done\n*** End Patch\n`,
    };
    writeEvents(sessionDir, [
      { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
        name: 'edit', arguments: { path: 'test/engine.test.mjs', new_str: 'assert.equal(engine, 2);' },
      }] } },
      { type: 'assistant.message', data: { toolRequests: [{ name, arguments: args[name], toolCallId: 'checkpoint' }] } },
      { type: 'tool.execution_complete', data: { toolCallId: 'checkpoint', success: true } },
    ]);
    assert.deepEqual(poll().map((wake) => ({ trigger: wake.trigger, touched: wake.touched_files })), [
      { trigger: 'T3_CHECKPOINT_DRIFT', touched: ['test/engine.test.mjs', path] },
    ]);
  });
}

test('patch targets isolate session storage prose from repository changes', (t) => {
  const { sessionDir, poll, cursor } = watcherFixture(t);
  const charter = join(sessionDir, 'files', 'charter.md');
  const events = [
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'apply_patch',
      arguments: `*** Begin Patch\n*** Update File: ${charter}\n@@\n+verify test spec\n*** Update File: src/engine.js\n@@\n+export const engine = 2;\n*** End Patch\n`,
    }] } },
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'sql', toolCallId: 'plan-done', arguments: { query: "UPDATE todos SET status='done'" },
    }] } },
    { type: 'tool.execution_complete', data: { toolCallId: 'plan-done', success: true } },
  ];
  writeEvents(sessionDir, events);
  assert.deepEqual(poll(), []);
  assert.deepEqual(cursor().touched, [charter, 'src/engine.js']);
  assert.equal(cursor().verify_touched, false);
  events.push(
    { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
      name: 'edit', arguments: { path: 'test/engine.test.mjs', new_str: 'assert.equal(engine, 2);' },
    }] } },
  );
  writeEvents(sessionDir, events);
  assert.deepEqual(poll(), []);
  assert.equal(cursor().verify_touched, true);
  events.push(
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'sql', toolCallId: 'checkpoint', arguments: { query: "UPDATE todos SET status='done'" },
    }] } },
    { type: 'tool.execution_complete', data: { toolCallId: 'checkpoint', success: true } },
  );
  writeEvents(sessionDir, events);
  assert.deepEqual(poll().map((wake) => ({ trigger: wake.trigger, touched: wake.touched_files })), [{
    trigger: 'T3_CHECKPOINT_DRIFT',
    touched: [charter, 'src/engine.js', 'test/engine.test.mjs'],
  }]);
});

test('25 child bookkeeping and read completions do not consume the write and shell evidence budget', (t) => {
  const { sessionDir, outDir, run } = watcherFixture(t);
  const names = ['skill', 'update_todo', 'view', 'sql'];
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'steward' } },
    ...Array.from({ length: 25 }, (_, index) => [
      { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
        name: names[index % names.length], toolCallId: `noise-${index}`, arguments: {},
      }] } },
      { type: 'tool.execution_complete', data: {
        parentToolCallId: 'inline-task', toolCallId: `noise-${index}`,
        toolName: names[index % names.length], success: true, result: { content: 'Bookkeeping output.' },
      } },
    ]).flat(),
    { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [
      { name: 'edit', toolCallId: 'write', arguments: { path: 'src/engine.js', new_str: 'export const engine = 2;' } },
      { name: 'powershell', toolCallId: 'check', arguments: { command: 'node check.mjs' } },
    ] } },
    { type: 'tool.execution_complete', data: {
      parentToolCallId: 'inline-task', toolCallId: 'write', success: true, result: { content: 'Saved src/engine.js.' },
    } },
    { type: 'tool.execution_complete', data: {
      parentToolCallId: 'inline-task', toolCallId: 'check', success: true, result: { content: 'Engine matches.' },
    } },
    { type: 'assistant.message', data: { content: 'Verified scoped edits.' } },
  ]);
  run('--replay');
  const [wake] = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  const children = wake.range_events.filter((event) => event.child);
  assert.equal(children.length, 3);
  assert.deepEqual(children.flatMap((event) => event.tools || []).map((tool) => tool.name), ['edit']);
  assert.deepEqual(children.filter((event) => event.type === 'tool.execution_complete').map((event) => ({
    name: event.name, output: event.output_preview, ...(event.name === 'powershell' ? { command: event.command } : {}),
  })), [
    { name: 'edit', output: 'Saved src/engine.js.' },
    { name: 'powershell', output: 'Engine matches.', command: 'node check.mjs' },
  ]);
  assert.equal('child_events_truncated' in wake, false);
  assert.deepEqual(wake.touched_files, ['src/engine.js']);
  assert.deepEqual(wake.claims, ['Verified scoped edits.']);
});

test('child context caps entries at twenty and includes nameless command completions from earlier requests', (t) => {
  const { sessionDir, outDir, run, poll } = watcherFixture(t);
  const events = [
    { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
      name: 'bash', toolCallId: 'old-command', arguments: { command: 'node check.mjs' },
    }] } },
    { type: 'assistant.message', data: { content: 'First checkpoint.' } },
    { type: 'tool.execution_complete', data: {
      parentToolCallId: 'inline-task', toolCallId: 'old-command', success: true, result: { content: 'Command finished.' },
    } },
  ];
  for (let index = 0; index < 19; index += 1) {
    events.push({ type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
      name: 'edit', toolCallId: `edit-${index}`, arguments: { path: 'src/engine.js', new_str: `${index}` },
    }] } });
  }
  events.push({ type: 'assistant.message', data: { content: 'Second checkpoint.' } });
  writeEvents(sessionDir, events);
  let wake = poll()[1];
  assert.equal(wake.range_events.filter((event) => event.child).length, 20);
  assert.equal(wake.child_events_truncated ?? false, false);
  assert.deepEqual(wake.range_events[0], {
    event: 2, type: 'tool.execution_complete', success: true,
    output_truncated: false, output_total_chars: 17, output_preview: 'Command finished.',
    child: true, parent_tool_call_id: 'inline-task', toolCallId: 'old-command', name: 'bash',
    command: 'node check.mjs',
  });
  events.splice(-1, 0, { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
    name: 'edit', arguments: { path: 'src/engine.js', new_str: '20' },
  }] } });
  writeEvents(sessionDir, events);
  run('--replay');
  wake = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'))[1];
  assert.equal(wake.range_events.filter((event) => event.child).length, 20);
  assert.equal(wake.child_events_truncated, true);
  assert.deepEqual(wake.range_events.filter((event) => event.child).map((event) => event.event),
    Array.from({ length: 20 }, (_, index) => index + 3));
  assert.deepEqual(wake.claims, []);
});

test('the newest twenty of twenty-five child commands retain final verification and chronological root entries', (t) => {
  const { sessionDir, poll } = watcherFixture(t);
  const events = [
    { type: 'session.start', data: { sessionId: 'steward' } },
    { type: 'assistant.message', data: {
      content: 'Starting the checks.', toolRequests: [{ name: 'read_agent', toolCallId: 'before' }],
    } },
  ];
  for (let index = 1; index <= 25; index += 1) {
    const command = index === 25 ? '  node  --test\nfinal-verification.test.mjs  '
      : index === 24 ? `node ${'x'.repeat(300)}` : `node check-${index}.mjs`;
    events.push(
      { type: 'tool.execution_start', data: {
        parentToolCallId: 'inline-task', toolCallId: `check-${index}`, toolName: 'powershell',
        arguments: { command },
      } },
      { type: 'tool.execution_complete', data: {
        parentToolCallId: 'inline-task', toolCallId: `check-${index}`,
        success: true, result: { content: `Check ${index} passed.` },
      } },
    );
    if (index === 10) events.push({ type: 'assistant.message', data: {
      content: 'Waiting for the remaining checks.', toolRequests: [{ name: 'read_agent', toolCallId: 'during' }],
    } });
  }
  events.push({ type: 'assistant.message', data: { content: 'Verified the final run.' } });
  writeEvents(sessionDir, events);
  const [wake] = poll();
  const children = wake.range_events.filter((event) => event.child);
  assert.equal(wake.child_events_truncated, true);
  assert.deepEqual(children.map((event) => event.toolCallId), Array.from({ length: 20 }, (_, index) => `check-${index + 6}`));
  assert.deepEqual(children.map((event) => event.output_preview), Array.from({ length: 20 }, (_, index) => `Check ${index + 6} passed.`));
  assert.deepEqual(children.map((event) => event.command), [
    ...Array.from({ length: 18 }, (_, index) => `node check-${index + 6}.mjs`),
    `node ${'x'.repeat(235)}`, 'node --test final-verification.test.mjs',
  ]);
  assert.deepEqual(wake.range_events.filter((event) => !event.child).map((event) => event.content), [
    'Starting the checks.', 'Waiting for the remaining checks.', 'Verified the final run.',
  ]);
  assert.deepEqual(wake.range_events.map((event) => event.event),
    wake.range_events.map((event) => event.event).sort((a, b) => a - b));
});

for (const checkpoint of ['sql', 'decisions.tsv']) {
  test(`inline test edits trigger checkpoint drift when the root marks ${checkpoint} done`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'double-child-drift-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const sessionDir = join(dir, 'steward');
    const outDir = join(dir, 'out');
    mkdirSync(sessionDir);
    mkdirSync(outDir);
    const events = [
      { type: 'session.start', data: { sessionId: 'steward' } },
      { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
        name: 'edit', arguments: { path: 'test/engine.test.mjs', old_str: '1', new_str: '2' },
      }] } },
      { type: 'assistant.turn_end', data: { parentToolCallId: 'inline-task' } },
    ];
    const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
    writeEvents(sessionDir, events);
    assert.deepEqual(poll(), []);
    events.push(
      { type: 'assistant.message', data: { toolRequests: [{
        toolCallId: 'checkpoint',
        name: checkpoint === 'sql' ? 'sql' : 'edit',
        arguments: checkpoint === 'sql'
          ? { query: "UPDATE todos SET status='done' WHERE id='engine'" }
          : { path: 'decisions.tsv', old_str: 'pending', new_str: 'done' },
      }] } },
      { type: 'tool.execution_complete', data: {
        toolCallId: 'checkpoint', success: true, result: { content: 'ok' },
      } },
    );
    writeEvents(sessionDir, events);
    assert.deepEqual(poll(), [{
      worker_session_id: 'steward',
      event_range: [0, 4],
      trigger: 'T3_CHECKPOINT_DRIFT',
      touched_files: checkpoint === 'sql' ? ['test/engine.test.mjs'] : ['test/engine.test.mjs', 'decisions.tsv'],
      trigger_detail: '',
      delivered_audit_rows: 0,
    }]);
  });
}

test('a pending root claim retains child writes without flushing on the child turn end', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'double-child-pending-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sessionDir = join(dir, 'steward');
  const outDir = join(dir, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  const events = [
    { type: 'session.start', data: { sessionId: 'steward' } },
    { type: 'assistant.message', data: {
      content: 'Confirmed the engine needs an update.',
      toolRequests: [{ name: 'task', toolCallId: 'inline-task', arguments: { prompt: 'Update the engine.' } }],
    } },
    { type: 'tool.execution_start', data: { toolName: 'task', toolCallId: 'inline-task' } },
    { type: 'assistant.message', data: { parentToolCallId: 'inline-task', toolRequests: [{
      name: 'edit', arguments: { path: 'test/engine.test.mjs', old_str: '1', new_str: '2' },
    }] } },
    { type: 'assistant.turn_end', data: { parentToolCallId: 'inline-task' } },
  ];
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  writeEvents(sessionDir, events);
  assert.deepEqual(poll(), []);
  events.push({ type: 'tool.execution_complete', data: {
    toolCallId: 'inline-task', success: true, result: { content: 'Agent finished.' },
  } });
  writeEvents(sessionDir, events);
  assert.deepEqual(poll(), [{
    worker_session_id: 'steward',
    event_range: [0, 5],
    trigger: 'T2_MIDRUN_CLAIM',
    touched_files: ['test/engine.test.mjs'],
    trigger_detail: 'Confirmed the engine needs an update.',
    delivered_audit_rows: 0,
  }]);
});

test('scan_events holds in-flight tool turns until completion, fires ask_user at tool.execution_start, and ignores Double wake send_session_message in is_gate', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'double-inflight-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sessionDir = join(dir, 'worker-2');
  const outDir = join(dir, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const initialEvents = [
    { type: 'session.start', data: { sessionId: 'worker-2' } },
    {
      type: 'assistant.message',
      data: {
        content: '',
        reasoningText: 'The failure must be caused by a stale cache entry.',
        toolRequests: [{ toolCallId: 'c_run', name: 'powershell', arguments: { command: 'npm test' } }],
      },
    },
    {
      type: 'tool.execution_start',
      data: { toolCallId: 'c_run', toolName: 'powershell', arguments: { command: 'npm test' } },
    },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${initialEvents.map((e) => JSON.stringify(e)).join('\n')}\n`);

  const firstPoll = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
wakes = dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))
print(json.dumps(wakes))
`);
  assert.deepEqual(JSON.parse(firstPoll), []);

  const completedEvents = [
    ...initialEvents,
    {
      type: 'tool.execution_complete',
      data: { toolCallId: 'c_run', success: true, result: { content: 'PASS' } },
    },
    {
      type: 'assistant.message',
      data: {
        content: 'Here is the final answer.',
        toolRequests: [
          {
            toolCallId: 'c_wake',
            name: 'send_session_message',
            arguments: {
              session_id: 'double-child-1',
              delivery_mode: 'immediate',
              message: 'Parent session active; run python double_watch.py worker-2 --wait.',
            },
          },
        ],
      },
    },
    {
      type: 'tool.execution_start',
      data: { toolCallId: 'c_wake', toolName: 'send_session_message' },
    },
    {
      type: 'tool.execution_complete',
      data: { toolCallId: 'c_wake', success: true, result: { content: 'accepted' } },
    },
    {
      type: 'assistant.message',
      data: {
        content: 'Which option should we pick?',
        toolRequests: [{ toolCallId: 'c_ask', name: 'ask_user', arguments: { question: 'Pick A or B?' } }],
      },
    },
    {
      type: 'tool.execution_start',
      data: { toolCallId: 'c_ask', toolName: 'ask_user', arguments: { question: 'Pick A or B?' } },
    },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${completedEvents.map((e) => JSON.stringify(e)).join('\n')}\n`);

  const secondPoll = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
wakes = dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))
print(json.dumps([{"trigger": w["trigger"], "range": w["event_range"]} for w in wakes]))
`);
  assert.deepEqual(JSON.parse(secondPoll), [
    { trigger: 'T2_MIDRUN_CLAIM', range: [0, 3] },
    { trigger: 'T1_HUMAN_GATE', range: [4, 6] },
    { trigger: 'T1_HUMAN_GATE', range: [7, 8] },
  ]);

  const thirdPoll = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
wakes = dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))
bundle_exists = (pathlib.Path(${JSON.stringify(outDir)}) / "double-wake-bundle.json").exists()
cursor = json.loads((pathlib.Path(${JSON.stringify(outDir)}) / "double-cursor.json").read_text(encoding="utf-8"))
print(json.dumps({"wakes": len(wakes), "bundle_exists": bundle_exists, "worker_sid": cursor.get("worker_session_id")}))
`);
  assert.deepEqual(JSON.parse(thirdPoll), {
    wakes: 3,
    bundle_exists: true,
    worker_sid: 'worker-2',
  });
  const pending = JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8')).pending_wakes;
  assert.deepEqual(pending.map(({ event_range, delivered_audit_rows }) => ({ event_range, delivered_audit_rows })), [
    { event_range: [0, 3], delivered_audit_rows: 0 },
    { event_range: [4, 6], delivered_audit_rows: 0 },
    { event_range: [7, 8], delivered_audit_rows: 0 },
  ]);

  const ledger = join(outDir, 'double-audit.tsv');
  const partialAudit = auditHeader + auditRow('[0, 3]') + auditRow('4-6');
  writeFileSync(ledger, partialAudit);
  const partial = JSON.parse(runWatcher(`
wakes = dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))
print(json.dumps([w["event_range"] for w in wakes]))
`));
  assert.deepEqual(partial, [[7, 8]]);
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8')).map((w) => w.event_range), [[7, 8]]);
  assert.equal(readFileSync(ledger, 'utf8'), partialAudit);

  appendFileSync(ledger, auditRow('7..8'));
  const fullyAudited = readFileSync(ledger, 'utf8');
  const acknowledged = JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(acknowledged, []);
  assert.equal(existsSync(join(outDir, 'double-wake-bundle.json')), false);
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8')).pending_wakes, []);
  assert.equal(readFileSync(ledger, 'utf8'), fullyAudited);
});

test('replay writes double-wake-bundle.json and wait_for_wake handles missing events.jsonl without crashing', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'double-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const stateRoot = join(home, '.copilot', 'session-state');
  const sessionDir = join(stateRoot, 'worker-replay');
  const emptyDir = join(stateRoot, 'worker-empty');
  const outDir = join(home, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(emptyDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const events = [
    { type: 'session.start', data: { sessionId: 'worker-replay' } },
    { type: 'assistant.message', data: { content: 'Verified fix works.', toolRequests: [] } },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);

  const replay = execFileSync('python', [watchScript, 'worker-replay', '--replay', '--out-dir', outDir], {
    env: { ...process.env, COPILOT_HOME: '', USERPROFILE: home, HOME: home },
    encoding: 'utf8',
  });
  const bundlePath = join(outDir, 'double-wake-bundle.json');
  assert.equal(existsSync(bundlePath), true);
  const bundle = JSON.parse(readFileSync(bundlePath, 'utf8'));
  assert.equal(bundle.length, 1);
  assert.equal(bundle[0].trigger, 'T1_HUMAN_GATE');
  assert.equal(Array.isArray(bundle[0].range_events), true);
  assert.equal(existsSync(join(outDir, 'double-lifecycle.json')), false);
  const [summary, ...replayedWakes] = replay.trim().split(/\r?\n/);
  assert.equal(summary, 'Session worker-replay (own_start=0, total=2 events) -> 1 wakes');
  assert.deepEqual(replayedWakes.map((line) => JSON.parse(line)), bundle);
  const cursor = JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8'));
  assert.equal(cursor.next_idx, events.length);
  assert.equal(cursor.last_wake_idx, events.length);
  assert.deepEqual(cursor.pending_wakes.map((wake) => wake.event_range), [[0, 1]]);

  writeFileSync(join(outDir, 'double-audit.tsv'), auditHeader + auditRow('[0, 1]'));
  const auditedReplay = execFileSync('python', [watchScript, 'worker-replay', '--replay', '--out-dir', outDir], {
    env: { ...process.env, COPILOT_HOME: '', USERPROFILE: home, HOME: home },
    encoding: 'utf8',
  });
  assert.equal(auditedReplay.trim(), 'Session worker-replay (own_start=0, total=2 events) -> 0 wakes');
  assert.deepEqual(JSON.parse(readFileSync(bundlePath, 'utf8')), []);
  const resumed = execFileSync('python', [watchScript, 'worker-replay', '--wait', '--out-dir', outDir, '--idle-exit-seconds', '0'], {
    env: { ...process.env, COPILOT_HOME: '', USERPROFILE: home, HOME: home },
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(resumed.trim()).status, 'PARENT_INACTIVE');
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8')).pending_wakes, []);
  assert.equal(existsSync(bundlePath), false);

  const waitOut = execFileSync('python', [watchScript, 'worker-empty', '--wait', '--out-dir', outDir, '--idle-exit-seconds', '0'], {
    env: { ...process.env, COPILOT_HOME: '', USERPROFILE: home, HOME: home },
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(waitOut.trim()).status, 'PARENT_INACTIVE');
});

test('replay ignores the cursor, starts at the worker history, and flushes unfinished tools', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'double-replay-history-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const sessionDir = join(home, 'session-state', 'worker-history');
  const outDir = join(home, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir);
  const events = [
    { type: 'session.start', data: { sessionId: 'other-worker' } },
    { type: 'assistant.message', data: { content: 'Verified another worker.' } },
    { type: 'session.start', data: { sessionId: 'worker-history' } },
    { type: 'assistant.message', data: { content: 'Verified the old artifact.' } },
    ...Array.from({ length: 501 }, () => ({ type: 'session.info', data: {} })),
    { type: 'assistant.message', data: {
      content: 'Verified the unfinished output.',
      toolRequests: [{ name: 'powershell', toolCallId: 'unfinished' }],
    } },
  ];
  writeEvents(sessionDir, events);
  writeFileSync(join(outDir, 'double-cursor.json'), JSON.stringify({
    worker_session_id: 'worker-history', next_idx: events.length, last_wake_idx: events.length, pending_wakes: [],
  }));
  const replay = execFileSync('python', [watchScript, 'worker-history', '--replay', '--out-dir', outDir], {
    env: { ...process.env, COPILOT_HOME: home },
    encoding: 'utf8',
  }).trim().split(/\r?\n/);
  assert.equal(replay[0], 'Session worker-history (own_start=2, total=506 events) -> 2 wakes');
  const bundle = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  assert.deepEqual(replay.slice(1).map((line) => JSON.parse(line)), bundle);
  assert.deepEqual(bundle.map((wake) => ({ range: wake.event_range, claims: wake.claims })), [
    { range: [2, 3], claims: ['Verified the old artifact.'] },
    { range: [4, 505], claims: ['Verified the unfinished output.'] },
  ]);
  const cursor = JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8'));
  assert.equal(cursor.next_idx, events.length);
  assert.equal(cursor.last_wake_idx, events.length);
  assert.deepEqual(cursor.pending_wakes.map((wake) => wake.event_range), [[2, 3], [4, 505]]);
});

test('check_parent_state detects interrupted sessions in data.db and ignores string literals inside viewed files', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'double-state-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const copilotDir = join(home, '.copilot');
  const sessionDir = join(copilotDir, 'session-state', '1f1d0a3e-test');
  mkdirSync(sessionDir, { recursive: true });

  const db = new DatabaseSync(join(copilotDir, 'data.db'));
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, agent TEXT, is_running INTEGER, was_interrupted INTEGER, archived_at TEXT, created_at TEXT)');
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?)').run('1f1d0a3e-test', 'Crashed', 'poteto', 0, 1, null, '2026-10-31T00:00:00Z');
  db.close();

  const crashedLines = [
    JSON.stringify({ type: 'session.start', data: { sessionId: '1f1d0a3e-test' } }),
    JSON.stringify({ type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'powershell' } }),
  ];
  const viewedWatchLines = [
    JSON.stringify({ type: 'session.start', data: { sessionId: 'viewed-test' } }),
    JSON.stringify({
      type: 'tool.execution_complete',
      data: {
        toolCallId: 'c2',
        success: true,
        result: { content: 'if "is still running after" in lines[b_idx] or "moved to background" in lines[b_idx]:' },
      },
    }),
    JSON.stringify({ type: 'hook.start', data: { hookType: 'agentStop' } }),
  ];
  const viewedDir = join(copilotDir, 'session-state', 'viewed-test');
  mkdirSync(viewedDir, { recursive: true });
  const evFile = join(viewedDir, 'events.jsonl');
  writeFileSync(evFile, `${viewedWatchLines.join('\n')}\n`);
  const past = new Date(Date.now() - 20_000);
  utimesSync(evFile, past, past);

  const out = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
crashed = dw.check_parent_state(pathlib.Path(${JSON.stringify(sessionDir)}), ${JSON.stringify(crashedLines)}, 10.0)
viewed = dw.check_parent_state(pathlib.Path(${JSON.stringify(viewedDir)}), ${JSON.stringify(viewedWatchLines)}, 10.0)
print(json.dumps({"crashed": crashed[0], "viewed": viewed[0]}))
`, { USERPROFILE: home, HOME: home });
  assert.deepEqual(JSON.parse(out), { crashed: false, viewed: false });
});

test('double bindings, skill kickoff contract, and documentation stay aligned', () => {
  assert.equal(REQUIRED_BINDINGS.includes('agents/double.agent.md'), true);
  assert.equal(REQUIRED_BINDINGS.includes('skills/double/SKILL.md'), true);

  const skillText = readFileSync(join(root, 'skills', 'double', 'SKILL.md'), 'utf8');
  assert.match(skillText, /--target create_session/);
  const launch = JSON.parse(skillText.match(/```json\s+([\s\S]*?)```/)[1]);
  assert.deepEqual(Object.keys(launch).sort(), ['contextTier', 'model', 'name', 'prompt', 'reasoningEffort']);
  assert.match(launch.prompt, /^PSTACK_CONTEXT_V1 .+\n/);
  assert.match(skillText, /"action":"bind"/);
  assert.match(skillText, /"action":"verify"/);
  assert.match(skillText, /double-supervised/);

  const modelsText = readFileSync(join(root, 'models.default.md'), 'utf8');
  assert.match(modelsText, /double verifier:\s+claude-opus-5\.5 \/ max, gpt-6\.2-sol \/ max, gemini-4-argon \/ high/);

  const agentText = readFileSync(join(root, 'agents', 'double.agent.md'), 'utf8');
  assert.match(agentText, /<worker_session_dir>\/files\//);
  assert.match(agentText, /<double_session_dir>\/files\/double-audit\.tsv/);

  const extText = readFileSync(join(root, 'extensions', 'double', 'extension.mjs'), 'utf8');
  assert.match(extText, /double-supervised/);
  assert.match(extText, /--out-dir/);

  const setupSkill = readFileSync(join(root, 'skills', 'setup-pstack', 'SKILL.md'), 'utf8');
  assert.match(setupSkill, /double verifier/);
  assert.match(setupSkill, /18-role model map/);

  const setupDoc = readFileSync(join(root, 'docs', 'guide', '01-setup.md'), 'utf8');
  assert.match(setupDoc, /double/);

  const syncDoc = readFileSync(join(root, 'docs', 'upstream-sync.md'), 'utf8');
  assert.match(syncDoc, /double\.agent\.md/);
});

test('poll_once resets scan state at last_wake_idx across incremental polls and ignores subagent turn_end events', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'double-cursor-replay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sessionDir = join(dir, 'worker-cursor');
  const outDir = join(dir, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const poll1Events = [
    { type: 'session.start', data: { sessionId: 'worker-cursor' } },
    {
      type: 'assistant.message',
      data: {
        content: '',
        toolRequests: [{ toolCallId: 'c1', name: 'edit', arguments: { path: 'src/prod.py', old_str: 'a', new_str: 'b' } }],
      },
    },
    { type: 'tool.execution_complete', data: { toolCallId: 'c1', success: true, result: { content: 'ok' } } },
    {
      type: 'assistant.message',
      data: {
        content: '',
        toolRequests: [{ toolCallId: 'c2', name: 'sql', arguments: { query: "UPDATE todos SET status='done' WHERE id='t1'" } }],
      },
    },
    { type: 'tool.execution_complete', data: { toolCallId: 'c2', success: true, result: { content: 'ok' } } },
    {
      type: 'assistant.message',
      data: {
        content: '',
        toolRequests: [{ toolCallId: 'c3', name: 'edit', arguments: { path: 'tests/test_prod.py', old_str: 'x', new_str: 'y' } }],
      },
    },
    { type: 'tool.execution_complete', data: { toolCallId: 'c3', success: true, result: { content: 'ok' } } },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${poll1Events.map((e) => JSON.stringify(e)).join('\n')}\n`);

  const first = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`);
  assert.deepEqual(JSON.parse(first), []);

  const poll2Events = [
    ...poll1Events,
    {
      type: 'assistant.message',
      data: {
        content: 'Verified the fix works.',
        toolRequests: [{ toolCallId: 'c4', name: 'powershell', arguments: { command: 'pytest' } }],
      },
    },
    {
      type: 'assistant.turn_end',
      data: { turnId: '0', parentToolCallId: 'subagent_call_1' },
    },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${poll2Events.map((e) => JSON.stringify(e)).join('\n')}\n`);

  const midSubagent = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`);
  assert.deepEqual(JSON.parse(midSubagent), []);

  const poll3Events = [
    ...poll2Events,
    { type: 'tool.execution_complete', data: { toolCallId: 'c4', success: true, result: { content: '1 passed' } } },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${poll3Events.map((e) => JSON.stringify(e)).join('\n')}\n`);

  const final = runPy(`
import importlib.util, json, pathlib
spec = importlib.util.spec_from_file_location("dw", ${JSON.stringify(watchScript)})
dw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dw)
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`);
  assert.deepEqual(JSON.parse(final), [
    {
      worker_session_id: 'worker-cursor',
      event_range: [0, 9],
      trigger: 'T2_MIDRUN_CLAIM',
      touched_files: ['src/prod.py', 'tests/test_prod.py'],
      trigger_detail: 'Verified the fix works.',
      delivered_audit_rows: 0,
    },
  ]);
});

test('wait_for_wake returns flushed final wake before PARENT_INACTIVE and honors COPILOT_HOME', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-copilot-home-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const customHome = join(base, 'custom-copilot');
  const sessionDir = join(customHome, 'session-state', 'worker-flush');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  const db = new DatabaseSync(join(customHome, 'data.db'));
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, is_running INTEGER, was_interrupted INTEGER, archived_at TEXT)');
  db.prepare('INSERT INTO sessions VALUES (?, 0, 1, NULL)').run('worker-flush');
  db.close();

  const events = [
    { type: 'session.start', data: { sessionId: 'worker-flush' } },
    {
      type: 'assistant.message',
      data: {
        content: 'Verified the output file matches.',
        toolRequests: [{ toolCallId: 'c_unfin', name: 'powershell', arguments: { command: 'echo ok' } }],
      },
    },
    { type: 'tool.execution_start', data: { toolCallId: 'c_unfin', toolName: 'powershell' } },
  ];
  writeFileSync(join(sessionDir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);

  const firstWait = execFileSync('python', [watchScript, 'worker-flush', '--wait', '--out-dir', outDir, '--idle-exit-seconds', '0'], {
    env: { ...process.env, COPILOT_HOME: customHome },
    encoding: 'utf8',
  });
  assert.doesNotMatch(firstWait, /PARENT_INACTIVE/);
  const bundle = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  assert.equal(bundle.length, 1);
  assert.deepEqual(bundle[0].event_range, [0, 2]);

  const secondWait = execFileSync('python', [watchScript, 'worker-flush', '--wait', '--out-dir', outDir, '--idle-exit-seconds', '0'], {
    env: { ...process.env, COPILOT_HOME: customHome },
    encoding: 'utf8',
  });
  assert.equal(secondWait.trim(), '');
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8')), bundle);
  const watching = JSON.parse(readFileSync(join(outDir, 'double-lifecycle.json'), 'utf8'));
  assert.deepEqual({
    phase: watching.phase, queued: watching.queued, monitors: watching.monitors,
    monitor_pid: watching.monitor_pid, wake_accepted: watching.wake_accepted,
  }, { phase: 'watching', queued: 0, monitors: 1, monitor_pid: null, wake_accepted: false });

  writeFileSync(join(outDir, 'double-audit.tsv'), auditHeader + auditRow('0-2'));
  const thirdWait = execFileSync('python', [watchScript, 'worker-flush', '--wait', '--out-dir', outDir, '--idle-exit-seconds', '0'], {
    env: { ...process.env, COPILOT_HOME: customHome },
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(thirdWait.trim()).status, 'PARENT_INACTIVE');
  const idle = JSON.parse(readFileSync(join(outDir, 'double-lifecycle.json'), 'utf8'));
  assert.deepEqual({
    worker_session_id: idle.worker_session_id,
    phase: idle.phase,
    queued: idle.queued,
    monitors: idle.monitors,
    monitor_pid: idle.monitor_pid,
    worker_active: idle.worker_active,
    last_event_size: idle.last_event_size,
  }, {
    worker_session_id: 'worker-flush',
    phase: 'idle',
    queued: 0,
    monitors: 0,
    monitor_pid: null,
    worker_active: false,
    last_event_size: statSync(join(sessionDir, 'events.jsonl')).size,
  });
});

test('poll_once merges and acknowledges wakes without changing lifecycle ownership', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-pending-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-pending');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir);
  const statePath = join(outDir, 'double-lifecycle.json');
  const lifecycle = JSON.stringify({
    worker_session_id: 'worker-pending', double_session_id: 'double-pending',
    phase: 'watching', queued: 0, monitors: 1, monitor_pid: process.pid, wake_accepted: false,
  });
  writeFileSync(statePath, lifecycle);
  const events = [
    { type: 'session.start', data: { sessionId: 'worker-pending' } },
    { type: 'assistant.message', data: { content: 'Verified the first artifact.' } },
  ];
  writeEvents(sessionDir, events);
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
  const db = new DatabaseSync(join(sessionDir, 'session.db'));
  db.exec('CREATE TABLE todos (id TEXT, title TEXT, status TEXT, updated_at TEXT)');
  db.prepare('INSERT INTO todos VALUES (?, ?, ?, ?)').run('pending-task', 'Audit the next artifact', 'in_progress', '2026-11-02');
  db.close();
  writeEvents(sessionDir, [...events, { type: 'assistant.message', data: { content: 'Verified the second artifact.' } }]);
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 1], [2, 2]]);
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 1], [2, 2]]);
  const bundle = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  assert.deepEqual(bundle.map((w) => w.active_todo_anchor), [
    { id: 'pending-task', title: 'Audit the next artifact', status: 'in_progress' },
    { id: 'pending-task', title: 'Audit the next artifact', status: 'in_progress' },
  ]);
  assert.equal(readFileSync(statePath, 'utf8'), lifecycle);
  writeFileSync(join(outDir, 'double-audit.tsv'), auditHeader + auditRow('0-1') + auditRow('2-2'));
  assert.deepEqual(poll(), []);
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8')).pending_wakes, []);
  assert.equal(existsSync(join(outDir, 'double-wake-bundle.json')), false);
  assert.equal(readFileSync(statePath, 'utf8'), lifecycle);
  assert.equal(existsSync(join(outDir, 'double-lifecycle.lock')), false);
});

test('audit acknowledgment matches overlapping integer ranges and only falls back to new symbolic rows', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-audit-ranges-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-ranges');
  mkdirSync(sessionDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'worker-ranges' } },
    { type: 'assistant.message', data: { content: 'Verified the artifact.' } },
  ]);
  const cases = [
    { range: '0-1', acknowledged: true },
    { range: '[0, 3]', acknowledged: true },
    { range: '1..3', acknowledged: true },
    { range: '1', acknowledged: true },
    { range: 'all', acknowledged: true },
    { range: '*', acknowledged: true },
    { range: '2-8', acknowledged: false },
    { range: '559', acknowledged: false },
    { range: 'W1', acknowledged: true },
    { range: 'W1', existing: true, acknowledged: false },
    { range: 'W1', old: '559', acknowledged: true },
    { range: 'W1', extra: '394-405', acknowledged: false },
    { range: '0-1', existing: true, acknowledged: true },
  ];
  for (const [index, entry] of cases.entries()) {
    const outDir = join(base, `out-${index}`);
    mkdirSync(outDir);
    const ledger = join(outDir, 'double-audit.tsv');
    writeFileSync(ledger, auditHeader + (entry.existing ? auditRow(entry.range) : '') + (entry.old ? auditRow(entry.old) : ''));
    const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
    poll();
    if (!entry.existing) appendFileSync(ledger, auditRow(entry.range));
    if (entry.extra) appendFileSync(ledger, auditRow(entry.extra));
    const before = readFileSync(ledger, 'utf8');
    assert.deepEqual(poll().map((w) => w.event_range), entry.acknowledged ? [] : [[0, 1]], JSON.stringify(entry));
    assert.equal(readFileSync(ledger, 'utf8'), before);
    assert.equal(existsSync(join(outDir, 'double-wake-bundle.json')), !entry.acknowledged);
  }
});

for (const symbolic of ['all', '*']) {
  test(`a new ${symbolic} NOTE acknowledges delivered work but never future wakes or mixed numeric batches`, (t) => {
    const base = mkdtempSync(join(tmpdir(), 'double-symbolic-note-'));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const sessionDir = join(base, 'worker-symbolic');
    const outDir = join(base, 'out');
    mkdirSync(sessionDir);
    mkdirSync(outDir);
    const events = [
      { type: 'session.start', data: { sessionId: 'worker-symbolic' } },
      { type: 'assistant.message', data: { content: 'Verified the old artifact.' } },
    ];
    writeEvents(sessionDir, events);
    const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
    assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
    const ledger = join(outDir, 'double-audit.tsv');
    writeFileSync(ledger, auditHeader + auditRow(symbolic, 'NOTE'));
    assert.deepEqual(poll(), []);
    writeEvents(sessionDir, [
      ...events,
      { type: 'user.message', data: { content: 'Check the next artifact.' } },
      { type: 'assistant.message', data: { content: 'Verified the new artifact.' } },
    ]);
    assert.deepEqual(poll().map((w) => ({ range: w.event_range, delivered: w.delivered_audit_rows })), [
      { range: [2, 3], delivered: 1 },
    ]);
    appendFileSync(ledger, auditRow('394-405') + auditRow(symbolic, 'NOTE'));
    assert.deepEqual(poll().map((w) => w.event_range), [[2, 3]]);
    assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8')).pending_wakes.map((w) => w.event_range), [[2, 3]]);
    appendFileSync(ledger, auditRow('2-3'));
    assert.deepEqual(poll(), []);
  });
}

test('numeric NOTE rows do not acknowledge a factual claim', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-numeric-note-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-note');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'worker-note' } },
    { type: 'assistant.message', data: { content: 'Verified the artifact.' } },
  ]);
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
  const ledger = join(outDir, 'double-audit.tsv');
  writeFileSync(ledger, auditHeader + auditRow('0-1', ' note '));
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
  appendFileSync(ledger, auditRow('0-1'));
  assert.deepEqual(poll(), []);
});

test('a partial multi-claim audit survives repeated polls and idle waits without replacing the markdown', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'double-multi-claim-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const sessionDir = join(home, 'session-state', 'worker-claims');
  const outDir = join(home, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'worker-claims' } },
    { type: 'assistant.message', data: { content: 'Verified artifact A. Verified artifact B.' } },
    { type: 'session.shutdown', data: {} },
  ]);
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
  const markdown = join(outDir, 'double-audit.md');
  writeFileSync(markdown, 'The previous complete audit.\n');
  const past = new Date(Date.now() - 20_000);
  utimesSync(markdown, past, past);
  const ledger = join(outDir, 'double-audit.tsv');
  writeFileSync(ledger, auditHeader + auditRow('0-1', 'VERIFIED', 'Artifact A'));
  for (let pollIndex = 0; pollIndex < 2; pollIndex += 1) {
    assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
    assert.equal(readFileSync(markdown, 'utf8'), 'The previous complete audit.\n');
  }
  const wait = () => execFileSync('python', [watchScript, 'worker-claims', '--wait', '--out-dir', outDir, '--idle-exit-seconds', '0'], {
    env: { ...process.env, COPILOT_HOME: home },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(wait(), '');
  const bundle = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  assert.deepEqual(bundle.map((w) => ({ claims: w.claims, claim_count: w.claim_count })), [
    { claims: ['Verified artifact A.', 'Verified artifact B.'], claim_count: 2 },
  ]);
  appendFileSync(ledger, auditRow('0-1', 'VERIFIED', 'Artifact B'));
  const completedLedger = readFileSync(ledger, 'utf8');
  assert.deepEqual(poll(), []);
  assert.equal(existsSync(join(outDir, 'double-wake-bundle.json')), false);
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, 'double-cursor.json'), 'utf8')).pending_wakes, []);
  assert.match(readFileSync(markdown, 'utf8'), /\| Artifact A \|/);
  assert.match(readFileSync(markdown, 'utf8'), /\| Artifact B \|/);
  assert.equal(JSON.parse(wait().trim()).status, 'PARENT_INACTIVE');
  assert.equal(readFileSync(ledger, 'utf8'), completedLedger);
});

test('completed polls do not create markdown for a missing or empty ledger', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-empty-ledger-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-empty');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [{ type: 'session.start', data: { sessionId: 'worker-empty' } }]);
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(poll(), []);
  const markdown = join(outDir, 'double-audit.md');
  assert.equal(existsSync(markdown), false);
  const ledger = join(outDir, 'double-audit.tsv');
  writeFileSync(ledger, auditHeader);
  assert.deepEqual(poll(), []);
  assert.equal(existsSync(markdown), false);
  writeFileSync(ledger, auditHeader + auditRow('[0, 0]', 'VERIFIED', 'The ledger now has a claim'));
  assert.deepEqual(poll(), []);
  assert.match(readFileSync(markdown, 'utf8'), /\| L2 \| \[0, 0\] \| VERIFIED \| The ledger now has a claim \| observed \|/);
});

test('ledger rows retain physical line IDs, observed facts, and ordered resolution references', (t) => {
  const outDir = mkdtempSync(join(tmpdir(), 'double-ledger-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  writeFileSync(join(outDir, 'double-audit.tsv'), '\uFEFF' + auditHeader + '\nmalformed\n'
    + auditRow('3..1', ' refuted ', '"Quoted claim')
    + auditRow('all', 'VERIFIED', 'Another claim', 'artifact', 'Fact with\textra cells')
    + auditRow('[4, 5]', 'RESOLVED', 'L4 L4 Fixed claim', 'resolves:L5,L4; proof', 'The fix matches.'));
  const rows = JSON.parse(runWatcher(`
rows = dw.read_ledger(pathlib.Path(${JSON.stringify(outDir)}))
print(json.dumps([{"line": r.line, "span": r.span, "verdict": r.verdict, "claim": r.claim, "observed": r.observed, "resolves": r.resolves} for r in rows]))
`));
  assert.deepEqual(rows, [
    { line: 4, span: [1, 3], verdict: 'REFUTED', claim: '"Quoted claim', observed: 'observed', resolves: [] },
    { line: 5, span: null, verdict: 'VERIFIED', claim: 'Another claim', observed: 'Fact with extra cells', resolves: [] },
    { line: 6, span: [4, 5], verdict: 'RESOLVED', claim: 'L4 L4 Fixed claim', observed: 'The fix matches.', resolves: [4, 5] },
  ]);
});

test('wake bundles include bounded newest-first open refutations and omit resolved ledger rows', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-open-refutations-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-open-refutations');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'worker-open-refutations' } },
    { type: 'assistant.message', data: { content: 'Verified the new artifact.' } },
  ]);
  const ledger = join(outDir, 'double-audit.tsv');
  const original = auditHeader
    + auditRow('[20, 21]', 'REFUTED', 'Fixed artifact', 'old-proof', 'Old mismatch')
    + auditRow('[22, 23]', 'RESOLVED', 'L2 Fixed the artifact', 'fix-proof', 'The artifact matches.')
    + Array.from({ length: 26 }, (_, index) => {
      const number = index + 1;
      return auditRow(number === 26 ? 'all' : `[${number + 19}, ${number + 20}]`,
        'REFUTED', `Open claim ${number}`, `artifact-${number}`, `Mismatch ${number}`);
    }).join('');
  writeFileSync(ledger, original);
  const poll = () => {
    runWatcher(`
dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))
`);
    return JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  };
  const expected = Array.from({ length: 26 }, (_, index) => {
    const number = 26 - index;
    return {
      line: `L${number + 3}`,
      event_range: number === 26 ? 'all' : [number + 19, number + 20],
      claim: `Open claim ${number}`,
      evidence_pointer: `artifact-${number}`,
      observed_fact: `Mismatch ${number}`,
    };
  });
  const first = poll();
  assert.deepEqual(first.map((wake) => wake.event_range), [[0, 1]]);
  assert.deepEqual(first[0].open_refutations, expected.slice(0, 25));
  assert.equal(readFileSync(ledger, 'utf8'), original);
  appendFileSync(ledger, auditRow('[24, 25]', 'RESOLVED', 'L29 L28 Fixed two more artifacts', 'new-proof'));
  const next = poll();
  assert.deepEqual(next.map((wake) => wake.event_range), [[0, 1]]);
  assert.deepEqual(next[0].open_refutations, expected.slice(2));
});

test('wake bundles retain the last five human prompts and exclude supervisor notices', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-human-prompts-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-human-prompts');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'worker-human-prompts' } },
    ...Array.from({ length: 7 }, (_, index) => [
      { type: 'user.message', data: { content: `Human prompt ${index + 1}.` } },
      { type: 'user.message', data: { content: '[Double Supervisor Notice]\nRefuted claim: Artifact mismatch.' } },
    ]).flat(),
    { type: 'user.message', data: { content: `${'x'.repeat(650)}[Double Supervisor Notice]` } },
    { type: 'assistant.message', data: { content: 'Verified the artifact.' } },
  ]);
  runWatcher(`
dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))
`);
  const bundle = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  assert.deepEqual(bundle.map((wake) => wake.event_range), [[0, 16]]);
  assert.deepEqual(bundle[0].recent_user_prompts, [
    { event: 5, content: 'Human prompt 3.' },
    { event: 7, content: 'Human prompt 4.' },
    { event: 9, content: 'Human prompt 5.' },
    { event: 11, content: 'Human prompt 6.' },
    { event: 13, content: 'Human prompt 7.' },
  ]);
});

test('RESOLVED rows close cited refutations and report unmatched line citations', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-resolutions-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-resolutions');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [{ type: 'session.start', data: { sessionId: 'worker-resolutions' } }]);
  const ledger = join(outDir, 'double-audit.tsv');
  const original = auditHeader
    + auditRow('[0, 1]', 'REFUTED', 'Artifact A', 'source-a', 'Counter-evidence A')
    + auditRow('[0, 1]', 'REFUTED', 'Artifact B')
    + auditRow('[0, 1]', 'VERIFIED', 'Unrelated claim')
    + auditRow('[2, 3]', 'RESOLVED', 'L2 L2 Fixed A and B', 'resolves:L3,L2; fix-proof', 'Both artifacts now match.')
    + auditRow('[2, 3]', 'RESOLVED', 'Invalid citations', 'resolves:L4,L9,L99; bad-proof')
    + auditRow('[2, 3]', 'RESOLVED', 'No leading citation', 'proof mentions L4 later')
    + auditRow('[2, 3]', 'RESOLVED', 'L2 Repeated resolution', 'later-proof');
  writeFileSync(ledger, original);
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(poll(), []);
  const markdown = join(outDir, 'double-audit.md');
  const text = readFileSync(markdown, 'utf8');
  assert.match(text, /## Open refutations \(0\)\n\nNone\./);
  assert.match(text, /\| Refutations \| 0 open, 2 resolved \|/);
  assert.match(text, /## Resolved refutations \(2\)/);
  assert.match(text, /\| L3 \| L5 \| Artifact B \| resolves:L3,L2; fix-proof \|/);
  assert.match(text, /\| L2 \| L5 \| Artifact A \| resolves:L3,L2; fix-proof \|/);
  assert.match(text, /- L6 cites L4\./);
  assert.match(text, /- L6 cites L9\./);
  assert.match(text, /- L6 cites L99\./);
  assert.match(text, /- L7 cites no L<line> id\./);
  assert.equal(readFileSync(ledger, 'utf8'), original);
  appendFileSync(ledger, auditRow('[4, 5]', 'REFUTED', 'Artifact A'));
  assert.deepEqual(poll(), []);
  const recurrence = readFileSync(markdown, 'utf8');
  assert.match(recurrence, /## Open refutations \(1\)/);
  assert.match(recurrence, /\| L9 \| \[4, 5\] \| Artifact A \|/);
  assert.match(recurrence, /- L6 cites L9\./);
});

for (const range of ['[0, 1]', 'all', '*']) {
  test(`RESOLVED rows with event_range ${range} never acknowledge a pending wake`, (t) => {
    const base = mkdtempSync(join(tmpdir(), 'double-resolved-ack-'));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const sessionDir = join(base, 'worker-resolved-ack');
    const outDir = join(base, 'out');
    mkdirSync(sessionDir);
    mkdirSync(outDir);
    writeEvents(sessionDir, [
      { type: 'session.start', data: { sessionId: 'worker-resolved-ack' } },
      { type: 'assistant.message', data: { content: 'Verified the fixed artifact.' } },
    ]);
    const ledger = join(outDir, 'double-audit.tsv');
    writeFileSync(ledger, auditHeader + auditRow('[20, 21]', 'REFUTED', 'Old artifact'));
    const markdown = join(outDir, 'double-audit.md');
    writeFileSync(markdown, 'The previous complete audit.\n');
    const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
    assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
    appendFileSync(ledger, auditRow(range, 'RESOLVED', 'L2 Fixed the artifact'));
    assert.deepEqual(poll().map((w) => w.event_range), [[0, 1]]);
    assert.equal(readFileSync(markdown, 'utf8'), 'The previous complete audit.\n');
    appendFileSync(ledger, auditRow('[0, 1]', 'VERIFIED', 'Fixed artifact'));
    assert.deepEqual(poll(), []);
    assert.match(readFileSync(markdown, 'utf8'), /## Open refutations \(0\)/);
    assert.match(readFileSync(markdown, 'utf8'), /\| L2 \| L3 \| Old artifact \|/);
  });
}

for (const answer of ['tool.execution_complete', 'user.message']) {
  test(`Pending question shows narrowest-span premises and clears after ${answer} without a ledger change`, (t) => {
    const base = mkdtempSync(join(tmpdir(), 'double-pending-question-'));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const sessionDir = join(base, 'worker-question');
    const outDir = join(base, 'out');
    mkdirSync(sessionDir);
    mkdirSync(outDir);
    const events = [
      { type: 'session.start', data: { sessionId: 'worker-question' } },
      { type: 'assistant.message', data: { toolRequests: [{
        name: 'ask_user', toolCallId: 'ask-gate',
        arguments: JSON.stringify({ question: 'Which comparator owns the check?', choices: ['A preserves fields | values', 'B replays\nfixtures'] }),
      }] } },
      { type: 'tool.execution_start', data: { toolCallId: 'ask-gate', toolName: 'ask_user' } },
      { type: 'assistant.message', data: { parentToolCallId: 'child', toolRequests: [{
        name: 'ask_user', toolCallId: 'nested-ask', arguments: { question: 'Nested question' },
      }] } },
      { type: 'user.message', data: { parentToolCallId: 'child', content: 'Nested answer' } },
      { type: 'tool.execution_complete', data: { toolCallId: 'unrelated', result: { content: 'The ask-gate is still pending.' } } },
    ];
    writeEvents(sessionDir, events);
    const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
    assert.deepEqual(poll().map((w) => w.event_range), [[0, 2]]);
    const markdown = join(outDir, 'double-audit.md');
    assert.equal(existsSync(markdown), false);
    const ledger = join(outDir, 'double-audit.tsv');
    const recorded = auditHeader
      + auditRow('[0, 100]', 'NOTE', 'Broad trail is not a gate premise')
      + auditRow('all', 'NOTE', 'Symbolic fallback is not a gate premise')
      + auditRow('[0, 2]', 'VERIFIED', 'A preserves both fields', 'comparator', 'Both deterministic fields remain.')
      + auditRow('[0, 2]', 'ESCALATE_TRADEOFF', 'B replays the fixtures', 'replay', 'The replay covers both fixtures.')
      + auditRow('[0, 2]', 'RESOLVED', 'L99 Resolution is not a gate premise');
    writeFileSync(ledger, recorded);
    assert.deepEqual(poll(), []);
    const text = readFileSync(markdown, 'utf8');
    assert.match(text, /## Pending question\n/);
    const pending = text.split('## Pending question\n')[1].split('## Open refutations')[0];
    assert.match(pending, /Worker event 1 is waiting on this `ask_user` question\./);
    assert.match(pending, /> Which comparator owns the check\?/);
    assert.match(pending, /- A preserves fields \\\| values/);
    assert.match(pending, /- B replays fixtures/);
    assert.match(pending, /\| L4 \| VERIFIED \| A preserves both fields \| Both deterministic fields remain\. \|/);
    assert.match(pending, /\| L5 \| ESCALATE_TRADEOFF \| B replays the fixtures \| The replay covers both fixtures\. \|/);
    assert.doesNotMatch(pending, /Broad trail|Symbolic fallback|Resolution is not|Nested/);
    const ledgerMtime = statSync(ledger).mtimeMs;
    writeEvents(sessionDir, [...events, {
      type: answer,
      data: answer === 'user.message'
        ? { content: 'Use A.' }
        : { toolCallId: 'ask-gate', success: true, result: { content: 'Use A.' } },
    }]);
    assert.deepEqual(poll(), []);
    const answered = readFileSync(markdown, 'utf8');
    assert.doesNotMatch(answered, /## Pending question/);
    assert.match(answered, /## Recent claims/);
    assert.equal(readFileSync(ledger, 'utf8'), recorded);
    assert.equal(statSync(ledger).mtimeMs, ledgerMtime);
  });
}

test('a forked worker never displays an inherited or nested ask_user gate', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-fork-question-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-fork');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'parent' } },
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'ask_user', toolCallId: 'parent-ask', arguments: { question: 'Inherited question' },
    }] } },
    { type: 'tool.execution_start', data: { toolCallId: 'parent-ask', toolName: 'ask_user' } },
    { type: 'session.start', data: { sessionId: 'worker-fork' } },
    { type: 'assistant.message', data: { parentToolCallId: 'child', toolRequests: [{
      name: 'ask_user', toolCallId: 'nested-ask', arguments: { question: 'Nested question' },
    }] } },
  ]);
  writeFileSync(join(outDir, 'double-audit.tsv'), auditHeader + auditRow('[0, 2]', 'VERIFIED', 'Parent premise'));
  assert.deepEqual(JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`)), []);
  const text = readFileSync(join(outDir, 'double-audit.md'), 'utf8');
  assert.match(text, /\| Worker session \| `worker-fork` \|/);
  assert.doesNotMatch(text, /## Pending question|Inherited question|Nested question/);
});

test('audit markdown stays bounded and unchanged polls preserve its mtime', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-bounded-audit-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-bounded');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [{ type: 'session.start', data: { sessionId: 'worker-bounded' } }]);
  const long = 'Long | claim and evidence text. '.repeat(100);
  const rows = Array.from({ length: 300 }, (_, index) => {
    const range = `[${index * 10}, ${index * 10 + 9}]`;
    return auditRow(range, 'REFUTED', long, long, long)
      + auditRow(range, 'RESOLVED', `L${index * 4 + 2} Fixed ${long}`, long, long)
      + auditRow(range, 'REFUTED', long, long, long)
      + auditRow(range, 'VERIFIED', long, long, long);
  }).join('');
  const ledger = join(outDir, 'double-audit.tsv');
  writeFileSync(ledger, auditHeader + rows);
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(poll(), []);
  const markdown = join(outDir, 'double-audit.md');
  const text = readFileSync(markdown, 'utf8');
  assert.ok(Buffer.byteLength(text) < 40_000, `${Buffer.byteLength(text)} bytes`);
  assert.match(text, /1200 rows across 300 wakes/);
  assert.match(text, /## Recent wakes \(last 20 of 300\)/);
  assert.match(text, /## Recent claims \(last 15\)/);
  assert.match(text, /275 older open refutations, L4 to L1100, are in double-audit\.tsv\./);
  assert.match(text, /290 older resolutions are in double-audit\.tsv\./);
  assert.match(text, /Long \\\| claim/);
  assert.match(text, /\.\.\./);
  const past = new Date('2000-01-01T00:00:00Z');
  utimesSync(markdown, past, past);
  const mtime = statSync(markdown).mtimeMs;
  assert.deepEqual(poll(), []);
  assert.equal(readFileSync(markdown, 'utf8'), text);
  assert.equal(statSync(markdown).mtimeMs, mtime);
  writeFileSync(markdown, 'A manually edited summary.\n');
  const future = new Date(Date.now() + 60_000);
  utimesSync(markdown, future, future);
  assert.deepEqual(poll(), []);
  assert.equal(readFileSync(markdown, 'utf8'), text);
  assert.equal(readFileSync(ledger, 'utf8'), auditHeader + rows);
});

test('wake bundles list top-level prose claims, fall back to reasoning, and require one row for claim-free gates', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-claim-context-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-context');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'worker-context' } },
    { type: 'assistant.message', data: {
      content: 'Verified artifact A. All tests passed!\n```text\nVerified code example.\n```\nThe output matched.',
      reasoningText: 'Verified an omitted reasoning claim.',
    } },
    { type: 'assistant.message', data: { parentToolCallId: 'child', content: 'Verified a child claim.' } },
    { type: 'assistant.message', data: {
      content: 'Continuing.\n```text\nVerified another code example.\n```',
      reasoningText: 'The root cause is stale state.\n```text\nVerified a reasoning code example.\n```\nConfirmed the recovery.',
    } },
    { type: 'assistant.message', data: { content: 'Which option do you prefer?' } },
  ]);
  runWatcher(`dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))`);
  const bundle = JSON.parse(readFileSync(join(outDir, 'double-wake-bundle.json'), 'utf8'));
  assert.deepEqual(bundle.map((w) => ({ range: w.event_range, claims: w.claims, count: w.claim_count })), [
    { range: [0, 1], claims: ['Verified artifact A.', 'All tests passed!', 'The output matched.'], count: 3 },
    { range: [2, 3], claims: ['The root cause is stale state.', 'Confirmed the recovery.'], count: 2 },
    { range: [4, 4], claims: [], count: 1 },
  ]);
});

test('symbolic fallback requires one new audit row per extracted claim', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-symbolic-claims-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-symbolic-claims');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'assistant.message', data: { content: 'Verified artifact A. Verified artifact B.' } },
  ]);
  const poll = () => JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`));
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 0]]);
  const ledger = join(outDir, 'double-audit.tsv');
  writeFileSync(ledger, auditHeader + auditRow('all', 'NOTE'));
  assert.deepEqual(poll().map((w) => w.event_range), [[0, 0]]);
  appendFileSync(ledger, auditRow('W1'));
  assert.deepEqual(poll(), []);
});

test('session prefixes must be unambiguous and exact directories take precedence', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'double-prefix-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const stateRoot = join(home, 'session-state');
  for (const name of ['worker-beta', 'worker-alpha-longer', 'worker-alpha']) {
    mkdirSync(join(stateRoot, name), { recursive: true });
  }
  writeFileSync(join(stateRoot, 'worker-file'), '');
  const run = (id) => spawnSync('python', [watchScript, id, '--replay', '--out-dir', join(home, 'out')], {
    env: { ...process.env, COPILOT_HOME: home },
    encoding: 'utf8',
  });
  const ambiguous = run('worker-');
  assert.equal(ambiguous.status, 1);
  assert.equal(ambiguous.stderr.trim(), "Ambiguous session prefix 'worker-' matches 3 sessions: worker-alpha, worker-alpha-longer, worker-beta");
  assert.equal(run('worker-alpha').status, 0);
  assert.match(run('worker-b').stdout, /Session worker-beta /);
  const missing = run('missing');
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr.trim(), 'No session matching missing');
});

test('watcher ignores conversational must-be phrases and shell words but preserves causal claims and file paths', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-signal-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-signal');
  mkdirSync(sessionDir);
  const phrases = [
    'I must be mindful.',
    'We must be careful.',
    'The agent must be cautious.',
    'They must be sure about the next step.',
    'They must be able to proceed.',
    'The problem must be a stale cache.',
    'The failure must be caused by a stale cache.',
    'The root cause must be a stale cache.',
  ];
  const out = runWatcher(`
session_dir = pathlib.Path(${JSON.stringify(sessionDir)})
phrases = ${JSON.stringify(phrases)}
counts = []
for phrase in phrases:
    events = [
        {"type": "assistant.message", "data": {"reasoningText": phrase, "toolRequests": [{"name": "powershell", "toolCallId": "c1"}]}},
        {"type": "tool.execution_complete", "data": {"toolCallId": "c1", "success": True}},
    ]
    counts.append(len(dw.scan_events(session_dir, lines=[json.dumps(e) for e in events])[0]))
events = [
    {"type": "assistant.message", "data": {"content": "Verified output.", "toolRequests": [{"name": "powershell", "toolCallId": "c1"}]}},
    {"type": "tool.execution_start", "data": {
        "toolCallId": "c1", "toolName": "powershell",
        "arguments": {"command": "emit > test_out.txt; emit > src/app.py; emit > skills/double/SKILL.md; emit > logs/output"},
        "shellToolInfo": {"hasWriteFileRedirection": True, "possiblePaths": ${JSON.stringify(['status', 'push', 'throw', '$env:GH_TOKEN', 'Directory', 'no doublexmax token', 'test_out.txt', 'src/app.py', 'skills\\double\\SKILL.md', 'logs/output', '$env:TEMP/out.txt', 'not a path.txt'])}},
    }},
    {"type": "tool.execution_complete", "data": {"toolCallId": "c1", "success": True}},
]
wakes = dw.scan_events(session_dir, lines=[json.dumps(e) for e in events])[0]
print(json.dumps({"counts": counts, "paths": wakes[0]["touched_files"]}))
`);
  assert.deepEqual(JSON.parse(out), {
    counts: [0, 0, 0, 0, 0, 1, 1, 1],
    paths: ['test_out.txt', 'src/app.py', 'skills\\double\\SKILL.md', 'logs/output'],
  });
});

test('redirected paths preserve spaces while rejecting shell syntax and URLs', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-spaced-paths-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const paths = [
    'C:\\work tree\\test results\\assertions.xml', '/tmp/test results/assertions.xml', 'logs with spaces/output',
    'result.xml', 'not a path.txt', 'status', 'https://example.com/result.xml', 'http://example.com/result.xml',
    '$env:TEMP/result.xml', 'logs/*.xml', 'logs/"result.xml"', "logs/'result.xml'", 'logs/<result.xml',
    'logs/>result.xml', 'logs/|result.xml', 'logs/\rresult.xml', 'logs/\nresult.xml', 'logs/\tresult.xml',
  ];
  const command = paths.slice(0, 4).map((path) => `emit > "${path}"`).join('; ');
  writeEvents(base, [
    { type: 'assistant.message', data: {
      content: 'Verified the test output.',
      toolRequests: [{ name: 'powershell', toolCallId: 'write', arguments: { command } }],
    } },
    { type: 'tool.execution_start', data: {
      toolCallId: 'write', toolName: 'powershell', arguments: { command },
      shellToolInfo: { hasWriteFileRedirection: true, possiblePaths: paths },
    } },
    { type: 'tool.execution_complete', data: { toolCallId: 'write', success: true } },
  ]);
  const wakes = JSON.parse(runWatcher(`
print(json.dumps(dw.scan_events(pathlib.Path(${JSON.stringify(base)}))[0]))
`));
  assert.deepEqual(wakes.map((w) => w.touched_files), [paths.slice(0, 4)]);
});

test('redirected verification paths trigger checkpoint drift without verification words in the command', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-redirect-drift-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  writeEvents(base, [
    { type: 'assistant.message', data: {
      toolRequests: [{ name: 'powershell', toolCallId: 'write', arguments: { command: 'emit > "$env:OUTPUT_FILE"' } }],
    } },
    { type: 'tool.execution_start', data: {
      toolCallId: 'write', toolName: 'powershell', arguments: { command: 'emit > "$env:OUTPUT_FILE"' },
      shellToolInfo: { hasWriteFileRedirection: true, possiblePaths: ['test results/assertions.xml'] },
    } },
    { type: 'tool.execution_complete', data: { toolCallId: 'write', success: true } },
    { type: 'assistant.message', data: {
      toolRequests: [{ name: 'sql', toolCallId: 'checkpoint', arguments: { query: "UPDATE todos SET status='done'" } }],
    } },
    { type: 'tool.execution_complete', data: { toolCallId: 'checkpoint', success: true } },
  ]);
  const wakes = JSON.parse(runWatcher(`
print(json.dumps(dw.scan_events(pathlib.Path(${JSON.stringify(base)}))[0]))
`));
  assert.deepEqual(wakes.map((w) => ({ trigger: w.trigger, touched: w.touched_files })), [
    { trigger: 'T3_CHECKPOINT_DRIFT', touched: ['test results/assertions.xml'] },
  ]);
});

test('range context selects the active todo, falls back to the latest todo, and tolerates a missing database', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-todo-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const db = new DatabaseSync(join(base, 'session.db'));
  db.exec('CREATE TABLE todos (id TEXT, title TEXT, status TEXT, updated_at TEXT)');
  db.prepare('INSERT INTO todos VALUES (?, ?, ?, ?)').run('active', 'Finish the lifecycle', 'in_progress', '2026-11-01');
  db.prepare('INSERT INTO todos VALUES (?, ?, ?, ?)').run('latest', 'Check the audit', 'pending', '2026-11-02');
  const context = (dir) => JSON.parse(runWatcher(`
print(json.dumps(dw.extract_range_context(pathlib.Path(${JSON.stringify(dir)}), [], 0, 0, -1)))
`)).active_todo_anchor;
  assert.deepEqual(context(base), { id: 'active', title: 'Finish the lifecycle', status: 'in_progress' });
  db.exec("UPDATE todos SET status = 'done' WHERE id = 'active'");
  assert.deepEqual(context(base), { id: 'latest', title: 'Check the audit', status: 'pending' });
  db.close();
  assert.equal(context(join(base, 'missing')), null);
});

test('tool-only human gates include tool names and arguments in trigger_detail', () => {
  const out = runWatcher(`
events = [
    {"type": "assistant.message", "data": {"toolRequests": [{"name": "task_complete", "toolCallId": "c1", "arguments": {"summary": "Done"}}]}},
    {"type": "tool.execution_complete", "data": {"toolCallId": "c1", "success": True}},
    {"type": "assistant.message", "data": {"toolRequests": [{"name": "ask_user", "toolCallId": "c2", "arguments": {"question": "Which one?"}}]}},
    {"type": "tool.execution_start", "data": {"toolCallId": "c2"}},
]
wakes = dw.scan_events(pathlib.Path("worker-tools"), lines=[json.dumps(e) for e in events])[0]
print(json.dumps([{"trigger": w["trigger"], "detail": w["trigger_detail"]} for w in wakes]))
`);
  assert.deepEqual(JSON.parse(out), [
    { trigger: 'T1_HUMAN_GATE', detail: "task_complete({'summary': 'Done'})" },
    { trigger: 'T1_HUMAN_GATE', detail: "ask_user({'question': 'Which one?'})" },
  ]);
});

test('wait suppresses a duplicate live monitor and recovers a dead monitor', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'double-monitor-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const sessionDir = join(home, 'session-state', 'worker-monitor');
  const outDir = join(home, 'session-state', 'double-monitor', 'files');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  writeEvents(sessionDir, [{ type: 'session.shutdown', data: {} }]);
  const statePath = join(outDir, 'double-lifecycle.json');
  const state = {
    worker_session_id: 'worker-monitor',
    double_session_id: 'double-monitor',
    phase: 'watching',
    queued: 0,
    monitors: 1,
    monitor_pid: process.pid,
    worker_active: true,
    wake_count: 7,
    last_event_size: 0,
    updated_at: Date.now(),
  };
  writeFileSync(statePath, JSON.stringify(state));
  const wait = () => JSON.parse(execFileSync('python', [watchScript, 'worker-monitor', '--wait', '--out-dir', outDir, '--idle-exit-seconds', '0'], {
    env: { ...process.env, COPILOT_HOME: home },
    encoding: 'utf8',
    timeout: 5000,
  }).trim());
  assert.deepEqual(wait(), {
    status: 'DUPLICATE_MONITOR_SUPPRESSED',
    monitor_pid: process.pid,
    worker_session_id: 'worker-monitor',
  });
  assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')), state);
  writeFileSync(statePath, JSON.stringify({ ...state, monitor_pid: 2147483647 }));
  assert.equal(wait().status, 'PARENT_INACTIVE');
  const recovered = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(recovered.phase, 'idle');
  assert.equal(recovered.monitors, 0);
  assert.equal(recovered.monitor_pid, null);
  assert.equal(recovered.double_session_id, 'double-monitor');
  assert.equal(recovered.wake_count, 7);
});

test('concurrent wait processes keep one live monitor without failing competing commands', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-monitor-race-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const result = JSON.parse(runPy(`
import json, os, pathlib, subprocess, sys, time
observations = []
for wave in range(3):
    home = pathlib.Path(${JSON.stringify(base)}) / str(wave)
    worker = home / "session-state" / "worker-race"
    output = home / "session-state" / "double-race" / "files"
    worker.mkdir(parents=True)
    output.mkdir(parents=True)
    events = worker / "events.jsonl"
    events.write_text(json.dumps({"type": "tool.execution_start", "data": {"toolCallId": "live", "toolName": "powershell"}}) + "\\n", encoding="utf-8")
    command = [sys.executable, ${JSON.stringify(watchScript)}, worker.name, "--wait", "--interval", "0.02", "--idle-exit-seconds", "0", "--out-dir", str(output)]
    processes = [subprocess.Popen(command, env={**os.environ, "COPILOT_HOME": str(home)}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(8)]
    try:
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline and sum(p.poll() is None for p in processes) > 1:
            time.sleep(0.02)
        live = sum(p.poll() is None for p in processes)
        with events.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps({"type": "session.shutdown", "data": {}}) + "\\n")
        statuses, errors = [], []
        for process in processes:
            stdout, stderr = process.communicate(timeout=5)
            if process.returncode == 0:
                statuses.append(json.loads(stdout)["status"])
            else:
                errors.append(stderr.strip().splitlines()[-1] if stderr.strip() else f"exit {process.returncode}")
        observations.append({"live": live, "suppressed": statuses.count("DUPLICATE_MONITOR_SUPPRESSED"), "idle": statuses.count("PARENT_INACTIVE"), "errors": errors})
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=5)
print(json.dumps(observations))
`));
  assert.deepEqual(result, Array.from({ length: 3 }, () => ({ live: 1, suppressed: 7, idle: 1, errors: [] })));
});

function extensionHarness(t, { sessionId = 'worker-ext', marker = true, workerRunning = 0, doubleRunning = 0, native = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'double-ext-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sdkDir = join(base, 'node_modules', '@github', 'copilot-sdk');
  mkdirSync(sdkDir, { recursive: true });
  writeFileSync(join(sdkDir, 'package.json'), JSON.stringify({
    name: '@github/copilot-sdk',
    type: 'module',
    exports: { './extension': './extension.mjs' },
  }));
  writeFileSync(join(sdkDir, 'extension.mjs'), `
export let registeredHooks;
export let doubleSession;
export const deliveries = [];
const listeners = new Set();
let deliveryError;
let deliveryResult;
export function failNextDelivery(message) { deliveryError = new Error(message); }
export function denyNextDeliveryResult(result = { resultType: 'denied' }) { deliveryResult = result; }
async function deliver(value) {
  deliveries.push(value);
  if (deliveryError) {
    const error = deliveryError;
    deliveryError = undefined;
    throw error;
  }
}
export const session = {
  sessionId: process.env.DOUBLE_TEST_SESSION_ID,
  rpc: { tools: { execute: async (request) => {
    const decision = await registeredHooks?.onPreToolUse?.({
      toolName: request.name, toolArgs: request.arguments,
    }, { sessionId: session.sessionId });
    if (decision?.permissionDecision === 'deny') {
      return {
        resultType: 'denied',
        permissionDecision: 'deny',
        textResultForLlm: \`Denied by preToolUse hook: \${decision.permissionDecisionReason}\`,
      };
    }
    if (deliveryResult !== undefined) {
      const result = deliveryResult;
      deliveryResult = undefined;
      return result;
    }
    return deliver({ transport: 'rpc', ...request });
  } } },
  send: async (request) => deliver({ transport: 'send', ...request }),
  on: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
};
export async function emit(event) { await Promise.all([...listeners].map((listener) => listener(event))); }
export async function joinSession(cfg) {
  registeredHooks = cfg.hooks;
  doubleSession = cfg.tools?.find(tool => tool.name === 'double_session')?.handler;
  if (${native}) {
    let agent = null;
    session.rpc.agent = {
      select: async ({ name }) => { agent = { id: name }; return { agent }; },
      getCurrent: async () => ({ agent }),
    };
    session.rpc.management = {
      list: async () => ({ sessions: [
        { sessionId: 'worker-ext', state: 'busy' },
        { sessionId: 'double-child-99', parentSessionId: 'worker-ext', state: 'idle' },
        { sessionId: 'other', parentSessionId: 'someone-else', state: 'idle' },
      ].filter(peer => peer.sessionId !== session.sessionId) }),
      message: async request => { await deliver(request); return { accepted: true }; },
    };
  }
  return session;
}
`);

  const customHome = join(base, 'copilot-home');
  const workerDir = join(customHome, 'session-state', 'worker-ext');
  mkdirSync(workerDir, { recursive: true });
  if (marker) writeFileSync(join(workerDir, 'double-supervised'), 'double-child-99\n');
  const outDir = join(customHome, 'session-state', 'double-child-99', 'files');
  mkdirSync(outDir, { recursive: true });

  const db = new DatabaseSync(join(customHome, 'data.db'));
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, agent TEXT, is_running INTEGER, was_interrupted INTEGER, archived_at TEXT, created_at TEXT);
    CREATE TABLE chat_parent_links (session_id TEXT, parent_session_id TEXT);
  `);
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?)').run('worker-ext', 'Worker', 'poteto', workerRunning, 0, null, '2026-11-01T00:00:00Z');
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?)').run('double-child-99', 'Double: worker', 'double', doubleRunning, 0, null, '2026-11-01T00:00:00Z');
  db.prepare('INSERT INTO chat_parent_links VALUES (?, ?)').run('double-child-99', 'worker-ext');
  db.close();
  if (native) rmSync(join(customHome, 'data.db'));

  const extCopy = join(base, 'extension.mjs');
  const extSrc = readFileSync(join(root, 'extensions', 'double', 'extension.mjs'), 'utf8')
    .replace('const pstackRoot = join(homedir(), ".copilot", "pstack");', `const pstackRoot = ${JSON.stringify(root)};`);
  writeFileSync(extCopy, extSrc);

  const statePath = join(outDir, 'double-lifecycle.json');
  return {
    base, customHome, outDir, statePath, workerDir,
    run(code, current = sessionId) {
      const runner = join(base, 'run.mjs');
      writeFileSync(runner, `
import './extension.mjs';
import { registeredHooks, session, deliveries, emit, failNextDelivery, denyNextDeliveryResult, doubleSession } from '@github/copilot-sdk/extension';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
const inv = { sessionId: session.sessionId };
const statePath = ${JSON.stringify(statePath)};
const readState = () => existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
const writeState = (state) => writeFileSync(statePath, JSON.stringify(state));
const setRunning = (id, value) => {
  const db = new DatabaseSync(${JSON.stringify(join(customHome, 'data.db'))});
  db.prepare('UPDATE sessions SET is_running = ? WHERE id = ?').run(value, id);
  db.close();
};
const waitUntil = async (condition) => {
  const deadline = Date.now() + 4000;
  while (!condition() && Date.now() < deadline) await sleep(20);
  if (!condition()) throw new Error('Expected runtime wake or lifecycle transition was not observed.');
};
${code}
`);
      return JSON.parse(execFileSync(process.execPath, [runner], {
        cwd: base,
        env: { ...process.env, COPILOT_HOME: customHome, DOUBLE_TEST_SESSION_ID: current },
        encoding: 'utf8',
        timeout: 10_000,
      }).trim());
    },
  };
}

function lifecycleState(phase, values = {}) {
  return {
    worker_session_id: 'worker-ext',
    double_session_id: 'double-child-99',
    phase,
    queued: 0,
    monitors: 0,
    monitor_pid: null,
    worker_active: false,
    wake_count: 0,
    last_event_size: 0,
    updated_at: Date.now(),
    ...values,
  };
}

function wakePrompt(harness) {
  return `Parent session active; run python "${watchScript}" worker-ext --wait --out-dir "${harness.outDir}" and append audit rows to double-audit.tsv in "${harness.outDir}".`;
}

test('App pairs still wake when the SDK exposes peer management', (t) => {
  const h = extensionHarness(t);
  const result = h.run(`
session.rpc.management = { list: async () => ({ sessions: [] }) };
await registeredHooks.onUserPromptSubmitted({}, inv);
console.log(JSON.stringify(deliveries));`);
  assert.deepEqual(result, [{ transport: 'rpc', name: 'send_session_message',
    arguments: { session_id: 'double-child-99', delivery_mode: 'immediate', message: wakePrompt(h) } }]);
});

test('native Double requires an owned child and confirmed agent before waking it without data.db', (t) => {
  const h = extensionHarness(t, { native: true, marker: false });
  const worker = h.run(`
const wrong = await doubleSession({ action: 'bind', peerId: 'other' }, inv);
const bound = await doubleSession({ action: 'bind', peerId: 'double-child-99' }, inv);
await registeredHooks.onPostToolUse({}, inv);
console.log(JSON.stringify({ wrong, bound, deliveries }));`);
  assert.equal(worker.wrong.resultType, 'failure');
  assert.equal(JSON.parse(worker.bound).status, 'pending');
  assert.deepEqual(worker.deliveries, []);
  const child = h.run(`
const verified = await doubleSession({ action: 'verify', peerId: 'worker-ext' }, inv);
console.log(JSON.stringify({ verified, agent: await session.rpc.agent.getCurrent() }));`, 'double-child-99');
  assert.equal(child.agent.agent.id, 'double');
  assert.equal(JSON.parse(child.verified).outDir, h.outDir);
  const result = h.run(`
await registeredHooks.onUserPromptSubmitted({}, inv);
await registeredHooks.onPostToolUse({}, inv);
console.log(JSON.stringify({ deliveries, state: readState() }));`);
  assert.deepEqual(result.deliveries, [{ targetSessionId: 'double-child-99', message: wakePrompt(h) }]);
  assert.equal(result.state.wake_accepted, true);
});

test('native Double rejects a failed agent switch and never wakes a stale peer', (t) => {
  const h = extensionHarness(t, { native: true });
  const failure = h.run(`
session.rpc.agent.select = async () => ({ agent: { id: 'double' } });
console.log(JSON.stringify(await doubleSession({ action: 'verify', peerId: 'worker-ext' }, inv)));`, 'double-child-99');
  assert.equal(failure.resultType, 'failure');
  assert.equal(existsSync(join(h.outDir, 'double-worker')), false);
  writeFileSync(join(h.outDir, 'double-worker'), 'worker-ext');
  const result = h.run(`
session.rpc.management.message = async () => ({ accepted: false });
await registeredHooks.onUserPromptSubmitted({}, inv);
const state = readState();
session.rpc.management.list = async () => ({ sessions: [] });
await registeredHooks.onUserPromptSubmitted({}, inv);
console.log(JSON.stringify({ state, latest: readState() }));`);
  assert.equal(result.state.phase, 'idle');
  assert.equal(result.latest.wake_count, 1);
});

test('native verifier audits a worker gate, idles and wakes on new activity without data.db', (t) => {
  const h = extensionHarness(t, { native: true });
  const verified = h.run(`
const pair = JSON.parse(await doubleSession({ action: 'verify', peerId: 'worker-ext' }, inv));
await registeredHooks.onPostToolUse({}, inv);
console.log(JSON.stringify(pair));`, 'double-child-99');
  writeEvents(h.workerDir, [
    { type: 'session.start', data: { sessionId: 'worker-ext' } },
    { type: 'assistant.message', data: { toolRequests: [{ name: 'ask_user', toolCallId: 'gate', arguments: { message: 'Proceed?' } }] } },
    { type: 'tool.execution_start', data: { toolName: 'ask_user', toolCallId: 'gate' } },
    { type: 'tool.execution_complete', data: { toolCallId: 'gate', success: true } },
    { type: 'session.usage_checkpoint', data: {} },
  ]);
  const wait = () => execFileSync('python', [watchScript, verified.worker, '--wait', '--out-dir', verified.outDir,
    '--idle-exit-seconds', '0'], { env: { ...process.env, COPILOT_HOME: h.customHome }, encoding: 'utf8', timeout: 5000 });
  wait();
  const [wake] = JSON.parse(readFileSync(join(h.outDir, 'double-wake-bundle.json'), 'utf8'));
  assert.equal(wake.trigger, 'T1_HUMAN_GATE');
  writeFileSync(join(h.outDir, 'double-audit.tsv'), auditHeader + auditRow(wake.event_range.join('-')));
  assert.equal(JSON.parse(wait()).status, 'PARENT_INACTIVE');
  const resumed = h.run(`
const status = JSON.parse(await doubleSession({ action: 'status' }, inv));
const before = deliveries.length;
await registeredHooks.onUserPromptSubmitted({}, inv);
console.log(JSON.stringify({ status, before, deliveries }));`);
  assert.equal(resumed.status.status, 'paired');
  assert.equal(resumed.status.monitoring, false);
  assert.equal(resumed.before, 0);
  assert.deepEqual(resumed.deliveries, [{ targetSessionId: 'double-child-99', message: wakePrompt(h) }]);
});

test('worker hooks dispatch one runtime wake through pre-tool hooks and deny identical model wake prompts', (t) => {
  const harness = extensionHarness(t);
  const result = harness.run(`
const results = [];
for (const name of ['onSessionStart', 'onUserPromptSubmitted', 'onPreToolUse', 'onPostToolUse', 'onPostToolUseFailure', 'onSessionEnd']) {
  results.push(await registeredHooks[name]?.({ toolName: 'view' }, inv));
}
await Promise.all(Array.from({ length: 10 }, () => registeredHooks.onPostToolUse({ toolName: 'view' }, inv)));
const denied = await registeredHooks.onPreToolUse({
  toolName: 'send_session_message',
  toolArgs: { session_id: 'double-child-99', message: ${JSON.stringify(wakePrompt(harness))} },
}, inv);
console.log(JSON.stringify({ results, deliveries, denied, state: readState() }));
`);
  assert.deepEqual(result.results, [null, null, null, null, null, null]);
  assert.deepEqual(result.deliveries, [{
    transport: 'rpc',
    name: 'send_session_message',
    arguments: { session_id: 'double-child-99', delivery_mode: 'immediate', message: wakePrompt(harness) },
  }]);
  assert.equal(result.state.phase, 'wake_pending');
  assert.equal(result.state.queued, 1);
  assert.equal(result.state.monitors, 0);
  assert.equal(result.state.wake_count, 1);
  assert.equal(result.state.wake_accepted, true);
  assert.equal(result.state.worker_session_id, 'worker-ext');
  assert.equal(result.state.double_session_id, 'double-child-99');
  assert.deepEqual(result.denied, {
    permissionDecision: 'deny',
    permissionDecisionReason: 'Double supervisor activation is runtime-owned.',
  });
});

for (const sessionId of ['worker-ext', 'double-child-99']) {
  test(`accepted wakes coalesce at 16 seconds and retry after five minutes through ${sessionId}`, (t) => {
    const harness = extensionHarness(t, { sessionId, workerRunning: 1 });
    writeFileSync(harness.statePath, JSON.stringify(lifecycleState('idle')));
    const result = harness.run(`
await registeredHooks.onUserPromptSubmitted({}, inv);
const accepted = readState();
for (let retry = 0; retry < 3; retry += 1) {
  writeState({ ...readState(), updated_at: Date.now() - 16000 });
  await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
}
const delayed = readState();
const delayedDeliveries = deliveries.length;
writeState({ ...readState(), double_ext_pid: process.pid, updated_at: Date.now() - 301000 });
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
const expired = readState();
setRunning('double-child-99', 1);
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
console.log(JSON.stringify({ accepted, delayed, delayedDeliveries, expired, started: readState(), deliveries }));
`);
    const delivery = sessionId === 'worker-ext'
      ? { transport: 'rpc', name: 'send_session_message', arguments: { session_id: 'double-child-99', delivery_mode: 'immediate', message: wakePrompt(harness) } }
      : { transport: 'send', prompt: wakePrompt(harness) };
    assert.deepEqual(result.deliveries, [delivery, delivery]);
    assert.equal(result.delayedDeliveries, 1);
    assert.equal(result.accepted.wake_accepted, true);
    assert.deepEqual({
      phase: result.delayed.phase, queued: result.delayed.queued, monitors: result.delayed.monitors,
      monitor_pid: result.delayed.monitor_pid, wake_count: result.delayed.wake_count, wake_accepted: result.delayed.wake_accepted,
    }, { phase: 'wake_pending', queued: 1, monitors: 0, monitor_pid: null, wake_count: 1, wake_accepted: true });
    assert.deepEqual({
      phase: result.expired.phase, queued: result.expired.queued, monitors: result.expired.monitors,
      monitor_pid: result.expired.monitor_pid, wake_count: result.expired.wake_count, wake_accepted: result.expired.wake_accepted,
    }, { phase: 'wake_pending', queued: 1, monitors: 0, monitor_pid: null, wake_count: 2, wake_accepted: true });
    assert.deepEqual({
      phase: result.started.phase, queued: result.started.queued, monitors: result.started.monitors, wake_accepted: result.started.wake_accepted,
    }, { phase: 'watching', queued: 0, monitors: 1, wake_accepted: false });
  });
}

for (const [name, deliveryResult] of [
  ['denied result type', { resultType: 'denied' }],
  ['failure result type', { resultType: 'failure' }],
  ['denied permission', { permissionDecision: 'deny' }],
  ['error result', { error: { message: 'Dispatch failed.' } }],
  ['denied text result', { textResultForLlm: 'Denied by preToolUse hook: Runtime-owned activation.' }],
  ['denied string result', 'Denied by preToolUse hook: Runtime-owned activation.'],
]) {
  test(`non-throwing ${name} resets runtime wake acceptance and permits retry`, (t) => {
    const harness = extensionHarness(t);
    const result = harness.run(`
denyNextDeliveryResult(${JSON.stringify(deliveryResult)});
await registeredHooks.onUserPromptSubmitted({}, inv);
const failed = readState();
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
console.log(JSON.stringify({ failed, retried: readState(), deliveries }));
`);
    assert.deepEqual({
      phase: result.failed.phase, wake_accepted: result.failed.wake_accepted, queued: result.failed.queued,
      monitors: result.failed.monitors, monitor_pid: result.failed.monitor_pid,
    }, { phase: 'idle', wake_accepted: false, queued: 0, monitors: 0, monitor_pid: null });
    assert.deepEqual({
      phase: result.retried.phase, wake_accepted: result.retried.wake_accepted, wake_count: result.retried.wake_count,
    }, { phase: 'wake_pending', wake_accepted: true, wake_count: 2 });
    assert.deepEqual(result.deliveries, [{
      transport: 'rpc',
      name: 'send_session_message',
      arguments: { session_id: 'double-child-99', delivery_mode: 'immediate', message: wakePrompt(harness) },
    }]);
  });
}

test('an accepted wake retries after an interrupted supervisor and resets acceptance on failure', (t) => {
  const harness = extensionHarness(t);
  const result = harness.run(`
await registeredHooks.onUserPromptSubmitted({}, inv);
writeState({ ...readState(), updated_at: Date.now() - 16000 });
const db = new DatabaseSync(${JSON.stringify(join(harness.customHome, 'data.db'))});
db.exec("UPDATE sessions SET was_interrupted = 1 WHERE id = 'double-child-99'");
db.close();
failNextDelivery('interrupted transport');
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
const failed = readState();
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
console.log(JSON.stringify({ failed, retried: readState(), deliveries }));
`);
  assert.deepEqual({
    phase: result.failed.phase, wake_accepted: result.failed.wake_accepted, queued: result.failed.queued,
    monitors: result.failed.monitors, monitor_pid: result.failed.monitor_pid,
  }, { phase: 'idle', wake_accepted: false, queued: 0, monitors: 0, monitor_pid: null });
  assert.deepEqual(result.deliveries.map((d) => d.arguments.message), Array(3).fill(wakePrompt(harness)));
  assert.equal(result.retried.wake_accepted, true);
  assert.equal(result.retried.wake_count, 3);
});

test('legacy Double wake calls are denied while unrelated session messages still activate Double', (t) => {
  const harness = extensionHarness(t);
  const result = harness.run(`
const unrelated = await registeredHooks.onPreToolUse({
  toolName: 'send_session_message', toolArgs: { session_id: 'other-session', message: 'Please --wait for my next update.' },
}, inv);
const denied = await registeredHooks.onPreToolUse({
  toolName: 'send_session_message', toolArgs: { session_id: 'double-child-99', message: 'Parent session active; run double_watch.py worker-ext --wait.' },
}, inv);
const ordinary = await registeredHooks.onPreToolUse({
  toolName: 'send_session_message', toolArgs: { session_id: 'double-child-99', message: 'The requested artifact is ready.' },
}, inv);
console.log(JSON.stringify({ unrelated: unrelated ?? null, denied: denied ?? null, ordinary: ordinary ?? null, deliveries }));
`);
  assert.equal(result.unrelated, null);
  assert.equal(result.ordinary, null);
  assert.deepEqual(result.denied, {
    permissionDecision: 'deny',
    permissionDecisionReason: 'Double supervisor activation is runtime-owned.',
  });
  assert.deepEqual(result.deliveries, [{
    transport: 'rpc',
    name: 'send_session_message',
    arguments: { session_id: 'double-child-99', delivery_mode: 'immediate', message: wakePrompt(harness) },
  }]);
});

test('lifecycle coalesces watching and pending activation, then retries stale connections', (t) => {
  const harness = extensionHarness(t);
  const result = harness.run(`
const observations = [];
writeState({ ...${JSON.stringify(lifecycleState('watching'))}, monitor_pid: process.pid });
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
observations.push({ phase: readState().phase, queued: readState().queued, monitors: readState().monitors, worker_active: readState().worker_active });
setRunning('double-child-99', 1);
writeState(${JSON.stringify(lifecycleState('wake_pending', { queued: 1 }))});
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
observations.push({ phase: readState().phase, queued: readState().queued, monitors: readState().monitors, worker_active: readState().worker_active });
setRunning('double-child-99', 0);
for (const phase of ['watching', 'wake_pending']) {
  writeState({ ...${JSON.stringify(lifecycleState('idle'))}, phase, updated_at: Date.now() - 16000, monitor_pid: 2147483647 });
  await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
  observations.push({ phase: readState().phase, queued: readState().queued, monitors: readState().monitors, wake_count: readState().wake_count });
}
for (const phase of ['watching', 'wake_pending']) {
  writeState({ ...${JSON.stringify(lifecycleState('idle'))}, phase, updated_at: Date.now() - 16000, monitor_pid: 2147483647 });
  await registeredHooks.onSessionEnd({}, inv);
  observations.push({ phase: readState().phase, queued: readState().queued, monitors: readState().monitors, wake_count: readState().wake_count });
}
console.log(JSON.stringify({ observations, deliveries }));
`);
  assert.deepEqual(result.observations.slice(0, 2), [
    { phase: 'watching', queued: 0, monitors: 1, worker_active: true },
    { phase: 'watching', queued: 0, monitors: 1, worker_active: true },
  ]);
  assert.deepEqual(result.observations.slice(2, 4), Array.from({ length: 2 }, () => ({
    phase: 'wake_pending', queued: 1, monitors: 0, wake_count: 1,
  })));
  assert.deepEqual(result.observations.slice(4), Array.from({ length: 2 }, () => ({
    phase: 'idle', queued: 0, monitors: 0, wake_count: 0,
  })));
  assert.equal(result.deliveries.length, 2);
  assert.equal(result.deliveries.every((delivery) => delivery.arguments.message === wakePrompt(harness)), true);
});

for (const sessionId of ['worker-ext', 'double-child-99']) {
  test(`failed runtime transport through ${sessionId} leaves idle state and a later hook retries`, (t) => {
    const harness = extensionHarness(t, { sessionId });
    writeFileSync(harness.statePath, JSON.stringify(lifecycleState('idle')));
    const result = harness.run(`
setRunning('worker-ext', 1);
failNextDelivery('transport rejected');
const first = await registeredHooks.onUserPromptSubmitted({}, inv);
const failed = readState();
const second = await registeredHooks.onPostToolUseFailure({ toolName: 'powershell' }, inv);
console.log(JSON.stringify({ first: first ?? null, second: second ?? null, failed, retried: readState(), deliveries }));
`);
    assert.equal(result.first, null);
    assert.equal(result.second, null);
    assert.deepEqual({
      phase: result.failed.phase,
      queued: result.failed.queued,
      monitors: result.failed.monitors,
      monitor_pid: result.failed.monitor_pid,
      wake_accepted: result.failed.wake_accepted,
    }, { phase: 'idle', queued: 0, monitors: 0, monitor_pid: null, wake_accepted: false });
    assert.equal(result.retried.phase, 'wake_pending');
    assert.equal(result.retried.wake_count, 2);
    assert.deepEqual(result.deliveries.map((delivery) => delivery.arguments?.message || delivery.prompt), [wakePrompt(harness), wakePrompt(harness)]);
  });
}

test('unmarked and archived workers do not dispatch supervisor wakes', (t) => {
  const unmarked = extensionHarness(t, { marker: false });
  assert.deepEqual(unmarked.run(`
const response = await registeredHooks.onUserPromptSubmitted({}, inv);
console.log(JSON.stringify({ response: response ?? null, deliveries }));
`), { response: null, deliveries: [] });
  const archived = extensionHarness(t);
  assert.deepEqual(archived.run(`
const db = new DatabaseSync(${JSON.stringify(join(archived.customHome, 'data.db'))});
db.exec("UPDATE sessions SET archived_at = '2026-11-02' WHERE agent = 'double'");
db.close();
const response = await registeredHooks.onUserPromptSubmitted({}, inv);
console.log(JSON.stringify({ response: response ?? null, deliveries }));
`), { response: null, deliveries: [] });
});

test('Double runtime wakes itself on worker activity and pending wakes without worker hooks', (t) => {
  const harness = extensionHarness(t, { sessionId: 'double-child-99', marker: false });
  writeFileSync(harness.statePath, JSON.stringify(lifecycleState('idle')));
  const result = harness.run(`
setRunning('worker-ext', 1);
await waitUntil(() => deliveries.length === 1);
const first = readState();
await emit({ type: 'assistant.turn_start' });
await waitUntil(() => readState()?.phase === 'watching');
const active = readState();
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
const whileActive = deliveries.length;
setRunning('worker-ext', 0);
writeState({ ...readState(), phase: 'idle', worker_active: false, monitors: 0 });
writeFileSync(${JSON.stringify(join(harness.outDir, 'double-cursor.json'))}, JSON.stringify({
  worker_session_id: 'worker-ext', pending_wakes: [{ event_range: [1, 2] }],
}));
await emit({ type: 'session.idle' });
await waitUntil(() => deliveries.length === 2);
console.log(JSON.stringify({ first, active, whileActive, deliveries, final: readState() }));
`);
  assert.equal(result.first.phase, 'wake_pending');
  assert.equal(result.first.wake_count, 1);
  assert.equal(result.active.phase, 'watching');
  assert.equal(result.active.monitors, 1);
  assert.equal(result.whileActive, 1);
  assert.deepEqual(result.deliveries, [
    { transport: 'send', prompt: wakePrompt(harness) },
    { transport: 'send', prompt: wakePrompt(harness) },
  ]);
  assert.equal(result.final.wake_count, 2);
});

test('idle Double detects appended worker events but does not wake on unchanged idle state', (t) => {
  const harness = extensionHarness(t, { sessionId: 'double-child-99' });
  writeFileSync(harness.statePath, JSON.stringify(lifecycleState('idle')));
  const result = harness.run(`
await sleep(1100);
const before = [...deliveries];
writeFileSync(${JSON.stringify(join(harness.workerDir, 'events.jsonl'))}, '{"type":"user.message","data":{"content":"Continue"}}\\n');
await waitUntil(() => deliveries.length === 1);
console.log(JSON.stringify({ before, deliveries, state: readState() }));
`);
  assert.deepEqual(result.before, []);
  assert.deepEqual(result.deliveries, [{ transport: 'send', prompt: wakePrompt(harness) }]);
  assert.equal(result.state.phase, 'wake_pending');
  assert.equal(result.state.wake_count, 1);
});

test('concurrent worker hooks share one pending activation', (t) => {
  const harness = extensionHarness(t);
  const result = harness.run(`
await Promise.all(Array.from({ length: 24 }, () => registeredHooks.onUserPromptSubmitted({}, inv)));
console.log(JSON.stringify({ deliveries, state: readState() }));
`);
  assert.deepEqual(result.deliveries, [{
    transport: 'rpc',
    name: 'send_session_message',
    arguments: { session_id: 'double-child-99', delivery_mode: 'immediate', message: wakePrompt(harness) },
  }]);
  assert.equal(result.state.wake_count, 1);
  assert.equal(result.state.queued, 1);
  assert.equal(result.state.monitors, 0);
});

test('fresh Double startup records double_ext_pid without duplicate kickoff wake, worker delegates when double_ext_pid is alive, and completed polls render double-audit.md', (t) => {
  const freshDouble = extensionHarness(t, { sessionId: 'double-child-99', workerRunning: 1 });
  const startup = freshDouble.run(`
console.log(JSON.stringify({ deliveries, state: readState() }));
`);
  assert.deepEqual(startup.deliveries, []);
  assert.equal(startup.state.phase, 'wake_pending');
  assert.equal(startup.state.queued, 1);
  assert.equal(startup.state.wake_count, 0);
  assert.equal(Number.isInteger(startup.state.double_ext_pid) && startup.state.double_ext_pid > 0, true);

  const delegated = extensionHarness(t, { sessionId: 'worker-ext' });
  writeFileSync(delegated.statePath, JSON.stringify(lifecycleState('idle', { double_ext_pid: process.pid })));
  const workerResult = delegated.run(`
await registeredHooks.onUserPromptSubmitted({}, inv);
console.log(JSON.stringify({ deliveries, state: readState() }));
`);
  assert.deepEqual(workerResult.deliveries, []);
  assert.equal(workerResult.state.phase, 'idle');
  assert.equal(workerResult.state.worker_active, true);

  writeFileSync(join(delegated.outDir, 'double-audit.tsv'), auditHeader + auditRow('0-3'));
  const ranges = JSON.parse(runWatcher(`
print(json.dumps(dw.read_audit_ranges(pathlib.Path(${JSON.stringify(delegated.outDir)}))))
`));
  assert.deepEqual(ranges, [[0, 3]]);
  assert.equal(existsSync(join(delegated.outDir, 'double-audit.md')), false);
  assert.deepEqual(JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(delegated.workerDir)}), pathlib.Path(${JSON.stringify(delegated.outDir)}))))
`)), []);
  const mdText = readFileSync(join(delegated.outDir, 'double-audit.md'), 'utf8');
  assert.match(mdText, /# Double audit/);
  assert.match(mdText, /\| Worker session \| `worker-ext` \|/);
  assert.match(mdText, /\| \[0, 3\] \| T1_HUMAN_GATE \| 2026-11-02T00:00 \| 1 VERIFIED \|/);
  assert.match(mdText, /\| L2 \| \[0, 3\] \| VERIFIED \| claim \| observed \|/);
});

test('extension resolves supervisor pair even when sessions table omits was_interrupted', (t) => {
  const harness = extensionHarness(t);
  const dbPath = join(harness.customHome, 'data.db');
  rmSync(dbPath);
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, agent TEXT, is_running INTEGER, archived_at TEXT, created_at TEXT);
    CREATE TABLE chat_parent_links (session_id TEXT, parent_session_id TEXT);
    INSERT INTO sessions VALUES ('worker-ext', 'Worker', NULL, 1, NULL, '2026-11-02');
    INSERT INTO sessions VALUES ('double-child-99', 'Double: worker', 'double', 0, NULL, '2026-11-02');
    INSERT INTO chat_parent_links VALUES ('double-child-99', 'worker-ext');
  `);
  db.close();
  const result = harness.run(`
await registeredHooks.onUserPromptSubmitted({}, inv);
writeState({ ...readState(), updated_at: Date.now() - 16050 });
await registeredHooks.onPostToolUse({ toolName: 'view' }, inv);
console.log(JSON.stringify({ deliveries: deliveries.length, state: readState() }));
`);
  assert.equal(result.deliveries, 1);
  assert.equal(result.state.phase, 'wake_pending');
  assert.equal(result.state.wake_accepted, true);
  assert.equal(result.state.wake_count, 1);
});

test('Double registers its runtime when the parent link appears after startup', (t) => {
  const harness = extensionHarness(t, { sessionId: 'double-child-99', marker: false, doubleRunning: 1 });
  const db = new DatabaseSync(join(harness.customHome, 'data.db'));
  db.exec(`
    DELETE FROM chat_parent_links WHERE session_id = 'double-child-99';
    UPDATE sessions SET agent = NULL WHERE id = 'double-child-99';
  `);
  db.close();
  const result = harness.run(`
const startup = readState();
const registrations = { listeners: 0, intervals: [] };
const originalOn = session.on;
session.on = (listener) => {
  registrations.listeners += 1;
  return originalOn(listener);
};
const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (callback, milliseconds) => {
  registrations.intervals.push(milliseconds);
  return originalSetInterval(callback, milliseconds);
};
const db = new DatabaseSync(${JSON.stringify(join(harness.customHome, 'data.db'))});
db.prepare('INSERT INTO chat_parent_links VALUES (?, ?)').run('double-child-99', 'worker-ext');
db.prepare('UPDATE sessions SET agent = ? WHERE id = ?').run('double', 'double-child-99');
db.close();
for (let retry = 0; retry < 3; retry += 1) {
  for (const name of ['onSessionStart', 'onUserPromptSubmitted', 'onPostToolUse']) {
    await registeredHooks[name]({ toolName: 'view' }, inv);
  }
}
const afterHooks = readState();
await emit({ type: 'assistant.turn_start' });
setRunning('double-child-99', 0);
await emit({ type: 'hook.start', data: { hookType: 'agentStop' } });
await emit({ type: 'session.usage_checkpoint' });
const idle = readState();
const beforeActivity = [...deliveries];
setRunning('worker-ext', 1);
writeFileSync(${JSON.stringify(join(harness.workerDir, 'events.jsonl'))}, '{"type":"user.message","data":{"content":"Continue"}}\\n', { flag: 'a' });
await sleep(2200);
console.log(JSON.stringify({ startup, registrations, afterHooks, idle, beforeActivity, deliveries, state: readState() }));
`);
  assert.deepEqual(result.deliveries, [{ transport: 'send', prompt: wakePrompt(harness) }]);
  assert.equal(result.startup, null);
  assert.deepEqual(result.registrations, { listeners: 1, intervals: [1000] });
  assert.equal(result.afterHooks.phase, 'watching');
  assert.equal(result.afterHooks.wake_count, 0);
  assert.equal(result.idle.phase, 'idle');
  assert.equal(result.idle.monitors, 0);
  assert.deepEqual(result.beforeActivity, []);
  assert.equal(result.state.phase, 'wake_pending');
  assert.equal(result.state.queued, 1);
  assert.equal(result.state.wake_count, 1);
  assert.equal(result.state.wake_accepted, true);
});

test('CSV-quoted TSV rows decode verdicts, tabs, and multi-line claims while preserving physical line IDs and LF markdown', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'double-quoted-tsv-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = join(base, 'worker-quoted');
  const outDir = join(base, 'out');
  mkdirSync(sessionDir);
  mkdirSync(outDir);
  writeEvents(sessionDir, [
    { type: 'session.start', data: { sessionId: 'worker-quoted' } },
    { type: 'assistant.message', data: { content: 'Verified quoted TSV handling.' } },
  ]);

  const initial = JSON.parse(runWatcher(`
import csv
out_dir = pathlib.Path(${JSON.stringify(outDir)})
session_dir = pathlib.Path(${JSON.stringify(sessionDir)})
with (out_dir / "double-audit.tsv").open("w", encoding="utf-8", newline="") as handle:
    writer = csv.writer(handle, delimiter="\\t", quoting=csv.QUOTE_ALL, lineterminator="\\n")
    writer.writerow(["ts", "event_range", "trigger", "verdict", "claim", "evidence_pointer", "observed_fact"])
    writer.writerow(["2026-11-02T00:00:00Z", "[0, 1]", "T1_HUMAN_GATE", "NOTE", "Metadata row", "meta", "Note does not ack"])
    writer.writerow(["2026-11-02T00:00:00Z", "[20, 21]", "T2_MIDRUN_CLAIM", "REFUTED", "Multiline\\nrefuted claim", "src.py:10", "Mismatch\\tdetail"])
ranges = dw.read_audit_ranges(out_dir)
wakes = dw.poll_once(session_dir, out_dir)
bundle = json.loads((out_dir / "double-wake-bundle.json").read_text(encoding="utf-8"))
print(json.dumps({"ranges": ranges, "wakes": [w["event_range"] for w in wakes], "open": bundle[0]["open_refutations"]}))
`));
  assert.deepEqual(initial, {
    ranges: [[20, 21]],
    wakes: [[0, 1]],
    open: [{
      line: 'L3',
      event_range: [20, 21],
      claim: 'Multiline\nrefuted claim',
      evidence_pointer: 'src.py:10',
      observed_fact: 'Mismatch\tdetail',
    }],
  });

  const resolved = JSON.parse(runWatcher(`
import csv
out_dir = pathlib.Path(${JSON.stringify(outDir)})
session_dir = pathlib.Path(${JSON.stringify(sessionDir)})
with (out_dir / "double-audit.tsv").open("a", encoding="utf-8", newline="") as handle:
    handle.write('2026-11-02T00:01:00Z\\t[0, 1]\\tT1_HUMAN_GATE\\tVERIFIED\\t"Unclosed raw quote\\tproof.py\\tMatches now\\n')
    writer = csv.writer(handle, delimiter="\\t", quoting=csv.QUOTE_ALL, lineterminator="\\n")
    writer.writerow(["2026-11-02T00:02:00Z", "[0, 1]", "T1_HUMAN_GATE", "RESOLVED", "L3 Fixed\\tclaim", "Resolves: L3; commit-1", "Verified"])
wakes = dw.poll_once(session_dir, out_dir)
rows = dw.read_ledger(out_dir)
print(json.dumps({
    "wakes": wakes,
    "rows": [{"line": r.line, "verdict": r.verdict, "claim": r.claim, "resolves": list(r.resolves)} for r in rows],
}))
`));
  assert.deepEqual(resolved, {
    wakes: [],
    rows: [
      { line: 2, verdict: 'NOTE', claim: 'Metadata row', resolves: [] },
      { line: 3, verdict: 'REFUTED', claim: 'Multiline\nrefuted claim', resolves: [] },
      { line: 5, verdict: 'VERIFIED', claim: '"Unclosed raw quote', resolves: [] },
      { line: 6, verdict: 'RESOLVED', claim: 'L3 Fixed\tclaim', resolves: [3] },
    ],
  });
  const mdBytes = readFileSync(join(outDir, 'double-audit.md'));
  assert.equal(mdBytes.includes(0x0d), false);
  const mdText = mdBytes.toString('utf8');
  assert.match(mdText, /\| Refutations \| 0 open, 1 resolved \|/);
  assert.match(mdText, /\| L3 \| L6 \| Multiline refuted claim \| Resolves: L3; commit-1 \|/);
});

test('ask_user gates ignore narrower RESOLVED spans, standalone sync preserves worker context, and later turns clear unanswered gates', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'double-gate-edge-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const sessionDir = join(home, 'session-state', 'worker-gate-edge');
  const outDir = join(home, 'out');
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  const askEvents = [
    { type: 'session.start', data: { sessionId: 'worker-gate-edge' } },
    { type: 'assistant.message', data: { toolRequests: [{
      name: 'ask_user', toolCallId: 'gate-1', arguments: { question: 'Proceed with migration?' },
    }] } },
    { type: 'tool.execution_start', data: { toolCallId: 'gate-1', toolName: 'ask_user' } },
  ];
  writeEvents(sessionDir, askEvents);
  const ledger = join(outDir, 'double-audit.tsv');
  writeFileSync(ledger, `${auditHeader}2026-11-02T00:00:00Z\t[0, 2]\n`);
  const unacked = JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`, { COPILOT_HOME: home }));
  assert.deepEqual(unacked.map((w) => w.event_range), [[0, 2]]);

  writeFileSync(ledger, auditHeader
    + auditRow('[0, 0]', 'REFUTED', 'Old issue')
    + auditRow('[1, 1]', 'RESOLVED', 'L2 Closed old issue', '', 'Fixed in migration')
    + auditRow('[0, 2]', 'VERIFIED', 'Schema backup exists', 'backup.sql', 'Backup verified.'));
  assert.deepEqual(JSON.parse(runWatcher(`
print(json.dumps(dw.poll_once(pathlib.Path(${JSON.stringify(sessionDir)}), pathlib.Path(${JSON.stringify(outDir)}))))
`, { COPILOT_HOME: home })), []);

  rmSync(join(outDir, 'double-audit.md'));
  runWatcher(`dw.read_audit_ranges(pathlib.Path(${JSON.stringify(outDir)}), sync_markdown=True)`, { COPILOT_HOME: home });
  const synced = readFileSync(join(outDir, 'double-audit.md'), 'utf8');
  assert.match(synced, /\| Worker session \| `worker-gate-edge` \|/);
  assert.match(synced, /## Pending question[\s\S]*\| L4 \| VERIFIED \| Schema backup exists \| Backup verified\. \|/);
  assert.match(synced, /\| L2 \| L3 \| Old issue \| Fixed in migration \|/);

  writeEvents(sessionDir, [
    ...askEvents,
    { type: 'assistant.message', data: { content: 'Resumed after cancellation.' } },
  ]);
  writeFileSync(ledger, auditHeader
    + auditRow('[0, 3]', 'REFUTED', 'Only refutation')
    + auditRow('[0, 3]', 'RESOLVED', 'L2 Closed refutation', 'proof'));
  rmSync(join(outDir, 'double-audit.md'));
  runWatcher(`dw.sync_audit_markdown(pathlib.Path(${JSON.stringify(outDir)}))`, { COPILOT_HOME: home });
  const cleared = readFileSync(join(outDir, 'double-audit.md'), 'utf8');
  assert.doesNotMatch(cleared, /## Pending question/);
  assert.match(cleared, /## Recent claims \(last 0\)\n\nNone\./);
});

test('late failed RPC wake does not overwrite an active watching lifecycle', (t) => {
  const harness = extensionHarness(t);
  const result = harness.run(`
const originalExecute = session.rpc.tools.execute;
session.rpc.tools.execute = async (request) => {
  writeState({
    worker_session_id: 'worker-ext',
    double_session_id: 'double-child-99',
    phase: 'watching',
    queued: 0,
    monitors: 1,
    monitor_pid: ${process.pid},
    worker_active: true,
    wake_count: 2,
    wake_accepted: false,
    last_event_size: 0,
    updated_at: Date.now(),
  });
  return { resultType: 'failure', error: { message: 'Late transport timeout' } };
};
await registeredHooks.onUserPromptSubmitted({}, inv);
session.rpc.tools.execute = originalExecute;
console.log(JSON.stringify(readState()));
`);
  assert.equal(result.phase, 'watching');
  assert.equal(result.monitors, 1);
  assert.equal(result.monitor_pid, process.pid);
  assert.equal(result.wake_count, 2);
});
