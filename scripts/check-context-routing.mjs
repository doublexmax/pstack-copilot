import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REQUIRED_BINDINGS = [
  'agents/poteto.agent.md', 'agents/poteto-worker.agent.md', 'agents/double.agent.md',
  'agents/steward.agent.md', 'agents/junior.agent.md',
  'always-on/copilot-instructions.md',
  ...['poteto-mode', 'steward', 'junior', 'double', 'how', 'why', 'architect', 'arena', 'swarm', 'interrogate', 'reflect',
    'no-comments', 'show-me-your-work', 'recall', 'figure-it-out', 'setup-pstack', 'automate-me',
    'principle-guard-the-context-window'].map((skill) => `skills/${skill}/SKILL.md`),
];

function markdown(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) markdown(file, files);
    else if (entry.name === 'SKILL.md' || entry.name.endsWith('.agent.md')) files.push(file);
  }
  return files;
}

export function checkBindings(root) {
  const errors = [];
  const canonical = resolve(root, 'skills', 'context-routing', 'SKILL.md');
  const known = new Set(REQUIRED_BINDINGS.map((file) => resolve(root, file)));
  const files = new Set([...known, ...markdown(join(root, 'skills')), ...markdown(join(root, 'agents'))]);
  for (const file of files) {
    const name = relative(root, file).replaceAll('\\', '/');
    if (!existsSync(file)) {
      errors.push(`${name}: missing required context binding`);
      continue;
    }
    if (file === canonical) continue;
    const body = readFileSync(file, 'utf8').replace(/^---[\s\S]*?\n---\r?\n/, '');
    const delegates = /reasoning_effort|\b(?:create_session|open_pr_session|open_issue_session)\b|\b(?:spawn|delegate|hand)\b[^\n]*(?:subagent|task|worker|reviewer)|\blaunch\b[^\n]*(?:subagent|delegate|worker|reviewer)/i.test(body);
    if (!known.has(file) && !delegates) continue;
    if (name === 'always-on/copilot-instructions.md') {
      if (!/invoke the\s*\r?\n?\s*`context-routing` skill/i.test(body)) errors.push(`${name}: missing automatic context-routing trigger`);
      continue;
    }
    if (name.startsWith('agents/')) {
      if (!/invoke the\s+`context-routing` skill with the\s+`skill` tool/i.test(body)) {
        errors.push(`${name}: delegation must invoke context-routing by name with the skill tool`);
      }
      continue;
    }
    const links = [...body.matchAll(/\]\(([^)\s]+)\)/g)]
      .some((match) => resolve(dirname(file), match[1].split('#')[0]) === canonical);
    if (!links) errors.push(`${name}: delegation must bind the canonical context-routing skill`);
  }
  return errors;
}

export const REQUIRED_STEWARD_PRINCIPLES = [
  'principle-model-the-domain', 'principle-boundary-discipline',
  'principle-migrate-callers-then-delete-legacy-apis', 'principle-test-behavior-not-implementation',
];

export const REQUIRED_STEWARD_SECTIONS = [
  'Outcome',
  'Context and capability',
  'Production commitments',
  'Confidence',
];

export const REQUIRED_JUNIOR_SECTIONS = [
  'Direction and fundamentals',
  'Judgment and restraint',
  'Workstream coordination',
  'Grounded confidence',
];

const LEGACY_STEWARD_HEADING_RE = /^(?:Phase\s+[A-E]\b|Lifecycle\b)/i;
const SEQUENTIAL_JUNIOR_HEADING_RE = /^(?:Phase\b|(?:Gate|Step|Stage)\s+\d+\b|Lifecycle\b)/i;
const ONCE_IDLE_NOTICE_RE = /`?notify_on_idle`?\s*(?::|=|to\b)\s*`?["']once["']/i;
const ALWAYS_IDLE_NOTICE_RE = /`?notify_on_idle`?\s*(?::|=|(?:set\s+)?to\b|\s+as\b)\s*`?["']?always\b/i;
const INTERACTIVE_KICKOFF_RE = /`?kickoff\.mode`?\s*(?::|=|to\b)\s*`?["']interactive["']/i;
const READ_ONLY_CONTEXT_RE = /\b(?:never|do not)\s+edit the parent(?:'s)? (?:file|`shared-context\.md`)/i;
const SKIP_REWORK_CRITIC_RE = /\b(?:can|may)\s+skip\b[^.]*\brework critic\b/i;
const STEWARD_SECTION_SET = new Set(REQUIRED_STEWARD_SECTIONS.map((heading) => heading.toLowerCase()));
const JUNIOR_SECTION_SET = new Set(REQUIRED_JUNIOR_SECTIONS.map((heading) => heading.toLowerCase()));
const NON_SUPERVISION_MODES = new Set(['steward', 'junior', 'context-routing', 'poteto-mode', 'figure-it-out']);

function readContractBody(root, path) {
  return readFileSync(join(root, path), 'utf8')
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/^[ \t]*(?:`{3,}|~{3,})[^`\r\n]*\r?\n[\s\S]*?^[ \t]*(?:`{3,}|~{3,})[ \t]*$/gm, '');
}

function markdownHeadings(body) {
  return [...body.matchAll(/^ {0,3}#{1,6}[ \t]+([^\r\n]+)/gm)]
    .map(([, heading]) => heading.replace(/[ \t]+#+[ \t]*$/, '').trim());
}

function h2Sections(body) {
  const headings = [...body.matchAll(/^##[ \t]+([^\r\n]+)/gm)];
  return headings.map((match, index) => ({
    heading: match[1].trim(),
    body: body.slice(match.index + match[0].length, headings[index + 1]?.index ?? body.length),
  }));
}

function prescribes(body, pattern, subject) {
  const globalPattern = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  return body.split(/[.!?;]\s+|\r?\n(?=\s*[-*]\s)|\r?\n[ \t]*\r?\n/).some((clause) => {
    if (subject && !subject.test(clause)) return false;
    for (const match of clause.matchAll(globalPattern)) {
      const localPrefix = clause.slice(0, match.index).split(/,\s*/).pop();
      if (!/\b(?:never|not|cannot|don['\u2019]t|avoid|omit|without|instead of|rather than|optional(?:ly)?)\b/i.test(localPrefix)) return true;
    }
    return false;
  });
}

function checkCoordinatorHost(path, skill, host) {
  const errors = [];
  if (!prescribes(host, INTERACTIVE_KICKOFF_RE)) errors.push(`${path}: must set kickoff.mode to interactive`);
  if (!prescribes(host, ONCE_IDLE_NOTICE_RE)) errors.push(`${path}: must set notify_on_idle to once`);
  if (prescribes(skill, ALWAYS_IDLE_NOTICE_RE)) errors.push(`${path}: must not set notify_on_idle to always`);
  if (!prescribes(host, /\bfinal\b[^.]*\bsend_session_message\b[^.]*\bhandoffs?\b/i)) errors.push(`${path}: must wait for final send_session_message handoffs`);
  if (!prescribes(host, /\bconfirm\b[^.]*\bidle\b/i)) errors.push(`${path}: must confirm children are idle`);
  return errors;
}

function checkParentContext(path, body, readBefore, timing) {
  if (!body?.trim()) return [];
  const errors = [];
  if (!prescribes(body, readBefore)) errors.push(`${path}: must read the parent shared-context.md before ${timing}`);
  if (!prescribes(body, READ_ONLY_CONTEXT_RE)) errors.push(`${path}: must never edit the parent shared-context.md`);
  return errors;
}

function extractSupervisionRefs(root, relPath, body, sections) {
  const filePath = resolve(root, relPath);
  const refs = new Set([...body.matchAll(/`(principle-[a-z0-9-]+)`/g)].map((match) => match[1]));
  const errors = [];
  for (const [, href] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
    const rawHref = href.split('#')[0];
    if (!rawHref.endsWith('/SKILL.md') || isAbsolute(rawHref) || /^[a-z][a-z0-9+.-]*:/i.test(rawHref)) continue;
    const resolved = resolve(dirname(filePath), rawHref);
    const slug = basename(dirname(resolved));
    if (resolved !== resolve(root, 'skills', slug, 'SKILL.md')) {
      errors.push(`${relPath}: non-canonical or broken skill link ${rawHref}`);
    } else if (!NON_SUPERVISION_MODES.has(slug)) refs.add(slug);
  }
  for (const section of sections) {
    if (!/^Supervision\b/i.test(section.heading)) continue;
    const sites = [
      ...section.body.matchAll(/^\|\s*`([a-z0-9-]+)`\s*\|/gm),
      ...[...section.body.matchAll(/Invoke\b([^.\r\n]*?)\bby name\b/gi)]
        .flatMap(([, clause]) => [...clause.matchAll(/`([a-z0-9-]+)`/g)]),
    ];
    for (const [, slug] of sites) {
      if (NON_SUPERVISION_MODES.has(slug)) errors.push(`${relPath}: Supervision index must not expose ${slug}`);
      else refs.add(slug);
    }
  }
  return { refs, errors };
}

function checkRequiredSections(path, supervisor, sections, required) {
  const errors = [];
  for (const heading of required) {
    const matches = sections.filter((section) => section.heading === heading);
    if (!matches.length) {
      errors.push(`${path}: missing required ${supervisor} section ${heading}`);
      continue;
    }
    if (matches.length > 1) errors.push(`${path}: duplicate ${supervisor} section ${heading}`);
    if (!matches[0].body.trim()) errors.push(`${path}: ${supervisor} section ${heading} must not be empty`);
  }
  return errors;
}

function checkSupervisionRefs(root, supervisor, skill, agent) {
  const errors = [];
  const skillIndex = extractSupervisionRefs(root, skill.path, skill.body, skill.sections);
  const agentIndex = extractSupervisionRefs(root, agent.path, agent.body, agent.sections);
  for (const [path, { refs, errors: refErrors }] of [[skill.path, skillIndex], [agent.path, agentIndex]]) {
    errors.push(...refErrors);
    for (const slug of [...refs].sort()) {
      if (!existsSync(join(root, 'skills', slug, 'SKILL.md'))) {
        errors.push(`${path}: referenced skill ${slug} has no skills/${slug}/SKILL.md`);
      }
    }
  }
  for (const slug of [...skillIndex.refs].sort()) {
    if (!agentIndex.refs.has(slug)) errors.push(`${agent.path}: missing ${supervisor} skill ${slug} referenced by ${skill.path}`);
  }
  for (const slug of [...agentIndex.refs].sort()) {
    if (!skillIndex.refs.has(slug)) errors.push(`${skill.path}: missing ${supervisor} skill ${slug} exposed by ${agent.path}`);
  }
  for (const slug of REQUIRED_STEWARD_PRINCIPLES) {
    if (!agentIndex.refs.has(slug)) errors.push(`${agent.path}: missing required ${supervisor} principle ${slug}`);
  }
  return errors;
}

export function checkStewardContract(root) {
  const errors = [];
  const instructionsPath = 'always-on/copilot-instructions.md';
  const skillPath = 'skills/steward/SKILL.md';
  const agentPath = 'agents/steward.agent.md';
  const paths = [instructionsPath, skillPath, agentPath];
  for (const path of paths) {
    if (!existsSync(join(root, path))) errors.push(`${path}: missing Steward contract`);
  }
  if (errors.length) return errors;
  const [instructions, skill, agent] = paths.map((path) => readContractBody(root, path));

  for (const slug of ['poteto-mode', 'steward', 'double', 'context-routing']) {
    if (!instructions.includes(`\`${slug}\``)) errors.push(`${instructionsPath}: missing mode routing reference ${slug}`);
  }

  const skillSections = h2Sections(skill);
  const agentSections = h2Sections(agent);
  const host = skillSections.find(({ heading }) => heading === 'Host mechanics')?.body ?? '';
  errors.push(...checkCoordinatorHost(skillPath, skill, host));
  if (agentSections.some(({ heading }) => LEGACY_STEWARD_HEADING_RE.test(heading) || STEWARD_SECTION_SET.has(heading.toLowerCase()))) {
    errors.push(`${agentPath}: must remain a routing index instead of duplicating Steward framework sections`);
  }
  if (skillSections.some(({ heading }) => LEGACY_STEWARD_HEADING_RE.test(heading))) {
    errors.push(`${skillPath}: must use non-sequential framework sections instead of lifecycle phases`);
  }
  errors.push(...checkRequiredSections(skillPath, 'Steward', skillSections, REQUIRED_STEWARD_SECTIONS));
  const context = skillSections.find(({ heading }) => heading === 'Context and capability')?.body;
  errors.push(...checkParentContext(skillPath, context,
    /\bread the parent's `shared-context\.md` before framing slices\b/i, 'framing slices'));
  const productionSection = skillSections.find((section) => section.heading === 'Production commitments');
  if (productionSection && /\bverbatim\s+user\b/i.test(productionSection.body)) {
    errors.push(`${skillPath}: Production commitments must pass Steward's resolved direction rather than verbatim user text`);
  }
  if (productionSection && /\bunconstrained\b/i.test(productionSection.body)) {
    errors.push(`${skillPath}: Production commitments must bound root reads and edits rather than leaving root work unconstrained`);
  }
  const confidence = skillSections.find((section) => section.heading === 'Confidence')?.body.trim();
  if (confidence) {
    if (!prescribes(confidence, SKIP_REWORK_CRITIC_RE) || !/\bcoordinated child\b/i.test(confidence)
      || !/\bparent\b[^.]*\bcombined critic\b[^.]*\bauthoriz\w*\b/i.test(confidence)) {
      errors.push(`${skillPath}: must let a coordinated child defer duplicate review to the parent critic`);
    }
    if (!/\bat most one\s+follow-up critic pass\b/i.test(confidence)
      || /\brerun the critic if deliverables change\b/i.test(confidence)) {
      errors.push(`${skillPath}: Confidence must bound rework-critic reruns rather than looping whenever deliverables change`);
    }
  }

  return errors.concat(checkSupervisionRefs(root, 'Steward',
    { path: skillPath, body: skill, sections: skillSections },
    { path: agentPath, body: agent, sections: agentSections }));
}

export function checkJuniorContract(root) {
  const instructionsPath = 'always-on/copilot-instructions.md';
  const skillPath = 'skills/junior/SKILL.md';
  const agentPath = 'agents/junior.agent.md';
  const paths = [instructionsPath, skillPath, agentPath];
  const errors = paths.filter((path) => !existsSync(join(root, path))).map((path) => `${path}: missing Junior contract`);
  if (errors.length) return errors;
  const [instructions, skill, agent] = paths.map((path) => readContractBody(root, path));
  const skillSections = h2Sections(skill);
  const host = skillSections.find(({ heading }) => heading === 'Host mechanics')?.body ?? '';
  errors.push(...checkCoordinatorHost(skillPath, skill, host));
  if (!prescribes(host, /`?kickoff\.agent`?\s*(?::|=|to\b)\s*`?["']poteto["']/i)) {
    errors.push(`${skillPath}: must route direct execution to a poteto kickoff`);
  }

  const routing = instructions.split(/\r?\n[ \t]*\r?\n/)
    .find((paragraph) => prescribes(paragraph, /\binvoke the\s+`junior`\s+skill\s+with\s+the\s+`?skill`?\s+tool\b/i));
  if (!routing) {
    errors.push(`${instructionsPath}: missing mode routing reference junior`);
  } else {
    if (!prescribes(routing, /\bcoordinate\b[^.!?]*\b(?:workstreams?|steward\s+sessions?)\b/i)) {
      errors.push(`${instructionsPath}: Junior routing must cover workstream or Steward coordination`);
    }
    if (!prescribes(routing.replace(/\bskip\s+junior\s+mode\b/gi, ''), /\b(?:(?:work(?:\s+or\s+act)?|act)\s+(?:as|like)\s+junior|junior\s+mode)\b/i)) {
      errors.push(`${instructionsPath}: Junior routing must cover prose role adoption`);
    }
  }
  const [skillDescription, agentDescription] = [skillPath, agentPath].map((path) =>
    readFileSync(join(root, path), 'utf8').split(/^---\r?$/m, 3)[1]
      ?.match(/^description:[ \t]*([^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*)/m)?.[1].trim().replaceAll('\r\n', '\n'));
  if (!skillDescription || skillDescription !== agentDescription) {
    errors.push(`${agentPath}: description must match ${skillPath}`);
  }
  if (markdownHeadings(agent).some((heading) => SEQUENTIAL_JUNIOR_HEADING_RE.test(heading) || JUNIOR_SECTION_SET.has(heading.toLowerCase()))) {
    errors.push(`${agentPath}: must remain a routing index instead of duplicating Junior framework sections`);
  }
  if (markdownHeadings(skill).some((heading) => SEQUENTIAL_JUNIOR_HEADING_RE.test(heading))) {
    errors.push(`${skillPath}: must use standing responsibilities instead of sequential headings`);
  }

  errors.push(...checkRequiredSections(skillPath, 'Junior', skillSections, REQUIRED_JUNIOR_SECTIONS));
  const coordination = skillSections.find(({ heading }) => heading === 'Workstream coordination');
  if (coordination && /\bverbatim\s+(?:user|upstream)\b/i.test(coordination.body)) {
    errors.push(`${skillPath}: Workstream coordination must pass resolved direction rather than verbatim upstream text`);
  }
  if (coordination?.body.trim()) {
    const sharedTestChildren = /\bwhen(?:ever)?\b[^.!?]*\bchildren\s+(?:coordinate or\s+)?(?:touch|use|share)\s+(?:a\s+)?shared test environments?\b[^.!?]*\b(?:even in sequence|even when [^.!?]*\bsequentially|including sequential children)\b/i;
    if (!prescribes(coordination.body, /\b(?:write|create|require)\s+`[^`\r\n]*\bshared-context\.md`/i, sharedTestChildren)) {
      errors.push(`${skillPath}: Workstream coordination must require shared-context.md for shared test environments even in sequence`);
    }
    const ruleBullets = coordination.body.match(/^[-*][ \t]+[^\r\n]*(?:\r?\n[ \t]+\S[^\r\n]*)*/gm) ?? [];
    const sharedContextRules = [
      ['require exclusive reservations that standing test approval cannot override', [
        /\b(?:(?:list|record)\s+exclusive\s+(?:environment(?: or test resource)?|test resource)\s+reservations?\s+by child|reserve\s+(?:each\s+)?(?:environment(?: or test resource)?|test resource)\s+for one child at a time)\b/i,
        /\bstanding test approval (?:does not|cannot|must not) override another child's active reservation\b/i,
      ]],
      ['grant children standing approval for reversible local or dev tests without repeat ask_user', [
        /\b(?:list|record)\s+reversible\s+(?:local or dev|dev or local)\s+test actions?\s+with standing(?: upstream)? approval\b/i,
        /\bchildren run (?:them|these) without asking again through `ask_user`/i,
      ]],
      ['list hard stops for staging, production, environments outside the test grant, and external publishing', [
        /\b(?:list|record)\s+hard stops\s+for\b(?=[^.!?]*\bstaging\b)(?=[^.!?]*\bproduction\b)(?=[^.!?]*\boutside the (?:active |standing )?test grant\b)(?=[^.!?]*\bexternal publishing\b)/i,
      ]],
    ];
    for (const [rule, patterns] of sharedContextRules) {
      if (!ruleBullets.some((bullet) => patterns.every((pattern) => prescribes(bullet, pattern)))) {
        errors.push(`${skillPath}: Workstream coordination must ${rule}`);
      }
    }
    const rootBypass = /\bbypass\b[^.!?]*\bchild(?:'s|ren's)\b[^.!?]*\b(?:hold|verification failure|(?:missing|denied) authorization)\b[^.!?]*\b(?:from|in) the root\b/i;
    if (!prescribes(coordination.body, new RegExp(`\\b(?:never|do not|must not)\\s+${rootBypass.source}`, 'i'))
      || prescribes(coordination.body, rootBypass)) {
      errors.push(`${skillPath}: Workstream coordination must forbid bypassing a child's hold from the root`);
    }
    if (!prescribes(coordination.body, /\bpass the absolute path to `[^`\r\n]*\bshared-context\.md`[^.]*\bkickoff\b/i)) {
      errors.push(`${skillPath}: must pass the absolute path to shared-context.md in the kickoff`);
    }
    errors.push(...checkParentContext(skillPath, coordination.body,
      /\bread the parent's `shared-context\.md` before planning\b/i, 'planning'));
    if (!prescribes(coordination.body, SKIP_REWORK_CRITIC_RE) || !/\bcombined alignment critic\b/i.test(coordination.body)) {
      errors.push(`${skillPath}: must let child Stewards defer duplicate review to the combined alignment critic`);
    }
  }
  const restraint = skillSections.find(({ heading }) => heading === 'Judgment and restraint');
  if (restraint && /\bunconstrained\b/i.test(restraint.body)) {
    errors.push(`${skillPath}: Judgment and restraint must bound root work`);
  }
  const confidence = skillSections.find(({ heading }) => heading === 'Grounded confidence');
  if (confidence?.body.trim()) {
    if (!prescribes(confidence.body,
      /\b(?:never|do not|must not)\s+(?:report|claim)\b[^.!?]*\b(?:branches|pull requests|PRs)\b[^.!?]*\b(?:until|without)\s+(?:a|the)\s+combined scenario check\s+(?:runs\s+)?on\b[^.!?]*\b(?:integrated revision|cross-repository revisions running together)\b/i,
      /\b(?:verified together|combined readiness)\b/i)) {
      errors.push(`${skillPath}: Grounded confidence must require an integrated check before claiming combined readiness`);
    }
    if (!prescribes(confidence.body, /\brun one\b[^.]*\boutcome critic from `arena cross-judge pool`/i, /`"?poteto"?`/i)) {
      errors.push(`${skillPath}: Grounded confidence must review direct poteto work with arena cross-judge pool`);
    }
    if (/\brerun the critic if deliverables change\b/i.test(confidence.body)) {
      errors.push(`${skillPath}: Grounded confidence must bound alignment-critic reruns`);
    }
  }

  const skillIndex = skillSections.filter(({ heading }) => heading === 'Supervision skills and principles');
  const agentIndex = h2Sections(agent).filter(({ heading }) => heading === 'Supervision and review skills' || heading === 'Principles');
  return errors.concat(checkSupervisionRefs(root, 'Junior',
    { path: skillPath, body: skillIndex.map(({ body }) => body).join('\n'), sections: skillIndex },
    { path: agentPath, body: agentIndex.map(({ body }) => body).join('\n'), sections: agentIndex }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = [...checkBindings(ROOT), ...checkStewardContract(ROOT), ...checkJuniorContract(ROOT)];
  if (errors.length) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } else console.log(`ok: ${REQUIRED_BINDINGS.length} required context bindings, Steward contract, Junior contract`);
}
