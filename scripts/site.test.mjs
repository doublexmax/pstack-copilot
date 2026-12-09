import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before, describe } from 'node:test';
import { buildSite } from './build-site.mjs';

const site = new URL('../site/', import.meta.url);
const rootDir = join(import.meta.dirname, '..');
const html = readFileSync(new URL('index.html', site), 'utf8');
const canonical = 'https://doublexmax.github.io/pstack-copilot/';
const deploymentPath = new URL(canonical).pathname;
const entities = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };
const decodeHtml = (text) => text.replace(/&(?:amp|quot|#39|lt|gt);/g, (entity) => entities[entity]);
const routes = ['', 'guide/', ...[
  '01-setup', '02-poteto-mode', '03-understand', '04-design', '05-build-and-clean', '06-verify-and-ship',
  '07-overnight', '08-principles', '09-make-it-yours', '10-recipes-and-pitfalls', '11-steward', '12-junior',
].map((chapter) => `guide/${chapter}/`)];

test('project page contains indexable content and canonical metadata', () => {
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>pstack for GitHub Copilot \| Multi-agent engineering workflows<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]{50,200}">/);
  assert.match(html, /<meta name="google-site-verification" content="[^"]+"/);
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

test('project page links to existing repository paths and README sections', () => {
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
    }
  }
  assert.ok(html.includes(`href="${repository}"`));
  assert.match(html, /href="style\.css"/);
});

test('the homepage sends readers to the published guide', () => {
  const nav = html.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
  const install = html.match(/<section aria-labelledby="install">([\s\S]*?)<\/section>/)[1];
  const guide = html.match(/<section aria-labelledby="guide">([\s\S]*?)<\/section>/)[1];
  assert.match(nav, /href="guide\/">Read the guide</);
  assert.match(install, /href="guide\/01-setup\/">setup guide</);
  for (const route of ['guide/', 'guide/01-setup/', 'guide/02-poteto-mode/', 'guide/11-steward/', 'guide/12-junior/']) {
    assert.ok(guide.includes(`href="${route}"`), `Missing homepage guide link: ${route}`);
  }
});

describe('built GitHub Pages artifact', () => {
  let outDir;
  let pages;

  before(() => {
    outDir = mkdtempSync(join(tmpdir(), 'pstack-site-'));
    buildSite({ rootDir, outDir });
    pages = new Map(routes.map((route) => [route, readFileSync(join(outDir, route, 'index.html'), 'utf8')]));
  });

  after(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  test('all 14 pages are indexable and have unique titles and self-referencing canonical URLs', () => {
    assert.equal(pages.get(''), html);
    const titles = new Set();
    for (const [route, page] of pages) {
      assert.match(page, /^<!doctype html>/i, route);
      assert.match(page, /<html lang="en">/, route);
      const title = page.match(/<title>([^<]+)<\/title>/)?.[1];
      assert.ok(title && !titles.has(title), `Missing or duplicate title: /${route}`);
      titles.add(title);
      const description = page.match(/<meta name="description" content="([^"]+)">/)?.[1];
      assert.ok(description, `Missing description: /${route}`);
      if (route) assert.match(decodeHtml(description), /^.{50,160}$/u, `Guide description length: /${route}`);
      assert.deepEqual([...page.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map(([, url]) => url),
        [new URL(route, canonical).href], route);
      assert.doesNotMatch(page, /noindex|<script\b/i, route);
      assert.equal((page.match(/<h1\b/g) ?? []).length, 1, route);
    }
  });

  test('every relative link and image resolves inside the project Pages mount', () => {
    for (const [route, page] of pages) {
      for (const [, value] of page.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
        const href = decodeHtml(value);
        if (href.startsWith('https://')) continue;
        const context = `/${route}: ${href}`;
        const url = new URL(href, new URL(route, canonical));
        assert.ok(url.href.startsWith(canonical), `Target escapes the project site: ${context}`);
        const path = decodeURIComponent(url.pathname.slice(deploymentPath.length));
        assert.doesNotMatch(path, /\.md(?:\/|$)/i, `Unrewritten Markdown link: ${context}`);
        const target = join(outDir, path);
        assert.ok(existsSync(target), `Missing file or directory: ${context}`);
        const file = statSync(target).isDirectory() ? join(target, 'index.html') : target;
        assert.ok(existsSync(file), `Missing directory index: ${context}`);
        if (url.hash) {
          const id = decodeURIComponent(url.hash.slice(1));
          const ids = [...readFileSync(file, 'utf8').matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
          assert.ok(ids.includes(id), `Missing fragment target: ${context}`);
        }
      }
    }
  });

  test('guide pages have section navigation, styles, and links to source', () => {
    const overview = pages.get('guide/');
    const setup = pages.get('guide/01-setup/');
    const junior = pages.get('guide/12-junior/');
    assert.match(overview, /href="\.\.\/style\.css"/);
    assert.match(overview, /href="\.\.\/">Home<\/a>/);
    assert.match(overview, /href="\.\/">Guide<\/a>/);
    assert.match(overview, /<article>[\s\S]+<h1 id="the-pstack-guide">/);
    assert.match(overview, /rel="next" href="\.\/01-setup\/"/);
    assert.doesNotMatch(overview, /rel="prev"/);
    assert.match(setup, /href="\.\.\/\.\.\/style\.css"/);
    assert.match(setup, /href="\.\.\/\.\.\/">Home<\/a>/);
    assert.match(setup, /href="\.\.\/">Guide<\/a>/);
    assert.match(setup, /href="\.\.\/06-verify-and-ship\/#create-a-project-verification-skill"/);
    assert.match(setup, /rel="prev" href="\.\.\/"[\s\S]+rel="next" href="\.\.\/02-poteto-mode\/"/);
    assert.match(junior, /rel="prev" href="\.\.\/11-steward\/"/);
    assert.doesNotMatch(junior, /rel="next"/);
    assert.match(junior, /href="https:\/\/github\.com\/doublexmax\/pstack-copilot\/blob\/main\/docs\/guide\/12-junior\.md"/);
  });

  test('sitemap lists all 14 canonical pages in reading order', () => {
    const sitemap = readFileSync(join(outDir, 'sitemap.xml'), 'utf8');
    assert.match(sitemap, /xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
    assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url),
      routes.map((route) => new URL(route, canonical).href));
  });
});

test('build discovers new chapters, renders Markdown safely, and cleans stale output on rerun', () => {
  const temp = mkdtempSync(join(tmpdir(), 'pstack-site-fixture-'));
  try {
    const rootDir = join(temp, 'source');
    const outDir = join(temp, 'output');
    const guide = join(rootDir, 'docs', 'guide');
    mkdirSync(join(guide, 'images'), { recursive: true });
    cpSync(site, join(rootDir, 'site'), { recursive: true });
    cpSync(join(import.meta.dirname, '../docs/guide/images/router.jpg'), join(guide, 'images', 'example.jpg'));
    writeFileSync(join(guide, 'README.md'), '# Guide\n\n[Sample chapter](./13-sample.md#repeat-1)\n\n![Sample](./images/example.jpg)\n');
    writeFileSync(join(guide, '13-sample.md'), [
      '# Sample & `<code>`', '',
      'Use **bold**, *emphasis*, and [`/code`](https://example.com/?one=1&two=2) with a <tag> & a "quote" to check formatting.',
      '', '## Repeat!', '### Repeat?', '#### Repeat-1', '',
      '> A quote with `code`.', '',
      '4. Ordered item', '5. Second item', '',
      '- Unordered item', '  continued here', '',
      '| Label | Value |', '| --- | --- |', '| A | `code` |', '',
      '```html', '<tag aria-label="Example">&</tag>', '```', '',
      '[Index](./README.md#guide) [This chapter](./13-sample.md#repeat) [Local](#repeat)',
      '[Folder](../../skills/poteto-mode/playbooks/) [File](../../README.md#install)',
      '![A "quote" & <angle>](./images/example.jpg)', '',
    ].join('\n'));
    buildSite({ rootDir, outDir });
    const overview = readFileSync(join(outDir, 'guide', 'index.html'), 'utf8');
    const file = join(outDir, 'guide', '13-sample', 'index.html');
    const page = readFileSync(file, 'utf8');
    assert.match(overview, /href="\.\/13-sample\/#repeat-1"/);
    assert.match(overview, /rel="next" href="\.\/13-sample\/"/);
    assert.match(overview, /src="\.\/images\/example\.jpg"/);
    assert.deepEqual(readFileSync(join(outDir, 'guide', 'images', 'example.jpg')),
      readFileSync(join(guide, 'images', 'example.jpg')));
    assert.match(page, /<title>Sample &amp; &lt;code&gt; \| pstack for GitHub Copilot<\/title>/);
    assert.match(page, /content="Use bold, emphasis, and \/code with a &lt;tag&gt; &amp; a &quot;quote&quot; to check formatting\."/);
    assert.match(page, /<strong>bold<\/strong>, <em>emphasis<\/em>, and <a href="https:\/\/example\.com\/\?one=1&amp;two=2"><code>\/code<\/code><\/a>/);
    assert.match(page, /<h2 id="repeat">Repeat!<\/h2>\n<h3 id="repeat-1">Repeat\?<\/h3>\n<h4 id="repeat-1-1">Repeat-1<\/h4>/);
    assert.match(page, /<blockquote>\n<p>A quote with <code>code<\/code>\.<\/p>\n<\/blockquote>/);
    assert.match(page, /<ol start="4">\n<li>Ordered item<\/li>\n<li>Second item<\/li>\n<\/ol>/);
    assert.match(page, /<ul>\n<li>Unordered item continued here<\/li>\n<\/ul>/);
    assert.match(page, /<table>\n<thead><tr><th>Label<\/th><th>Value<\/th><\/tr><\/thead>\n<tbody><tr><td>A<\/td><td><code>code<\/code><\/td><\/tr><\/tbody>\n<\/table>/);
    assert.match(page, /<pre><code class="language-html">&lt;tag aria-label=&quot;Example&quot;&gt;&amp;&lt;\/tag&gt;\n<\/code><\/pre>/);
    assert.match(page, /href="\.\.\/#guide"[\s\S]+href="\.\.\/13-sample\/#repeat"[\s\S]+href="#repeat"/);
    assert.match(page, /href="https:\/\/github\.com\/doublexmax\/pstack-copilot\/tree\/main\/skills\/poteto-mode\/playbooks\/"/);
    assert.match(page, /href="https:\/\/github\.com\/doublexmax\/pstack-copilot\/blob\/main\/README\.md#install"/);
    assert.match(page, /<img src="\.\.\/images\/example\.jpg" alt="A &quot;quote&quot; &amp; &lt;angle&gt;">/);
    assert.ok(readFileSync(join(outDir, 'sitemap.xml'), 'utf8').includes(`<loc>${canonical}guide/13-sample/</loc>`));

    const stale = join(outDir, 'stale.html');
    writeFileSync(stale, 'Stale build output');
    buildSite({ rootDir, outDir });
    assert.ok(!existsSync(stale));
    assert.equal(readFileSync(file, 'utf8'), page);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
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
  assert.match(coordination, /GitHub Copilot App[\s\S]*`copilot --agent junior`/);
  assert.match(coordination, /one bounded fix[\s\S]*?`poteto-mode`/);
  assert.match(coordination, /`shared-context\.md`[\s\S]*?branches or revisions work together/);
  assert.match(coordination, /^\/junior Check .+[\s\S]*^\/junior Coordinate .+ across .+ repositories\./m);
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
  assert.deepEqual(lines.filter((line) => line.startsWith('## ')), [
    '## Choose the right layer', '## How Junior works', '## Examples', '## Switch layers cleanly',
  ]);
  assert.match(guide, /\| `\/junior` \| Related workstreams .+ Steward sessions\./);
  for (const responsibility of ['Direction and fundamentals', 'Judgment and restraint', 'Workstream coordination', 'Grounded confidence']) {
    assert.ok(lines.includes(`### ${responsibility}`), `Missing Junior responsibility: ${responsibility}`);
  }
  const switching = guide.split('## Switch layers cleanly')[1];
  for (const command of ['/steward', '/poteto-mode', 'skip junior', 'skip junior mode']) {
    assert.ok(switching.includes(`\`${command}\``), `Missing Junior command: ${command}`);
  }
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

test('Junior guide gives two workstream examples and explains when to use the App', () => {
  const guide = readFileSync(new URL('../docs/guide/12-junior.md', import.meta.url), 'utf8');
  const examples = guide.split('## Examples')[1].split('## Switch layers cleanly')[0];
  assert.deepEqual(examples.match(/^### .+/gm), [
    '### Check current state before assigning work', '### Coordinate a feature across Steward workstreams',
  ]);
  assert.match(examples, /GitHub Copilot App[\s\S]*^\/junior Check .+/m);
  assert.match(examples, /without\s+starting any sessions[\s\S]*?straight to `poteto-mode`[\s\S]*?briefs a Steward/);
  assert.match(examples, /^\/junior Coordinate .+[\s\S]*?`shared-context\.md`[\s\S]*?both revisions running together/m);
  const switching = guide.split('## Switch layers cleanly')[1];
  assert.match(switching, /GitHub Copilot App[\s\S]*^\/junior\r?$[\s\S]*^copilot --agent junior\r?$[\s\S]*^pstack --agent junior\r?$/m);
  assert.match(switching, /`interactive` mode when waiting across turns/);
});

test('Junior guide explains shared test rules, handoffs, and mid-session switching', () => {
  const guide = readFileSync(new URL('../docs/guide/12-junior.md', import.meta.url), 'utf8');
  const coordination = guide.split('### Workstream coordination')[1].split('### Grounded confidence')[0];
  assert.match(coordination, /shared test environments, even in sequence[\s\S]*?`<session_dir>\/files\/shared-context\.md`[\s\S]*?without secrets[\s\S]*?absolute path and reads the file without editing it/);
  assert.match(coordination, /^- Reserve .+for one child at a time\. Standing\s+test approval does not override another child.s active reservation/m);
  assert.match(coordination, /^- List reversible local or dev test actions with standing upstream approval\.\s+Children run these without asking again through `ask_user`/m);
  assert.match(coordination, /^- List hard stops for staging, production, environments outside the active test\s+grant, and external publishing/m);
  assert.match(coordination, /verification failure, unverified payload, or missing authorization\s+binds Junior too/);
  assert.match(coordination, /never bypasses a child.s hold by running the blocked\s+edit, deployment, or live mutation from the root/);

  const confidence = guide.split('### Grounded confidence')[1].split('## Examples')[0];
  assert.match(confidence, /waits for each child's final `send_session_message` handoff\. The one-time\s+idle notice only wakes Junior/);
  assert.match(confidence, /checks status once\s+to confirm the child is `idle` before integrating or archiving\. It does not poll\s+`get_session` or `get_sessions_status`/);
  assert.match(confidence, /resumes a child, it requires a\s+fresh handoff and confirms `idle` again/);
  assert.match(confidence, /isolated branch and PR checks separately[\s\S]*?verified together until a combined\s+scenario check runs end to end on one integrated revision or on the accepted\s+cross-repository revisions running together/);
  assert.match(confidence, /names any unexercised path/);
  assert.match(confidence, /multiple children[\s\S]*?one combined alignment critic from\s+`arena cross-judge pool`[\s\S]*?may skip a duplicate critic on a\s+clean first pass[\s\S]*?after substantive rework/);
  assert.match(confidence, /a single Steward, Junior leaves the rework critic to Steward/);
  assert.match(confidence, /direct `poteto` work[\s\S]*?one outcome critic from `arena cross-judge pool`/);
  assert.match(confidence, /accepted work is integrated or its PR has merged[\s\S]*?verification evidence\. If no open PR or pending work remains, Junior promptly\s+retires the child with `archive_session`/);

  const switching = guide.split('## Switch layers cleanly')[1];
  for (const trigger of ['act like junior', 'work like junior', 'work as junior', 'junior mode']) {
    assert.ok(switching.includes(`\`${trigger}\``), `Missing Junior prose trigger ${trigger}`);
  }
  assert.match(switching, /root invokes `junior` with the `skill`\s+tool[\s\S]*?`<session_dir>\/files\/overview\.md` and routes\s+remaining execution to children/);
  assert.match(switching, /leaves long CI\s+and PR waits with the owning child/);
  assert.match(switching, /`save_session_automation` check at intervals of at least\s+30 minutes\. The check reports only a final outcome or blocker/);
  assert.match(switching, /does not\s+poll in a root shell or relay routine status updates\. Clear those checks once\s+settled\. `save_workflow` starts a fresh, uncoordinated session on each run rather\s+than waking Junior/);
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
