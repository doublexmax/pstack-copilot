#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const DESCRIPTION_LIMIT = 1024;

const UNSUPPORTED_FRONTMATTER = [
  'disable-model-invocation',
  'mode',
  'icon',
  'color',
  'reminder',
  'alwaysApply',
  'globs',
  'paths',
  'is_background',
];

const FOREIGN_TOKENS = [
  { pattern: /\bAskQuestion\b/, use: 'the ask_user tool' },
  { pattern: /\bsubagent_type\b/, use: 'agent_type' },
  { pattern: /\brun_in_background\b/, use: 'mode: "background"' },
  { pattern: /(?<![\w/.])\/loop\b/, use: 'autopilot mode' },
  { pattern: /\bloop skill\b/i, use: 'autopilot mode' },
  { pattern: /\/add-plugin\b/, use: 'copilot skill add' },
  { pattern: /\.mdc\b/, use: '.md' },
  { pattern: /install the plugin/i, use: 'register the skills directory' },
  { pattern: /`Task`/, use: '`task`' },
  { pattern: /\bTask tool\b/, use: 'task tool' },
  { pattern: /\bTask subagent\b/, use: 'task subagent' },
  { pattern: /\bfull Task schema\b/i, use: 'task tool fields' },
  { pattern: /\bincluding `environment`\b/, use: 'no environment on task; omit' },
  { pattern: /\bno gt\b/i, use: 'no Graphite; ADO chains only' },
  { pattern: /`Poteto-Mode`/, use: '`poteto-mode`' },
  { pattern: /\bvia the control skill\b/i, use: 'project verify-* skill' },
  { pattern: /\bthe control skill\b/i, use: 'project verify-* skill' },
  { pattern: /\bcontrol-skill path\b/i, use: 'verify-* path' },
  { pattern: /\bcontrol-(ui|cli)\b/, use: 'the project verify-* skill' },
  { pattern: /\bpstack-models\.mdc\b/, use: '~/.copilot/pstack-models.md' },
  { pattern: /~\/\.cursor\b/, use: '~/.copilot' },
  { pattern: /\bgeneralPurpose\b/, use: 'agent_type: "general-purpose"' },
  { pattern: /\breadonly:\s*`?(true|false)`?/, use: 'agent_type: "explore" or a prompt-level write ban' },
  { pattern: /\bagent-transcripts\b/, use: 'the session_store_sql tool' },
  { pattern: /\bSendToUser\b/, use: 'the ask_user tool' },
  { pattern: /\bis_background\b/, use: 'mode: "background"' },
  { pattern: /\benvironment:\s*"?(cloud|local)"?/, use: 'create_session with execution_location' },
];

const TOKEN_ROOTS = ['skills', 'agents', 'docs'];

const UPSTREAM_MAPPING_DOCS = new Set(['docs/upstream-sync.md']);
const LOCAL_GUIDE_DOCS = new Set(['docs/guide/11-steward.md', 'docs/guide/12-junior.md']);

const violations = [];

function fail(file, rule, detail) {
  violations.push({ file: relative(root, file).split('\\').join('/'), rule, detail });
}

function read(file) {
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return null;
  const end = text.indexOf('\n---', 3);
  if (end === -1) return null;
  const block = text.slice(text.indexOf('\n') + 1, end);
  const lines = block.split('\n');
  const fields = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^([A-Za-z][A-Za-z0-9_-]*):\s?(.*)$/.exec(lines[i]);
    if (!match) continue;
    let value = match[2].trim();

    const blockScalar = /^([>|])[-+]?$/.exec(value);
    if (blockScalar) {
      const folded = [];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || /^\s+\S/.test(lines[i + 1]))) {
        i += 1;
        folded.push(lines[i].trim());
      }
      fields.set(match[1], folded.join(blockScalar[1] === '>' ? ' ' : '\n').trim());
      continue;
    }

    const quoted =
      (value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'));
    if (quoted && value.length > 1) value = value.slice(1, -1);
    fields.set(match[1], value);
  }
  return fields;
}

function checkManifest(file, expectedName) {
  const fields = parseFrontmatter(read(file));
  if (!fields) {
    fail(file, 'frontmatter', 'no YAML frontmatter block');
    return;
  }

  const name = fields.get('name');
  if (!name) fail(file, 'frontmatter', 'missing required key `name`');
  else if (name !== expectedName) {
    fail(file, 'name-matches-path', `name is \`${name}\`, must be \`${expectedName}\``);
  }

  const description = fields.get('description');
  if (!description) fail(file, 'frontmatter', 'missing required key `description`');
  else if (description.length > DESCRIPTION_LIMIT) {
    fail(file, 'description-length', `${description.length} chars, limit is ${DESCRIPTION_LIMIT}`);
  }

  for (const key of UNSUPPORTED_FRONTMATTER) {
    if (fields.has(key)) {
      fail(file, 'unsupported-frontmatter', `Copilot ignores \`${key}\`, strip it`);
    }
  }
}

function checkForeignTokens(file) {
  read(file)
    .split('\n')
    .forEach((line, index) => {
      for (const { pattern, use } of FOREIGN_TOKENS) {
        if (pattern.test(line)) {
          fail(file, 'foreign-token', `line ${index + 1} matches /${pattern.source}/, use ${use}`);
        }
      }
    });
}

function checkLinks(file) {
  const text = read(file);
  const linkPattern = /\]\(([^)\s]+)\)/g;
  let match;
  while ((match = linkPattern.exec(text)) !== null) {
    const target = match[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const path = target.split('#')[0];
    if (!path) continue;
    if (!path.includes('/') && !path.includes('.')) continue;
    if (!existsSync(resolve(dirname(file), decodeURIComponent(path)))) {
      fail(file, 'broken-link', `${target} does not resolve`);
    }
  }
}

const skillsDir = join(root, 'skills');
const skillDirs = readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
for (const entry of skillDirs) {
  const manifest = join(skillsDir, entry.name, 'SKILL.md');
  if (!existsSync(manifest)) {
    fail(join(skillsDir, entry.name), 'frontmatter', 'directory has no SKILL.md');
    continue;
  }
  checkManifest(manifest, entry.name);
}

for (const file of walk(join(root, 'agents'))) {
  if (!file.endsWith('.agent.md')) continue;
  checkManifest(file, basename(file).replace(/\.agent\.md$/, ''));
}

const allowedDocs = new Set([...UPSTREAM_MAPPING_DOCS, ...LOCAL_GUIDE_DOCS]);
const syncManifest = join(root, 'scripts', 'upstream-sync.manifest.tsv');
if (existsSync(syncManifest)) {
  for (const line of read(syncManifest).split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [, status, , local = ''] = line.split('\t');
    if (status !== 'excluded' && local.startsWith('docs/')) allowedDocs.add(local);
  }
}
for (const file of walk(join(root, 'docs'))) {
  const path = relative(root, file).split('\\').join('/');
  if (!allowedDocs.has(path)) {
    fail(file, 'untracked-doc', 'docs/ only allows manifest-claimed files and explicitly listed local docs');
  }
}

const markdown = TOKEN_ROOTS.flatMap((dir) => walk(join(root, dir))).filter((f) => f.endsWith('.md'));
for (const file of markdown) {
  if (!UPSTREAM_MAPPING_DOCS.has(relative(root, file).split('\\').join('/'))) checkForeignTokens(file);
  checkLinks(file);
}
checkLinks(join(root, 'README.md'));
const contributing = join(root, 'CONTRIBUTING.md');
if (existsSync(contributing)) checkLinks(contributing);

if (existsSync(join(root, 'scripts', 'check-context-routing.mjs'))
  || existsSync(join(root, 'skills', 'context-routing', 'SKILL.md'))) {
  const checker = join(root, 'scripts', 'check-context-routing.mjs');
  if (!existsSync(checker)) fail(checker, 'context-routing', 'missing context contract checker');
  else {
    const result = spawnSync(process.execPath, [checker], { encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      fail(checker, 'context-routing', result.error?.message || `${result.stdout}${result.stderr}`.trim());
    }
  }
}

if (violations.length === 0) {
  console.log(`ok: ${skillDirs.length} skills, ${markdown.length} markdown files`);
  process.exit(0);
}

const byRule = new Map();
for (const v of violations) {
  if (!byRule.has(v.rule)) byRule.set(v.rule, []);
  byRule.get(v.rule).push(v);
}
for (const [rule, items] of [...byRule].sort()) {
  console.log(`\n${rule} (${items.length})`);
  for (const item of items) console.log(`  ${item.file}: ${item.detail}`);
}
console.log(`\n${violations.length} violations`);
process.exit(1);
