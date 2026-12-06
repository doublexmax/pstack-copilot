import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = resolve(import.meta.dirname, '..');
const SITE_URL = 'https://doublexmax.github.io/pstack-copilot/';
const REPO_URL = 'https://github.com/doublexmax/pstack-copilot';
const GUIDE_DIR = 'docs/guide';
const GUIDE_ROUTE = '/guide/';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => text.replace(/[&<>"']/g, (character) => entities[character]);
const inline = new RegExp([
  /\\(?<literal>[\p{P}\p{S}])/u,
  /(?<!`)(?<ticks>`+)(?!`)(?<code>.+?)(?<!`)\k<ticks>(?!`)/,
  /(?<image>!)?\[(?<label>[^\]]*)\]\((?<target>[^)\s]+)\)/,
  /(?<strong>\*\*|(?<![\p{L}\p{N}])__)(?<bold>\S(?:.*?\S)?)\k<strong>/u,
  /(?<emphasis>\*|(?<![\p{L}\p{N}])_)(?<italic>\S(?:.*?\S)?)\k<emphasis>/u,
].map((pattern) => pattern.source).join('|'), 'gu');

function formatInline(text, resolveLink) {
  const encode = resolveLink ? escapeHtml : (value) => value;
  let output = '';
  let end = 0;
  for (const match of text.matchAll(inline)) {
    const { literal, code, image, label, target, bold, italic } = match.groups;
    output += encode(text.slice(end, match.index));
    if (literal !== undefined) {
      output += encode(literal);
    } else if (code !== undefined) {
      output += resolveLink ? `<code>${escapeHtml(code)}</code>` : code;
    } else if (label !== undefined) {
      const destination = resolveLink?.(target);
      if (!destination || image) {
        const plainLabel = formatInline(label);
        output += destination ? `<img src="${escapeHtml(destination)}" alt="${escapeHtml(plainLabel)}">` : encode(plainLabel);
      } else {
        output += `<a href="${escapeHtml(destination)}">${formatInline(label, resolveLink)}</a>`;
      }
    } else {
      const tag = bold === undefined ? 'em' : 'strong';
      const content = formatInline(bold ?? italic, resolveLink);
      output += resolveLink ? `<${tag}>${content}</${tag}>` : content;
    }
    end = match.index + match[0].length;
  }
  return output + encode(text.slice(end));
}

const heading = /^ {0,3}(#{1,4})[ \t]+(.+)$/;
const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*(\S*)/;
const fenceEnd = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const quote = /^ {0,3}> ?/;
const listItem = /^( {0,3})([-+*]|\d{1,9}[.)])[ \t]+(.+)$/;
const ordered = /^\d/;
const tableRow = /^\s*\|/;
const tableDivider = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/;
const cells = (line) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim());

function* readBlocks(lines) {
  const startsTable = (index) => tableRow.test(lines[index]) && tableDivider.test(lines[index + 1] ?? '');
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
    } else if (heading.test(line)) {
      const [, hashes, text] = line.match(heading);
      yield { kind: 'heading', level: hashes.length, text: text.replace(/\s+#+\s*$/, '').trim() };
      i++;
    } else if (fence.test(line)) {
      const [, opening, language] = line.match(fence);
      const start = ++i;
      while (i < lines.length) {
        const closing = lines[i].match(fenceEnd)?.[1];
        if (closing?.[0] === opening[0] && closing.length >= opening.length) break;
        i++;
      }
      yield { kind: 'code', language, text: lines.slice(start, i).join('\n') + (i > start ? '\n' : '') };
      i++;
    } else if (startsTable(i)) {
      const head = cells(line);
      const divider = cells(lines[i + 1]);
      const rows = [];
      i += 2;
      while (i < lines.length && tableRow.test(lines[i])) rows.push(cells(lines[i++]));
      yield { kind: 'table', head, divider, rows };
    } else if (quote.test(line)) {
      const linesInQuote = [];
      while (i < lines.length && quote.test(lines[i])) linesInQuote.push(lines[i++].replace(quote, ''));
      yield { kind: 'quote', blocks: [...readBlocks(linesInQuote)] };
    } else if (listItem.test(line)) {
      const [, indent, marker] = line.match(listItem);
      const isOrdered = ordered.test(marker);
      const items = [];
      for (let item; (item = lines[i]?.match(listItem)) && item[1] === indent && ordered.test(item[2]) === isOrdered;) {
        const offset = item[0].length - item[3].length;
        const itemLines = [item[3]];
        i++;
        while (lines[i]?.trim() && lines[i].startsWith(' '.repeat(offset))) itemLines.push(lines[i++].slice(offset));
        items.push([...readBlocks(itemLines)]);
      }
      yield { kind: 'list', start: isOrdered ? Number.parseInt(marker, 10) : null, items };
    } else {
      const paragraph = [line.trim()];
      i++;
      while (lines[i]?.trim() && !heading.test(lines[i]) && !fence.test(lines[i]) && !quote.test(lines[i])
        && !listItem.test(lines[i]) && !startsTable(i)) {
        paragraph.push(lines[i++].trim());
      }
      yield { kind: 'paragraph', text: paragraph.join(' ') };
    }
  }
}

function renderMarkdown(markdown, resolveLink) {
  const blocks = [...readBlocks(markdown.split(/\r?\n/))];
  const title = formatInline(blocks.find((block) => block.kind === 'heading' && block.level === 1).text);
  const intro = formatInline(blocks.find((block) => block.kind === 'paragraph')?.text ?? title).replace(/\s+/g, ' ').trim();
  const description = intro.length <= 160 ? intro : `${intro.slice(0, 159).replace(/\s+\S*$/, '')}…`;
  const ids = new Set();
  const format = (text) => formatInline(text, resolveLink);

  function render(block) {
    switch (block.kind) {
      case 'heading': {
        const base = formatInline(block.text).toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '').replace(/\s/g, '-');
        let id = base;
        for (let suffix = 1; ids.has(id); suffix++) id = `${base}-${suffix}`;
        ids.add(id);
        return `<h${block.level} id="${escapeHtml(id)}">${format(block.text)}</h${block.level}>`;
      }
      case 'code': {
        const language = block.language ? ` class="language-${escapeHtml(block.language)}"` : '';
        return `<pre><code${language}>${escapeHtml(block.text)}</code></pre>`;
      }
      case 'table': {
        const row = (values, tag) => `<tr>${block.head.map((_, index) => {
          const marker = block.divider[index] ?? '';
          const align = marker.endsWith(':') ? (marker.startsWith(':') ? 'center' : 'right') : marker.startsWith(':') ? 'left' : '';
          return `<${tag}${align ? ` style="text-align: ${align}"` : ''}>${format(values[index] ?? '')}</${tag}>`;
        }).join('')}</tr>`;
        return `<div class="table-scroll"><table>
<thead>${row(block.head, 'th')}</thead>
<tbody>${block.rows.map((values) => row(values, 'td')).join('\n')}</tbody>
</table></div>`;
      }
      case 'quote':
        return `<blockquote>\n${block.blocks.map(render).join('\n')}\n</blockquote>`;
      case 'list': {
        const tag = block.start === null ? 'ul' : 'ol';
        const start = tag === 'ol' && block.start !== 1 ? ` start="${block.start}"` : '';
        return `<${tag}${start}>\n${block.items.map((item) => (
          `<li>${item.map((part) => part.kind === 'paragraph' ? format(part.text) : render(part)).join('\n')}</li>`
        )).join('\n')}\n</${tag}>`;
      }
      case 'paragraph':
        return `<p>${format(block.text)}</p>`;
    }
  }

  return { title, description, content: blocks.map(render).join('\n') };
}

function relativeRoute(from, to) {
  const path = posix.relative(from, to);
  if (!path) return './';
  return `${path.startsWith('../') || path === '..' ? '' : './'}${path}/`;
}

function rewriteLink(target, route, routesBySource) {
  if (/[\x00-\x1f\x7f\\]/.test(target)) return null;
  if (target.startsWith('#') || target.startsWith('https://')) return target;
  const [path] = target.split('#');
  const anchor = target.slice(path.length);
  if (path.startsWith('./images/')) return relativeRoute(route, GUIDE_ROUTE) + target.slice(2);
  if (path.startsWith('./') && path.endsWith('.md')) {
    const pageRoute = routesBySource.get(`${GUIDE_DIR}/${path.slice(2)}`);
    if (!pageRoute) throw new Error(`Unknown guide link in ${route}: ${target}`);
    return relativeRoute(route, GUIDE_ROUTE) + pageRoute.slice(GUIDE_ROUTE.length) + anchor;
  }
  if (path.startsWith('../../')) {
    return `${REPO_URL}/${path.endsWith('/') ? 'tree' : 'blob'}/main/${target.slice(6)}`;
  }
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return null;
  return target;
}

function guideHtml(page) {
  const home = relativeRoute(page.route, '/');
  const guide = relativeRoute(page.route, GUIDE_ROUTE);
  const navLink = (route, rel, text) => route
    ? `<a rel="${rel}" href="${escapeHtml(relativeRoute(page.route, route))}">${text}</a>` : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(page.title)} | pstack for GitHub Copilot</title>
  <meta name="description" content="${escapeHtml(page.description)}">
  <link rel="canonical" href="${escapeHtml(page.url)}">
  <link rel="stylesheet" href="${home}style.css">
</head>
<body>
  <main>
    <header>
      <nav aria-label="Site navigation">
        <a href="${home}">Home</a>
        <a href="${guide}">Guide</a>
        <a href="${REPO_URL}">GitHub</a>
      </nav>
    </header>
    <article>
${page.content}
    </article>
    <footer class="guide-footer">
      <nav aria-label="Guide navigation">
        ${navLink(page.prevRoute, 'prev', 'Previous')}
        <a href="${guide}">Guide index</a>
        ${navLink(page.nextRoute, 'next', 'Next')}
      </nav>
      <p><a href="${REPO_URL}/blob/main/${escapeHtml(page.sourcePath)}">View this page on GitHub</a></p>
    </footer>
  </main>
</body>
</html>
`;
}

function inside(parent, path) {
  const distance = relative(parent, path);
  return !isAbsolute(distance) && distance !== '..' && !distance.startsWith(`..${sep}`);
}

export function buildSite({ rootDir = ROOT, outDir = join(rootDir, '_site') } = {}) {
  outDir = resolve(outDir);
  if (inside(outDir, rootDir) || ['.git', 'scripts', 'site', GUIDE_DIR].some((path) => {
    const input = join(rootDir, path);
    return inside(outDir, input) || inside(input, outDir);
  }) || lstatSync(outDir, { throwIfNoEntry: false })?.isDirectory() === false) {
    throw new Error(`Expected a separate site output directory: ${outDir}`);
  }

  const chapters = readdirSync(join(rootDir, GUIDE_DIR), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
    .map((entry) => entry.name)
    .sort();
  const sources = [
    { sourcePath: 'site/index.html', route: '/', kind: 'home' },
    { sourcePath: `${GUIDE_DIR}/README.md`, route: GUIDE_ROUTE, kind: 'guide-index' },
    ...chapters.map((name) => ({
      sourcePath: `${GUIDE_DIR}/${name}`, route: `${GUIDE_ROUTE}${name.slice(0, -3)}/`, kind: 'guide-chapter',
    })),
  ];
  const routesBySource = new Map(sources.map(({ sourcePath, route }) => [sourcePath, route]));
  const pages = sources.map((source, order) => {
    const text = readFileSync(join(rootDir, source.sourcePath), 'utf8');
    const rendered = source.kind === 'home'
      ? {
        title: text.match(/<title>([^<]+)<\/title>/)[1],
        description: text.match(/<meta name="description" content="([^"]+)">/)[1],
        content: text,
      }
      : renderMarkdown(text, (target) => rewriteLink(target, source.route, routesBySource));
    return {
      ...source,
      ...rendered,
      url: new URL(source.route.slice(1), SITE_URL).href,
      order,
      prevRoute: order > 1 ? sources[order - 1].route : null,
      nextRoute: order > 0 ? sources[order + 1]?.route ?? null : null,
    };
  });

  rmSync(outDir, { recursive: true, force: true });
  for (const page of pages) {
    const dir = join(outDir, page.route);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), page.kind === 'home' ? page.content : guideHtml(page));
  }
  copyFileSync(join(rootDir, 'site/style.css'), join(outDir, 'style.css'));
  const images = join(rootDir, GUIDE_DIR, 'images');
  if (existsSync(images)) cpSync(images, join(outDir, GUIDE_ROUTE, 'images'), { recursive: true });
  writeFileSync(join(outDir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(({ url }) => `  <url><loc>${escapeHtml(url)}</loc></url>`).join('\n')}
</urlset>
`);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: 'string', default: '_site' } } });
  buildSite({ outDir: values.out });
}
