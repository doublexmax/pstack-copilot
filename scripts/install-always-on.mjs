#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceFile = join(root, 'always-on', 'copilot-instructions.md');
const agentsSourceDir = join(root, 'agents');
const home = process.env.USERPROFILE || process.env.HOME || homedir();
const copilotDir = resolve(process.env.COPILOT_HOME || join(home, '.copilot'));
const instructionsFile = join(copilotDir, 'copilot-instructions.md');
const agentsDir = join(copilotDir, 'agents');
const configFile = join(copilotDir, 'config.json');
const binDir = join(copilotDir, 'bin');
const hookFile = join(copilotDir, 'hooks', 'pstack-context.json');
const hookScript = join(root, 'scripts', 'context-hook.mjs');
const hookEntry = join(copilotDir, 'hooks', 'context-hook.mjs');
const extensionSource = join(root, 'extensions', 'double', 'extension.mjs');
const extensionFile = join(copilotDir, 'extensions', 'double', 'extension.mjs');
const extensionMarker = 'export const ENTRY_VERSION = "pstack-double-extension-v1";';
const extensionRootLine = 'const pstackRoot = join(homedir(), ".copilot", "pstack");';
function hasAgentFrontmatterName(text, expectedName) {
  return new RegExp(`^---\\r?\\n(?:[\\s\\S]*?\\n)?name:\\s*${expectedName}\\r?\\n[\\s\\S]*?\\n---`).test(text);
}

const ownedAgentSignatures = {
  'comment-sicko.agent.md': (text) => hasAgentFrontmatterName(text, 'comment-sicko')
    && text.includes('Yes... Ha ha ha... Yes!'),
  'double.agent.md': (text) => hasAgentFrontmatterName(text, 'double')
    && text.includes('Invoke the `double` skill'),
  'junior.agent.md': (text) => hasAgentFrontmatterName(text, 'junior')
    && text.includes('Invoke the `junior` skill'),
  'poteto-worker.agent.md': (text) => hasAgentFrontmatterName(text, 'poteto-worker')
    && text.includes('`poteto-mode`'),
  'poteto.agent.md': (text) => hasAgentFrontmatterName(text, 'poteto')
    && text.includes('`poteto-mode`'),
  'steward.agent.md': (text) => hasAgentFrontmatterName(text, 'steward')
    && text.includes('Invoke the `steward` skill'),
};

const instructionsBegin = '<!-- pstack:begin poteto-mode -->';
const instructionsEnd = '<!-- pstack:end poteto-mode -->';
const shellBegin = '# BEGIN pstack path trust';
const shellEnd = '# END pstack path trust';

const USAGE = `usage: node install-always-on.mjs [--dry-run] [--uninstall] [--skip-shell] [--skip-trust] [--hooks <install|skip|remove>]

Installs poteto-mode instructions, managed pstack agents, native pstack context hooks,
and the double runtime extension, adds ~/.copilot to config.json trustedFolders, and
installs a pstack wrapper that runs copilot with --add-dir ~/.copilot so playbooks and
pstack-models.md are readable.
--skip-trust leaves config.json untouched, including JSONC files.
--hooks install is the default; skip leaves existing hooks unchanged, including the double extension.
--hooks remove changes only owned hook files and the double extension, not instructions, agents, trust, or wrappers.
--uninstall removes all managed integration and cannot be combined with --hooks.
--hooks remove accepts --dry-run but cannot be combined with --skip-shell or --skip-trust.`;

function parseManagedBlock(text, begin, end) {
  const beginAt = text.indexOf(begin);
  const endAt = text.indexOf(end);

  if (beginAt === -1 && endAt === -1) return null;
  if (
    beginAt === -1 ||
    endAt === -1 ||
    endAt < beginAt ||
    text.indexOf(begin, beginAt + begin.length) !== -1 ||
    text.indexOf(end, endAt + end.length) !== -1
  ) {
    throw new Error(`invalid managed block (${begin} … ${end})`);
  }

  return {
    before: text.slice(0, beginAt),
    managed: text.slice(beginAt + begin.length, endAt),
    after: text.slice(endAt + end.length),
  };
}

function installMarkedBlock(text, begin, end, body) {
  const block = `${begin}\n${body.trimEnd()}\n${end}`;
  const regions = parseManagedBlock(text, begin, end);
  if (regions) return `${regions.before}${block}${regions.after}`;
  const foreign = text.trimEnd();
  return foreign ? `${foreign}\n\n${block}\n` : `${block}\n`;
}

function uninstallMarkedBlock(text, begin, end) {
  const regions = parseManagedBlock(text, begin, end);
  if (!regions) return text;
  const parts = [regions.before, regions.after].map((part) => part.trim()).filter(Boolean);
  return parts.length ? `${parts.join('\n\n')}\n` : '';
}

function requireFile(file) {
  if (!existsSync(file)) throw new Error(`missing required file: ${file}`);
}

function normalizePath(p) {
  return resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function pathsEqual(a, b) {
  return normalizePath(a) === normalizePath(b);
}

function readJson(file) {
  if (!existsSync(file)) return {};
  const raw = readFileSync(file, 'utf8').trim();
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('expected an object');
    }
    if (value.trustedFolders !== undefined
      && (!Array.isArray(value.trustedFolders) || value.trustedFolders.some((folder) => typeof folder !== 'string'))) {
      throw new Error('trustedFolders must be an array of paths');
    }
    return value;
  } catch {
    throw new Error(`invalid JSON configuration in ${file}; use --skip-trust to leave it untouched`);
  }
}

async function planNativeHooks(removing) {
  const phases = ['sessionStart', 'userPromptSubmitted', 'preToolUse', 'postToolUse'];
  const current = existsSync(hookFile) ? readFileSync(hookFile, 'utf8') : null;
  if (current !== null) {
    let previous;
    try {
      previous = JSON.parse(current);
    } catch {
      throw new Error(`refusing to replace invalid hook file ${hookFile}`);
    }
    const hooks = previous?.hooks;
    const owned = previous && typeof previous === 'object' && !Array.isArray(previous)
      && previous.version === 1 && hooks && typeof hooks === 'object' && !Array.isArray(hooks)
      && Object.keys(previous).sort().join(',') === 'hooks,version'
      && Object.keys(hooks).sort().join(',') === [...phases].sort().join(',')
      && phases.every((phase) => {
        const entries = hooks[phase];
        return Array.isArray(entries) && entries.length === 1 && entries[0] && typeof entries[0] === 'object'
          && entries[0].env?.PSTACK_CONTEXT_MANAGED === '1'
          && Object.keys(entries[0].env).length === 1
          && entries[0].type === 'command'
          && typeof entries[0].exec === 'string'
          && Array.isArray(entries[0].args) && [2, 3].includes(entries[0].args.length)
          && typeof entries[0].args[0] === 'string'
          && basename(entries[0].args[0]) === 'context-hook.mjs' && entries[0].args[1] === phase
          && Object.keys(entries[0]).every((key) => ['type', 'exec', 'args', 'env', 'matcher', 'timeoutSec'].includes(key));
      });
    if (!owned) throw new Error(`refusing to replace a foreign hook file ${hookFile}`);
  }
  const entryCurrent = existsSync(hookEntry) ? readFileSync(hookEntry, 'utf8') : null;
  if (entryCurrent !== null && !entryCurrent.includes("export const ENTRY_VERSION = 'pstack-context-entry-v1';")) {
    throw new Error(`refusing to replace a foreign hook entry ${hookEntry}`);
  }
  if (removing) return { current, next: null, entryCurrent, entryNext: null };
  requireFile(hookScript);
  const { loadContextPolicy } = await import('./context-routing.mjs');
  loadContextPolicy({ root, home: copilotDir });
  const hooks = Object.fromEntries(phases.map((phase) => [phase, [{
    type: 'command',
    exec: process.execPath,
    args: [hookEntry, phase, root],
    env: { PSTACK_CONTEXT_MANAGED: '1' },
    ...(['preToolUse', 'postToolUse'].includes(phase)
      ? { matcher: 'task|create_session|open_pr_session|open_issue_session' } : {}),
    timeoutSec: 30,
  }]]));
  return { current, next: `${JSON.stringify({ version: 1, hooks }, null, 2)}\n`,
    entryCurrent, entryNext: readFileSync(hookScript, 'utf8') };
}

function installNativeHooks(plan, dryRun) {
  if (plan.current === plan.next && plan.entryCurrent === plan.entryNext) {
    console.log(`no changes needed at ${hookFile}`);
    return;
  }
  if (dryRun) {
    console.log(`would ${plan.next === null ? 'remove' : 'install'} native context hooks at ${hookFile}`);
    return;
  }
  if (plan.next === null) {
    if (plan.current !== null) unlinkSync(hookFile);
    if (plan.entryCurrent !== null) unlinkSync(hookEntry);
  } else {
    mkdirSync(dirname(hookFile), { recursive: true });
    if (plan.entryCurrent !== plan.entryNext) writeFileSync(hookEntry, plan.entryNext);
    writeFileSync(hookFile, plan.next);
  }
  console.log(`${plan.next === null ? 'removed' : 'installed'} native context hooks at ${hookFile}`);
}

function planDoubleExtension(removing) {
  const current = existsSync(extensionFile) ? readFileSync(extensionFile, 'utf8') : null;
  if (current !== null && !current.includes(extensionMarker)) {
    throw new Error(`refusing to replace a foreign extension ${extensionFile}`);
  }
  if (removing) return { current, next: null };
  requireFile(extensionSource);
  const source = readFileSync(extensionSource, 'utf8');
  if (!source.includes(extensionMarker) || !source.includes(extensionRootLine)) {
    throw new Error(`${extensionSource}: missing ownership marker or pstack root binding`);
  }
  return { current, next: source.replace(extensionRootLine, `const pstackRoot = ${JSON.stringify(root)};`) };
}

function installDoubleExtension(plan, dryRun) {
  if (plan.current === plan.next) {
    console.log(`no changes needed at ${extensionFile}`);
    return;
  }
  if (dryRun) {
    console.log(`would ${plan.next === null ? 'remove' : 'install'} double extension at ${extensionFile}`);
    return;
  }
  const dir = dirname(extensionFile);
  if (plan.next === null) {
    unlinkSync(extensionFile);
    if (readdirSync(dir).length === 0) rmdirSync(dir);
  } else {
    mkdirSync(dir, { recursive: true });
    writeFileSync(extensionFile, plan.next);
  }
  console.log(`${plan.next === null ? 'removed' : 'installed'} double extension at ${extensionFile}`);
}

function planAgents(removing) {
  const expectedNames = Object.keys(ownedAgentSignatures).sort();
  if (!removing) {
    if (!existsSync(agentsSourceDir)) throw new Error(`missing required directory: ${agentsSourceDir}`);
    const sourceNames = readdirSync(agentsSourceDir).filter((name) => name.endsWith('.agent.md')).sort();
    if (sourceNames.join(',') !== expectedNames.join(',')) {
      throw new Error(`${agentsSourceDir}: expected managed agents ${expectedNames.join(', ')}, found ${sourceNames.join(', ')}`);
    }
  }
  return expectedNames.map((name) => {
    const file = join(agentsDir, name);
    const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
    if (current !== null && !ownedAgentSignatures[name](current)) {
      throw new Error(`refusing to ${removing ? 'remove' : 'replace'} a foreign agent ${file}`);
    }
    if (removing) return { name, file, current, next: null };
    const sourcePath = join(agentsSourceDir, name);
    const next = readFileSync(sourcePath, 'utf8');
    if (!ownedAgentSignatures[name](next)) {
      throw new Error(`${sourcePath}: missing ownership signature for ${name}`);
    }
    return { name, file, current, next };
  });
}

function installAgents(plan, dryRun) {
  const changed = plan.filter((entry) => entry.current !== entry.next);
  if (changed.length === 0) {
    console.log(`no changes needed at ${agentsDir}`);
    return;
  }
  const removing = changed[0].next === null;
  if (dryRun) {
    console.log(`would ${removing ? 'remove' : 'install'} managed agents at ${agentsDir}`);
    return;
  }
  if (removing) {
    for (const entry of changed) unlinkSync(entry.file);
    if (existsSync(agentsDir) && readdirSync(agentsDir).length === 0) rmdirSync(agentsDir);
  } else {
    mkdirSync(agentsDir, { recursive: true });
    for (const entry of changed) writeFileSync(entry.file, entry.next);
  }
  console.log(`${removing ? 'removed' : 'installed'} managed agents at ${agentsDir}`);
}

function installInstructions(removing, dryRun) {
  const current = existsSync(instructionsFile) ? readFileSync(instructionsFile, 'utf8') : '';
  let next;
  if (removing) {
    next = uninstallMarkedBlock(current, instructionsBegin, instructionsEnd);
  } else {
    requireFile(sourceFile);
    const source = readFileSync(sourceFile, 'utf8').replaceAll('\r\n', '\n').trimEnd();
    next = installMarkedBlock(current, instructionsBegin, instructionsEnd, source);
  }
  if (next === current) {
    console.log(`no changes needed at ${instructionsFile}`);
    return;
  }
  if (dryRun) {
    console.log(`would ${removing ? 'uninstall' : 'install'} always-on at ${instructionsFile}`);
    return;
  }
  mkdirSync(dirname(instructionsFile), { recursive: true });
  writeFileSync(instructionsFile, next);
  console.log(`${removing ? 'uninstalled' : 'installed'} always-on at ${instructionsFile}`);
}

function installTrustedFolder(removing, dryRun) {
  const currentObj = readJson(configFile);
  const currentText = existsSync(configFile) ? readFileSync(configFile, 'utf8') : '';
  const folders = Array.isArray(currentObj.trustedFolders) ? [...currentObj.trustedFolders] : [];
  const target = resolve(copilotDir);
  const has = folders.some((f) => typeof f === 'string' && pathsEqual(f, target));

  let nextFolders = folders;
  if (removing) {
    nextFolders = folders.filter((f) => !(typeof f === 'string' && pathsEqual(f, target)));
  } else if (!has) {
    nextFolders = [...folders, target];
  }

  const nextObj = { ...currentObj };
  if (nextFolders.length > 0) nextObj.trustedFolders = nextFolders;
  else delete nextObj.trustedFolders;

  const nextText = `${JSON.stringify(nextObj, null, 2)}\n`;
  if (!removing && has) {
    console.log(`no changes needed for trustedFolders (${target})`);
    return;
  }
  if (removing && !has && !existsSync(configFile)) {
    console.log('no changes needed for trustedFolders');
    return;
  }
  if (nextText === currentText) {
    console.log('no changes needed for trustedFolders');
    return;
  }
  if (dryRun) {
    console.log(`would update trustedFolders in ${configFile}`);
    return;
  }
  mkdirSync(dirname(configFile), { recursive: true });
  writeFileSync(configFile, nextText);
  console.log(`${removing ? 'removed' : 'added'} trustedFolders entry ${target}`);
}

function powershellProfilePath() {
  if (process.env.PSTACK_PROFILE_PATH) return resolve(process.env.PSTACK_PROFILE_PATH);
  if (platform() !== 'win32') return null;
  for (const shell of ['pwsh.exe', 'powershell.exe']) {
    let output;
    try {
      output = execFileSync(shell, [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $PROFILE.CurrentUserCurrentHost",
      ], {
        encoding: 'utf8',
        timeout: 10_000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      if (shell === 'pwsh.exe' && error.code === 'ENOENT') continue;
      throw new Error(`cannot discover PowerShell profile with ${shell}: ${error.message}`);
    }
    const file = output.trim();
    if (!isAbsolute(file) || /[\u0000-\u001f<>:"|?*]/.test(file.replace(/^[a-z]:/i, ''))) {
      throw new Error(`invalid PowerShell profile path returned by ${shell}`);
    }
    return resolve(file);
  }
}

function unixRcPath() {
  if (process.env.PSTACK_SHELL_RC) return process.env.PSTACK_SHELL_RC;
  const zsh = join(home, '.zshrc');
  const bash = join(home, '.bashrc');
  if (existsSync(zsh)) return zsh;
  if (existsSync(bash)) return bash;
  return join(home, '.bashrc');
}

function powershellWrapperBody() {
  const dir = resolve(copilotDir).replace(/'/g, "''");
  return [
    '# pstack: copilot with --add-dir for playbooks and pstack-models.md',
    'function pstack {',
    `  copilot --add-dir '${dir}' @args`,
    '}',
  ].join('\n');
}

function unixWrapperBody() {
  const dir = resolve(copilotDir).replace(/'/g, "'\\''");
  return [
    '# pstack: copilot with --add-dir for playbooks and pstack-models.md',
    `pstack() { copilot --add-dir '${dir}' "$@"; }`,
  ].join('\n');
}

function installProfileBlock(file, body, removing, dryRun) {
  if (!file) return;
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const next = removing
    ? uninstallMarkedBlock(current, shellBegin, shellEnd)
    : installMarkedBlock(current, shellBegin, shellEnd, body);
  if (next === current) {
    console.log(`no changes needed at ${file}`);
    return;
  }
  if (dryRun) {
    console.log(`would update ${file}`);
    return;
  }
  if (next === '') {
    if (existsSync(file)) {
      unlinkSync(file);
      console.log(`removed ${file}`);
    }
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, next);
  console.log(`updated ${file}`);
}

function shellQuoteBash(value) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function installBinShims(removing, dryRun) {
  const sh = join(binDir, 'pstack');
  const cmd = join(binDir, 'pstack.cmd');
  const ps1 = join(binDir, 'pstack.ps1');
  const dir = resolve(copilotDir);

  if (removing) {
    for (const file of [sh, cmd, ps1]) {
      if (!existsSync(file)) continue;
      if (dryRun) {
        console.log(`would remove ${file}`);
        continue;
      }
      unlinkSync(file);
      console.log(`removed ${file}`);
    }
    return;
  }

  const shBody = `#!/usr/bin/env bash\nexec copilot --add-dir ${shellQuoteBash(dir)} "$@"\n`;
  const ps1Body = `#!/usr/bin/env pwsh\ncopilot --add-dir '${dir.replace(/'/g, "''")}' @args\nexit $LASTEXITCODE\n`;
  const cmdBody = `@echo off\r\ncopilot --add-dir "${dir}" %*\r\n`;

  writeShim(sh, shBody, dryRun, true);
  writeShim(ps1, ps1Body, dryRun, false);
  writeShim(cmd, cmdBody, dryRun, false);
}

function writeShim(file, body, dryRun, executable) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (current === body) {
    console.log(`no changes needed at ${file}`);
    return;
  }
  if (dryRun) {
    console.log(`would write ${file}`);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  if (executable) {
    try {
      chmodSync(file, 0o755);
    } catch {
      // Windows may ignore mode bits.
    }
  }
  console.log(`updated ${file}`);
}

function installShell(removing, dryRun, skipShell, psProfile) {
  if (skipShell) {
    console.log('skipping shell wrapper (--skip-shell)');
    return;
  }

  installBinShims(removing, dryRun);

  if (psProfile) {
    installProfileBlock(psProfile, powershellWrapperBody(), removing, dryRun);
  }

  if (platform() !== 'win32' || process.env.PSTACK_SHELL_RC) {
    installProfileBlock(unixRcPath(), unixWrapperBody(), removing, dryRun);
  }

  if (!removing && !dryRun) {
    console.log(`CLI tip: run \`pstack\` or \`copilot --add-dir "${resolve(copilotDir)}"\``);
    console.log(`Shim directory: ${binDir}`);
  }
}

try {
  const args = process.argv.slice(2);
  const allowed = new Set(['--dry-run', '--uninstall', '--skip-shell', '--skip-trust', '--help', '-h']);
  const flags = new Set();
  let hooks;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--hooks') {
      if (hooks !== undefined) throw new Error(`duplicate option: --hooks\n${USAGE}`);
      hooks = args[++i];
      if (!['install', 'skip', 'remove'].includes(hooks)) {
        throw new Error(`--hooks requires install, skip, or remove\n${USAGE}`);
      }
      continue;
    }
    if (!allowed.has(arg)) throw new Error(`unknown option: ${arg}\n${USAGE}`);
    const flag = arg === '-h' ? '--help' : arg;
    if (flags.has(flag)) throw new Error(`duplicate option: ${flag}\n${USAGE}`);
    flags.add(flag);
  }
  if (flags.has('--uninstall') && hooks !== undefined) {
    throw new Error(`--uninstall cannot be combined with --hooks\n${USAGE}`);
  }
  if (hooks === 'remove' && (flags.has('--skip-shell') || flags.has('--skip-trust'))) {
    throw new Error(`--hooks remove changes only hooks; --skip-shell and --skip-trust do not apply\n${USAGE}`);
  }
  if (flags.has('--help')) {
    console.log(USAGE);
    process.exit(0);
  }

  const dryRun = flags.has('--dry-run');
  const removing = flags.has('--uninstall');
  const skipShell = flags.has('--skip-shell');
  const skipTrust = flags.has('--skip-trust');

  if (hooks === 'remove') {
    const nativeHooks = await planNativeHooks(true);
    const extension = planDoubleExtension(true);
    installNativeHooks(nativeHooks, dryRun);
    installDoubleExtension(extension, dryRun);
  } else {
    if (!skipTrust) readJson(configFile);
    const psProfile = skipShell ? null : powershellProfilePath();
    const agents = planAgents(removing);
    const nativeHooks = hooks === 'skip' ? null : await planNativeHooks(removing);
    const extension = hooks === 'skip' ? null : planDoubleExtension(removing);
    installInstructions(removing, dryRun);
    installAgents(agents, dryRun);
    if (nativeHooks) {
      installNativeHooks(nativeHooks, dryRun);
      installDoubleExtension(extension, dryRun);
    } else console.log('skipping native context hooks and double extension (--hooks skip)');
    if (skipTrust) console.log('skipping trustedFolders (--skip-trust)');
    else installTrustedFolder(removing, dryRun);
    installShell(removing, dryRun, skipShell, psProfile);
  }
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
}
