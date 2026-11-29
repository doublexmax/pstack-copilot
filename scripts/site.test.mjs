import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const site = new URL('../site/', import.meta.url);
const html = readFileSync(new URL('index.html', site), 'utf8');
const canonical = 'https://doublexmax.github.io/pstack-copilot/';

test('project page contains indexable content and canonical metadata', () => {
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>pstack for GitHub Copilot \| Multi-agent engineering workflows<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]{50,200}">/);
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  assert.equal((html.match(/rel="canonical"/g) ?? []).length, 1);
  assert.equal((html.match(/<h1>/g) ?? []).length, 1);
  assert.match(html, /<h1>pstack for GitHub Copilot<\/h1>/);
  assert.doesNotMatch(html, /noindex|<script\b/i);
  assert.match(html, /copilot skill add/);
  assert.match(html, /install-always-on\.mjs --dry-run/);
  assert.match(html, /\/setup-pstack/);
});

test('feature example scopes work before handing the conversation to Steward', () => {
  const examples = html.match(/<section aria-labelledby="examples">([\s\S]*?)<\/section>/)[1];
  const prompts = [...examples.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)]
    .map(([, prompt]) => prompt);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /scope/);
  assert.match(prompts[0], /Don't implement anything yet/);
  assert.match(prompts[1], /^\/steward use our discussion as the brief/);
  assert.match(prompts[1], /verify that a saved filter survives a reload/);
  assert.match(prompts[1], /Leave the changes for review/);
  const workflows = html.match(/<section aria-labelledby="workflows">([\s\S]*?)<\/section>/)[1];
  assert.match(workflows, /poteto-worker/);
  assert.match(workflows, /poteto-mode/);
  assert.match(workflows, /checks the combined result against your goal/);
});

test('page links resolve to local assets, sections, or existing repository paths', () => {
  const repository = 'https://github.com/doublexmax/pstack-copilot';
  for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
    if (href.startsWith('#')) {
      assert.ok(html.includes(`id="${href.slice(1)}"`), `Missing section: ${href}`);
    } else if (href.startsWith(`${repository}/blob/main/`)) {
      const [path, anchor] = href.slice(`${repository}/blob/main/`.length).split('#');
      const file = new URL(`../${path}`, site);
      assert.ok(existsSync(file), `Missing repository file: ${path}`);
      if (path === 'README.md' && anchor) {
        const headings = [...readFileSync(file, 'utf8').matchAll(/^#{1,6}\s+([\w -]+)\r?$/gm)];
        assert.ok(headings.some(([, heading]) => heading.toLowerCase().replaceAll(' ', '-') === anchor),
          `Missing README section: ${anchor}`);
      }
    } else if (!href.startsWith('https://')) {
      assert.ok(existsSync(new URL(href, site)), `Missing asset: ${href}`);
    }
  }
  assert.ok(html.includes(`href="${repository}"`));
  assert.match(html, /href="style\.css"/);
});

test('sitemap lists only the canonical public page', () => {
  const sitemap = readFileSync(new URL('sitemap.xml', site), 'utf8');
  assert.match(sitemap, /xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]), [canonical]);
});

test('README links to the public project overview', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /^# pstack for GitHub Copilot\r?\n/);
  assert.ok(readme.includes(`](${canonical})`));
});

test('README introduces Steward and Junior and links their guides before direct usage', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const steward = readme.search(/^## steward supervisor\r?$/m);
  const junior = readme.search(/^## junior coordinator\r?$/m);
  const usage = readme.search(/^## usage\r?$/m);
  assert.ok(steward >= 0, 'Missing Steward supervisor section');
  assert.ok(junior > steward && usage > junior, 'Junior must follow Steward and precede usage');
  assert.match(readme.slice(steward, junior), /\]\(\.\/docs\/guide\/11-steward\.md\)/);
  const coordination = readme.slice(junior, usage);
  assert.match(coordination, /\]\(\.\/docs\/guide\/12-junior\.md\)/);
  assert.ok([...coordination.matchAll(/^\/junior .+/gm)].length >= 2, 'Missing Junior prompts');
  assert.match(coordination, /GitHub Copilot App[\s\S]*`copilot --agent junior`/);
  assert.match(coordination, /^\/junior Monitor and resolve .+rollout/m);
  assert.match(coordination, /hands a bounded\s+repair directly to one `poteto-mode` session/);
  assert.match(coordination, /`interactive` mode[\s\S]*read-only `shared-context\.md`[\s\S]*combined critic/);
  assert.match(readme, /\[Steward guide\]\(\.\/docs\/guide\/11-steward\.md\)\r?\n\| \[Junior guide\]\(\.\/docs\/guide\/12-junior\.md\)/);
  const examples = readme.match(/<summary>all the examples<\/summary>([\s\S]*?)<\/details>/)?.[1];
  assert.match(examples ?? '', /^junior:\s+\/junior /m);
});

test('README inventory matches the skill, playbook, principle, and agent files', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const skills = readdirSync(new URL('../skills/', import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory());
  const playbooks = readdirSync(new URL('../skills/poteto-mode/playbooks/', import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'));
  const agents = readdirSync(new URL('../agents/', import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.agent.md'));
  const summary = readme.match(/(\d+) skills, (\d+) playbooks, (\d+) principles, and (\d+) agents\b/);
  assert.ok(summary, 'Missing package inventory summary');
  assert.deepEqual(summary.slice(1).map(Number), [
    skills.length, playbooks.length, skills.filter((entry) => entry.name.startsWith('principle-')).length, agents.length,
  ]);
  const installSection = readme.match(/(?:^|\n)## install\r?\n([\s\S]*?)(?:\r?\n## |$)/)?.[1] ?? '';
  for (const entry of agents) {
    const slug = entry.name.replace(/\.agent\.md$/, '');
    assert.ok(installSection.includes(`\`${slug}\``), `Install section must list agent ${slug}`);
  }
});

test('README all-skills table exposes the Steward and Junior skills', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const table = readme.match(/<summary>all skills<\/summary>([\s\S]*?)<\/details>/)?.[1];
  assert.ok(table, 'Missing all-skills table');
  const rows = table.split(/\r?\n/);
  for (const slug of ['steward', 'junior']) {
    assert.ok(rows.some((row) => row.startsWith(`| [\`/${slug}\`](./skills/${slug}/SKILL.md) |`)),
      `Missing /${slug} skill`);
  }
});

test('guide overview covers stepping above poteto-mode with Steward', () => {
  const guideUrl = new URL('../docs/guide/README.md', import.meta.url);
  const guide = readFileSync(guideUrl, 'utf8');
  assert.match(guide, /^## Step above `\/poteto-mode` with `\/steward`\r?$/m);
  assert.match(guide, /copilot --agent steward/);
  assert.match(guide, /poteto-worker/);
  assert.match(guide, /skip steward/);
  assert.match(guide, /\]\(\.\/11-steward\.md\)/);
  assert.match(guide, /\]\(\.\/12-junior\.md\)/);
  for (const [, target] of guide.matchAll(/\]\((\.[^)#]+)\)/g)) {
    assert.ok(existsSync(new URL(target, guideUrl)), `Missing guide link target: ${target}`);
  }
});

test('Steward guide explains coordination and gives commands to copy', () => {
  const guideUrl = new URL('../docs/guide/11-steward.md', import.meta.url);
  const guide = readFileSync(guideUrl, 'utf8');
  const lines = guide.split(/\r?\n/);
  for (const responsibility of ['Outcome', 'Context and capability', 'Production commitments', 'Confidence']) {
    assert.ok(lines.includes(`### ${responsibility}`), `Missing Steward responsibility: ${responsibility}`);
  }
  for (const topic of [
    '<session_dir>/files/overview.md', 'open_canvas', 'poteto-worker', 'mode: "sync"', 'mode: "background"',
    'create_session', 'send_session_message', 'get_changes_overview', 'PSTACK_CONTEXT_V1', 'notify_on_idle: "once"',
    'arena cross-judge pool', 'rework critic', 'Double',
  ]) {
    assert.ok(guide.includes(topic), `Missing Steward guide topic: ${topic}`);
  }
  assert.match(guide, /start Steward in `interactive` mode when coordinating\s+multiple sessions and waiting across turns/);
  assert.match(guide, /`shared-context\.md`[\s\S]*reads it before\s+framing slices[\s\S]*never edits that file/);
  const confidence = guide.split('### Confidence')[1].split('## Examples')[0];
  assert.match(confidence, /always checks scope fit[\s\S]*may skip its rework critic only when the parent authorizes it/);
  assert.match(confidence, /parent's combined critic will\s+review the work[\s\S]*at most one follow-up critic pass/);
  assert.match(guide, /^```mermaid\r?$/m);
  const examples = [...guide.matchAll(/^```(?:bash|text)\r?\n([\s\S]*?)^```\r?$/gm)]
    .flatMap(([, example]) => example.trimEnd().split(/\r?\n/));
  for (const command of [
    'copilot --agent steward', 'pstack --agent steward', '/steward', '/poteto-mode', 'skip steward', 'skip steward mode',
  ]) {
    assert.ok(examples.includes(command), `Missing Steward command example: ${command}`);
  }
  assert.ok(examples.some((line) => line.startsWith('/steward ')), 'Missing a Steward handoff prompt');
  assert.match(guide, /\]\(\.\/README\.md\)/);
  assert.match(guide, /\]\(\.\/12-junior\.md\)/);
  for (const [, target] of guide.matchAll(/\]\(([^)\s]+)\)/g)) {
    const url = new URL(target, guideUrl);
    if (url.protocol === 'file:') {
      assert.ok(existsSync(url), `Missing Steward guide link target: ${target}`);
    }
  }
});

test('Junior guide explains cross-session coordination and gives commands to copy', () => {
  const guideUrl = new URL('../docs/guide/12-junior.md', import.meta.url);
  const guide = readFileSync(guideUrl, 'utf8');
  const lines = guide.split(/\r?\n/);
  assert.equal(lines[0], '# Coordinate related workstreams with `/junior`');
  for (const section of ['Choose the right layer', 'How Junior works', 'Examples', 'Switch layers cleanly']) {
    assert.ok(lines.includes(`## ${section}`), `Missing Junior guide section: ${section}`);
  }
  for (const responsibility of ['Direction and fundamentals', 'Judgment and restraint', 'Workstream coordination', 'Grounded confidence']) {
    assert.ok(lines.includes(`### ${responsibility}`), `Missing Junior responsibility: ${responsibility}`);
  }
  const diagram = guide.match(/^```mermaid\r?\n([\s\S]*?)^```\r?$/m)?.[1] ?? '';
  assert.match(diagram, /\["Guiding context, scenarios, and pillars"\] --> \w+\["Junior /);
  assert.match(diagram, / --> \w+\["Findings and open decisions"\]/);
  assert.match(diagram, /\["Zero, one poteto-mode session, or Steward sessions"\]/);
  assert.match(guide, /`<session_dir>\/files\/shared-context\.md`[\s\S]*absolute path to this read-only contract/);
  const examples = [...guide.matchAll(/^```(?:bash|text)\r?\n([\s\S]*?)^```\r?$/gm)]
    .flatMap(([, example]) => example.trimEnd().split(/\r?\n/));
  for (const command of [
    'copilot --agent junior', 'pstack --agent junior', '/junior', '/steward', '/poteto-mode', 'skip junior', 'skip junior mode',
  ]) {
    assert.ok(examples.includes(command), `Missing Junior command example: ${command}`);
  }
  assert.ok(examples.filter((line) => line.startsWith('/junior ')).length >= 2, 'Missing Junior prompts');
  const targets = [...guide.matchAll(/\]\(([^)\s]+)\)/g)].map(([, target]) => target);
  for (const target of ['./README.md', './02-poteto-mode.md', './11-steward.md', '../../skills/junior/SKILL.md']) {
    assert.ok(targets.includes(target), `Missing Junior guide link: ${target}`);
  }
  for (const target of targets) {
    const url = new URL(target, guideUrl);
    if (url.protocol === 'file:') {
      assert.ok(existsSync(url), `Missing Junior guide link target: ${target}`);
    }
  }
});

test('Junior guide leads with the App for rollout supervision and separate Steward sessions', () => {
  const guide = readFileSync(new URL('../docs/guide/12-junior.md', import.meta.url), 'utf8');
  const examples = guide.split('## Examples')[1].split('## Switch layers cleanly')[0];
  assert.match(examples, /GitHub Copilot App[\s\S]*^\/junior Monitor and resolve .+rollout/m);
  const switching = guide.split('## Switch layers cleanly')[1];
  assert.match(switching, /GitHub Copilot App[\s\S]*^\/junior\r?$[\s\S]*^copilot --agent junior\r?$/m);
  assert.match(switching, /`interactive` mode when waiting across turns/);
  assert.match(switching, /`kickoff\.agent: "poteto"`[\s\S]*`kickoff\.mode: "interactive"`/);
  assert.match(switching, /`notify_on_idle: "once"` to receive errors and one idle notice/);
  assert.match(switching, /terminal CLI does not expose `create_session` or `send_session_message`/);
});

test('Junior guide covers durable wakes and the order for verifying Steward work together', () => {
  const guide = readFileSync(new URL('../docs/guide/12-junior.md', import.meta.url), 'utf8');
  const rolloutChecks = guide.split('## Resume rollout checks')[1].split('## Examples')[0];
  assert.match(rolloutChecks, /`save_session_automation`\s+to wake the same session/);
  assert.match(rolloutChecks, /`clear: true` on the session\s+that owns it/);
  assert.match(rolloutChecks, /`schedule` to `create_session`[\s\S]*`send_session_message`/);
  assert.match(rolloutChecks, /`save_workflow`[\s\S]*new, uncoordinated session/);
  const confidence = guide.split('### Grounded confidence')[1].split('## Resume rollout checks')[0];
  assert.match(confidence, /rework critic, send its final handoff, and go idle[\s\S]*one runnable\s+integration checkout[\s\S]*`archive_session` only\s+after verification passes/);
  assert.match(confidence, /multiple coordinated children[\s\S]*`arena cross-judge pool`[\s\S]*may defer duplicate review[\s\S]*after substantive rework/);
  assert.match(confidence, /a single Steward child, Steward runs the rework critic\. Junior does not\s+repeat it/);
  assert.match(confidence, /direct `poteto` work[\s\S]*outcome critic from `arena cross-judge pool`/);
});

test('README custom additions include Double, Steward, and Junior', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const additions = readme.match(/(?:^|\n)### custom additions\r?\n([\s\S]*?)(?:\r?\n#{1,3} |$)/)?.[1];
  assert.ok(additions, 'Missing custom additions section');
  for (const slug of ['double', 'steward', 'junior']) {
    assert.match(additions, new RegExp(`\\[\`?${slug}\`?\\]\\(\\./agents/${slug}\\.agent\\.md\\)`));
    assert.ok(additions.includes(`[\`/${slug}\`](./skills/${slug}/SKILL.md)`), `Missing /${slug} custom addition`);
  }
  assert.match(additions, /\[@doublexmax\]\(https:\/\/github\.com\/doublexmax\)/);
  assert.match(additions, /not (?:available )?in upstream/i);
  assert.match(additions, /\[`cursor\/plugins` `pstack`\]\(https:\/\/github\.com\/cursor\/plugins\/tree\/main\/pstack\)/);
});

test('each section labels itself with its own heading', () => {
  const sections = [...html.matchAll(/<section\b[^>]*aria-labelledby="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.ok(sections.length > 0);
  for (const [, id, section] of sections) {
    assert.match(section, new RegExp(`<h2\\b[^>]*id="${id}"[^>]*>`), `Missing heading: ${id}`);
  }
});

test('navigation and introduction link to supervision and alignment before installation', () => {
  const nav = html.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
  const intro = html.match(/<p class="intro">([\s\S]*?)<\/p>/)[1];
  for (const id of ['double', 'steward']) {
    assert.ok(nav.includes(`href="#${id}"`));
    assert.ok(intro.includes(`href="#${id}"`));
    assert.ok(html.indexOf(`id="${id}"`) < html.indexOf('id="install"'));
  }
  const description = html.match(/<meta name="description" content="([^"]+)">/)[1];
  assert.doesNotMatch(`${description} ${nav} ${intro}`.replace(/<[^>]*>/g, ''), /\b(?:double|steward|junior)\b/i);
  const workflows = html.match(/<section aria-labelledby="workflows">([\s\S]*?)<\/section>/)[1];
  assert.match(workflows, /class="eyebrow">Adapted from upstream/);
});

test('capability sections send readers to detailed README instructions', () => {
  for (const [section, anchor] of [
    ['double', 'double-supervisor'],
    ['steward', 'steward-supervisor'],
    ['steward', 'junior-coordinator'],
    ['examples', 'attach-double'],
  ]) {
    const body = html.match(new RegExp(`<section aria-labelledby="${section}">([\\s\\S]*?)</section>`))?.[1];
    assert.ok(body?.includes(`/blob/main/README.md#${anchor}"`), `Missing README link in ${section}`);
  }
  const install = html.match(/<section aria-labelledby="install">([\s\S]*?)<\/section>/)[1];
  assert.match(install, /Python/);
  assert.match(install, /runtime extension/i);
});

test('README separates Double additions from upstream adaptations', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /\]\(#double-supervisor\)/);
  const double = readme.match(/(?:^|\n)## double supervisor\r?\n([\s\S]*?)(?:\r?\n## |$)/)?.[1];
  assert.ok(double, 'Missing Double supervisor section');
  assert.match(double, /^### attach double\r?$/m);
  assert.match(double, /\[@doublexmax\]\(https:\/\/github\.com\/doublexmax\)/);
  assert.match(double, /not (?:available )?in upstream/i);
  assert.match(double, /cursor\/plugins/);
  const steward = readme.match(/(?:^|\n)## steward supervisor\r?\n([\s\S]*?)(?:\r?\n## |$)/)?.[1];
  assert.ok(steward, 'Missing Steward supervisor section');
  assert.match(steward, /^### run steward\r?$/m);
  assert.match(steward, /poteto-worker/);
  assert.match(steward, /copilot --agent steward/);
  const upstream = readme.match(/(?:^|\n)## what changed from upstream\r?\n([\s\S]*?)(?:\r?\n## |$)/)[1];
  assert.match(upstream, /^### port adaptations\r?$/m);
  assert.match(upstream, /^### custom additions\r?$/m);
  assert.ok(upstream.indexOf('### port adaptations') < upstream.indexOf('### custom additions'));
  const additions = upstream.split('### custom additions')[1];
  assert.match(additions, /@doublexmax/);
  assert.match(additions, /not (?:available )?in upstream/i);
  assert.match(additions, /cursor\/plugins/);
  assert.match(additions, /\]\(\.\/docs\/upstream-sync\.md#local-only-files\)/);
  const alwaysOn = readme.match(/(?:^|\n)## always-on\r?\n([\s\S]*?)(?:\r?\n## |$)/)[1];
  assert.match(alwaysOn, /six user-scoped changes/);
  assert.match(alwaysOn, /~\/\.copilot\/agents\//);
  assert.match(alwaysOn, /~\/\.copilot\/extensions\/double\/extension\.mjs/);
  assert.match(alwaysOn, /`--uninstall`[^.]*managed agents[^.]*double runtime extension/);
  assert.match(alwaysOn, /`--hooks skip`[^.]*double runtime extension[^.]*unchanged/);
  assert.match(alwaysOn, /`--hooks remove`[^.]*double runtime extension/);
  const skill = readme.split(/\r?\n/).find((line) => line.startsWith('| [`/double`]'));
  assert.match(skill, /prefer[^|]*vendor family/);
  assert.match(skill, /configured[^|]*pool/);
  assert.match(skill, /custom[^|]*@doublexmax/);
  assert.doesNotMatch(readme, /pstack also ships \[Double\]|on another model family/i);
});
