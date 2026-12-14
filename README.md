# pstack for GitHub Copilot

pstack helps you coordinate production workstreams around business scenarios and
architectural pillars with `/junior`. use `/steward` to give one session ownership
of an outcome, or `/poteto-mode` to build and verify a bounded engineering task.

[Project overview and quick start](https://doublexmax.github.io/pstack-copilot/)
| [Full guide](./docs/guide/README.md)
| [Junior guide](./docs/guide/12-junior.md)
| [Steward guide](./docs/guide/11-steward.md)

A port of [pstack](https://github.com/cursor/plugins/tree/main/pstack) by
[poteto](https://x.com/poteto) for GitHub Copilot.
55 skills, 23 playbooks, 24 principles, and 6 agents. MIT, same license as upstream.

this port replaces the upstream installation, scheduling, and stacking tools
with Copilot equivalents. it adds [junior](#junior-coordinator),
[steward](#steward-supervisor), and [double](#double-supervisor), created by
[@doublexmax](https://github.com/doublexmax) for `pstack-copilot`. see
[what changed from upstream](#what-changed-from-upstream).

throughput alone ships slop faster. even two clean PRs can break production
where their changes meet. a producer can change what it sends while the
consumer still passes tests against the old payload.

**`junior` is the key layer for production code.** give
[`/junior`](./skills/junior/SKILL.md) your business scenarios and architectural
pillars instead of a step-by-step plan. junior checks what already works before
assigning anything. when separate `steward` worktrees are needed, it records
their interface contracts and test-slot reservations in `shared-context.md`.
junior reviews the changes together and checks the integrated scenarios before
it calls the branches ready.

**`steward` owns a single workstream outcome.** give
[`/steward`](./skills/steward/SKILL.md) a goal that one session can own. steward
gathers context, flags missing inputs or tool limits, and directs
`poteto-worker` slices and `poteto-mode` sessions. it checks the deliverables
against the outcome you agreed on.

**`poteto-mode` is the execution core.**
[`/poteto-mode`](./skills/poteto-mode/SKILL.md) brings 23 playbooks, 24 principles,
and multi-model review panels to engineering tasks. every
[`poteto-worker`](./agents/poteto-worker.agent.md) verifies its slice against the
real artifact.

**`double` checks claims against real artifacts.** run
[`/double`](./skills/double/SKILL.md) inside a worker session, or let steward
attach this [read-only supervisor](#double-supervisor) on long unattended runs.
it checks factual claims and edits to tests or comparators against repository
state and session artifacts, and messages the worker only when primary evidence
refutes a claim.

**copilot gives every role the right frontier model.** every model family has
distinct strengths. out of the box, pstack splits code, speed, and judgment
across frontier lineages and routes cross-vendor critics and verifiers so an
agent does not grade its own work.

fork it. improve it. make it yours. PRs are welcome!

## install

clone it anywhere and register the skills directory globally, so every repo you
open gets them:

```bash
git clone https://github.com/doublexmax/pstack-copilot ~/.copilot/pstack
copilot skill add ~/.copilot/pstack/skills
```

Copy the six agents to install `poteto`, `poteto-worker`, `comment-sicko`, `double`,
`steward`, and `junior`:

```bash
cp ~/.copilot/pstack/agents/*.agent.md ~/.copilot/agents/
```

confirm with `copilot skill list`; the pstack skills appear under
`Custom skills:`. `~/.copilot/agents/` needs no registration.

then turn the mode on by default **and** grant path trust for playbooks:

```bash
node ~/.copilot/pstack/scripts/install-always-on.mjs
```

The installer writes the always-on block and installs and refreshes the six agents
under `~/.copilot/agents/`. It adds `~/.copilot` to `trustedFolders` in `config.json`
and installs the [double](./skills/double/SKILL.md) runtime extension for this clone.
It also installs a `pstack` wrapper that passes `--add-dir ~/.copilot` so headless
runs can read playbooks and model overrides. See [always-on](#always-on) for
uninstall options and the [setup guide](./docs/guide/01-setup.md) to check path trust.

## get started

run [`/setup-pstack`](./skills/setup-pstack/SKILL.md) to choose your models. then
work at the layer your problem calls for:

- **coordinate workstreams with [`/junior`](#junior-coordinator) or `copilot --agent junior`.**
  give junior the production scenarios and architectural pillars that related
  workstreams must share. use the GitHub Copilot App for separate sessions.
- **hand off one outcome with [`/steward`](#steward-supervisor) or `copilot --agent steward`.**
  use steward when one session can clarify scope, direct the workers, and check
  the result against your goal.
- **drive the `poteto-mode` core directly.** describe one bounded engineering
  task, such as a bug fix, refactor, or scoped feature. `poteto-mode` is already
  on after the always-on install, or type `/poteto-mode` explicitly if you
  skipped that step.

delegate context defaults to `always_long`. managed launches require long-context
support for the selected model and tool, and block aliases or unproven support.
[`/setup-pstack`](./skills/setup-pstack/SKILL.md) can switch to `adaptive` or `default`
without rewriting model or effort choices. existing personal policy choices take precedence.
capability and workload declarations are agent assertions, not independent proof. see
[the setup guide](./docs/guide/01-setup.md#configure-delegated-context).

the [Junior guide](./docs/guide/12-junior.md) covers workstream coordination.
the [Steward guide](./docs/guide/11-steward.md) covers single-outcome ownership.
the [full pstack guide](./docs/guide/README.md) walks through setup, prompting,
verification, and overnight runs. out of the box, pstack splits work by model
strength. precisely specified code goes to sol, fast
mechanical code goes to grok, and prose and judgment go to gemini, with a
four-vendor default panel of gemini, sol, grok, and opus. [`/setup-pstack`](./skills/setup-pstack/SKILL.md)
changes any of it.

## junior coordinator

[junior](./agents/junior.agent.md) is a custom addition by
[@doublexmax](https://github.com/doublexmax) for `pstack-copilot`. it is not
available in upstream [cursor/plugins pstack](https://github.com/cursor/plugins/tree/main/pstack).

### run junior

in the GitHub Copilot App, send `/junior` or select the `junior` agent for
separate worktree sessions, cross-repository checkouts, and a shared
`shared-context.md` contract. for one checkout, use `copilot --agent junior`
or `pstack --agent junior` to check current state and delegate bounded tasks.

switch to `/steward` when one session can own the outcome or `/poteto-mode`
for direct execution. send `skip junior` or `skip junior mode` to stand down.

### how junior coordinates production workstreams

- **direction and fundamentals.** describe the user scenarios, the architectural
  pillars that protect them, and where the work must stop. junior keeps your
  brief, its decisions, and the evidence in `overview.md` outside the worktree.
- **judgment and restraint.** junior checks the code and environment before
  assigning work. if the scenarios already pass, it reports the evidence without
  starting a session. one bounded fix goes to `poteto-mode`. one outcome that
  needs a single owner goes to `steward`.
- **workstream coordination.** junior starts separate `steward` worktrees only
  when related tracks need different owners. it records the agreed scenarios,
  architectural pillars, interface schemas, and exclusive test-resource
  reservations in `shared-context.md`. junior resolves questions where the
  workstreams meet within the agreed direction, so you do not have to relay
  decisions between sessions. junior stops at the Git, PR, shared-environment,
  or external-publishing boundary you authorize.
- **grounded confidence.** when multiple stewards coordinate, junior uses one
  combined alignment critic from the `arena cross-judge pool`. it prefers a
  model vendor other than its own and the child stewards'. child stewards may
  skip a duplicate review on a clean first pass if junior authorizes it.
  the combined review can catch a producer sending single-quoted text where
  its consumer expects a JSON object, or one branch undoing another branch's
  cutoff in a shared query.
  junior requires the team to run the accepted revisions together and verify the
  business scenarios before calling the branches ready.
  with one steward, junior leaves the rework critic to steward. for direct
  `poteto` work, junior runs one outcome critic.

### junior examples

coordinate a monitoring and ticket publishing loop in one repository:

```text
/junior Coordinate production monitoring and dry-run ticket publishing in this repo.
Each actionable discrepancy should produce one ticket preview. Other rows should produce none.
The evaluator owns that decision and emits JSON. The publisher previews only rows marked actionable.
Use separate dev test slots. Do not create live tickets or change staging or production.
Verify both tracks together with an actionable row and a row that should be skipped.
```

junior can give each track its own steward worktree and record the payload and
test slots in `shared-context.md`. checking both together catches a
producer that emits an invalid payload or a publisher that previews every row.

check shared behavior before assigning work:

```text
/junior Check that the dashboard and import tool reject the same invalid dates.
The shared validation package owns the date rules.
Check both callers before assigning work. Leave any changes for review.
```

coordinate a feature across repositories:

```text
/junior Coordinate ticket export across the Support Dashboard and Tickets API repositories.
Keep existing export columns and enforce queue permissions in the API.
Verify the download as an allowed user and a denied user. Leave the changes for review.
```

read the [Junior guide](./docs/guide/12-junior.md) for more examples and how to switch layers.

## steward supervisor

[steward](./agents/steward.agent.md) is a custom addition by
[@doublexmax](https://github.com/doublexmax) for `pstack-copilot`, not available in upstream
[`cursor/plugins` `pstack`](https://github.com/cursor/plugins/tree/main/pstack).
`poteto-mode` handles individual engineering tasks. steward owns one workstream
outcome inside one session and directs [`poteto-worker`](./agents/poteto-worker.agent.md)
subagents and `poteto-mode` project sessions to complete it.

### run steward

type [`/steward`](./skills/steward/SKILL.md) in an existing session or start a
session directly at the orchestration layer:

```bash
copilot --agent steward
```

if you installed the `pstack` wrapper, run `pstack --agent steward`.
steward stays active across follow-ups. drop down to direct engineering with
`/poteto-mode`, or stand steward down for the session with `skip steward` or
`skip steward mode`.

### how steward directs poteto-mode

steward holds four standing responsibilities in any order, covering **outcome**,
**context and capability**, **production commitments**, and **confidence**. it
tracks the intended outcome, known facts, open gaps, and active slices in a
session `overview.md` outside the worktree. before committing to costly builds,
it traces repository or domain context, checks host and shell tools, and
surfaces missing inputs or capability trade-offs that would change what gets
built.

instead of writing deliverables or running multi-step sweeps inline, steward
keeps brief discovery reads, options analysis, slice briefs, and acceptance
judgment in the root session while translating your goal into resolved slice
direction across code, docs, designs, scripts, media pipelines, and test suites
for synchronous `poteto-worker` slices, parallel waves across clean seams, or
coordinated `poteto-mode` project sessions. when technical viability or
subjective fit is uncertain, it proves a short sample slice first. when
direction changes, it treats earlier drafts as zero sunk cost.

steward inspects user-visible behavior and deliverables directly rather than
trusting worker self-reports. before returning multi-file or multi-step work, it
verifies scope, numbers, and reader-facing wording against `overview.md`. it
then runs a bounded rework critic from your configured `arena cross-judge pool`.
it skips a duplicate critic only after a clean first pass and only if a
coordinating parent owns the combined critic and authorizes the skip. steward
prefers a vendor family different from both steward and the worker, then
different from the worker, and falls back to the first pool entry if none
differs. on supervised or long unattended runs, it also attaches
[double](#double-supervisor) when `create_session` is available.

### steward examples

start from an open brief in chat, even without a repository open, and hand off
both code and non-repo deliverables:

```text
/steward take it on from here. own the ticket export flow and the support team's walkthrough.
keep the walkthrough outside the repo. flag anything that changes what we can build before you start,
and hand both back for review without publishing.
```

pull up mid-session when an engineering thread drifts into implementation weeds:

```text
/steward review our chat against my goal. check what the current changes prove,
what to cut, and what still needs building. don't edit files yet.
```

pivot in product terms without micromanaging workers:

```text
managers need a printable weekly summary instead of the interactive chart.
keep the verified totals, replace the chart with a one-page pdf, and show me one sample first.
```

read the [Steward guide](./docs/guide/11-steward.md) for the full architecture,
five end-to-end workflows, layer-switching commands, and common pitfalls.

## usage

`poteto-mode` is the core execution engine underneath steward's workers, and the
direct entry point whenever you already have one bounded engineering task. use
[`/poteto-mode`](./skills/poteto-mode/SKILL.md) to pick from twenty-three
playbooks and run the supporting skills as each step needs them.

### just use [`/poteto-mode`](./skills/poteto-mode/SKILL.md)

this skill is the main shortcut for direct engineering execution:

```
/poteto-mode this pr has a subtle bug where the scroll drifts every 750ms even when idle. repro
first, then fix and verify.
```

```
/poteto-mode i'm going to bed. land the stack even if ci flakes. i want everything merged by
morning.
```

<details>
<summary>the twenty-three playbooks</summary>

| playbook | for |
|---|---|
| [investigation](./skills/poteto-mode/playbooks/investigation.md) | a read-only question. how does x work, why was y built this way, are we sure. |
| [bug fix](./skills/poteto-mode/playbooks/bug-fix.md) | reproduce a defect, root-cause it, and fix with runtime evidence. |
| [perf](./skills/poteto-mode/playbooks/perf-issue.md) | trace a measured slowness and improve it against a baseline. |
| [hillclimb](./skills/poteto-mode/playbooks/hillclimb.md) | sustained, scientific improvement of one metric against a target, looping hypotheses with before/after measurement and one commit per accepted win. |
| [runtime forensics](./skills/poteto-mode/playbooks/runtime-forensics.md) | diagnose a live symptom (leak, idle-cpu spin, glitch) from instrumentation. |
| [trace forensics](./skills/poteto-mode/playbooks/trace-forensics.md) | diagnose a captured profiling artifact (cpuprofile, trace, spindump, heap snapshot). |
| [feature](./skills/poteto-mode/playbooks/feature.md) | new or changed behavior, built from a named data shape. |
| [refactoring](./skills/poteto-mode/playbooks/refactoring.md) | a behavior-preserving change to structure or shape. |
| [prototype](./skills/poteto-mode/playbooks/prototype.md) | a throwaway sketch to make a design or behavioral decision cheaply, or to settle an empirical fork by observing it. |
| [visual parity](./skills/poteto-mode/playbooks/visual-parity.md) | pixel-exact ui equivalence between two implementations. |
| [authoring a skill](./skills/poteto-mode/playbooks/authoring-a-skill.md) | writing or editing a SKILL.md. |
| [eval](./skills/poteto-mode/playbooks/eval.md) | test how a skill or prompt change affects agent behavior, blinded. |
| [babysit](./skills/poteto-mode/playbooks/babysit.md) | drive a pr or a stack to merge-ready: conflicts, review threads, ci. |
| [shipping](./skills/poteto-mode/playbooks/shipping.md) | independently verify a green pr chain, then land the contiguous verified run with ado auto-complete. |
| [autonomous run](./skills/poteto-mode/playbooks/autonomous-run.md) | drive a long task to completion without stopping. |
| [orchestrate](./skills/poteto-mode/playbooks/orchestrate.md) | a standing project handed to one coordinator chat: multi-day, many stacked prs, fleets of subagents. |
| [autopilot-full](./skills/poteto-mode/playbooks/autopilot-full.md) | run independent prs to merged with one owner per pr and root verification of each merge-ready head. |
| [autopilot-stack](./skills/poteto-mode/playbooks/autopilot-stack.md) | build and verify one linear ado pr chain for the operator to review and land. |
| [session pickup](./skills/poteto-mode/playbooks/session-pickup.md) | resume or take over a prior agent's in-flight work. |
| [pause safely](./skills/poteto-mode/playbooks/pause-safely.md) | suspend in-flight work cleanly so it can be resumed later. |
| [multi-phase plan](./skills/poteto-mode/playbooks/multi-phase-plan.md) | work that spans phases or stacked PRs. |
| [worktree cleanup](./skills/poteto-mode/playbooks/worktree-cleanup.md) | reclaim disk by pruning merged or abandoned worktrees and stale ios simulators, safety-gated. |
| [opening a pr](./skills/poteto-mode/playbooks/opening-a-pr.md) | the shared tail every other playbook runs: worktree hygiene, commit shaping, and how the pr gets opened. |

</details>



when invoked it:

1. opens a todo list. the first item is reading the inline principles index in the skill.
2. matches your task to a [playbook](./skills/poteto-mode/playbooks/) and copies the steps in verbatim.
3. routes to the other skills as the steps fire.
4. writes unslopped replies framed for the consumer and the maintainer.

the full rules and playbooks live in [`skills/poteto-mode/SKILL.md`](./skills/poteto-mode/SKILL.md).

[`/poteto-mode`](./skills/poteto-mode/SKILL.md) also holds across turns: once entered it stays on for the conversation, applying itself when a playbook matches or the task needs rigor and staying out of the way otherwise. copilot has no host-enforced mode flag, so the skill carries that contract itself. say "new task" to re-match, or say so plainly to opt out. want a session that starts in the mode and never leaves it? launch `copilot --agent poteto`.

[`/poteto-mode`](./skills/poteto-mode/SKILL.md) works extremely well with copilot's autopilot mode. you can let the agent work for many hours without sacrificing rigor.

## skills

[`/poteto-mode`](./skills/poteto-mode/SKILL.md) runs most of these for you when a step needs them (`how`, `why`, `architect`, `arena`, `swarm`, `interrogate`, `unslop`, `no-comments`, `technical-writing`, `tdd`, and the principles). the table below is for when you want one directly:

```
/how do we cancel runs? do we have an n+1 when we look up every run to cancel?
```

```
/interrogate review this pr.
```

<details>
<summary>all skills</summary>

| skill | use it when |
|---|---|
| [`/poteto-mode`](./skills/poteto-mode/SKILL.md) | default entry point for any non-trivial task. |
| [`/how`](./skills/how/SKILL.md) | you want a walkthrough of how a subsystem works. |
| [`/why`](./skills/why/SKILL.md) | you want to know why something was built this way. discovers available MCPs at run time and queries each evidence category in parallel (source control, issue tracker, long-form docs, real-time chat, infra observability, error tracking, analytics warehouse). |
| [`/recall`](./skills/recall/SKILL.md) | you're starting or resuming work and want your recent context on a topic rebuilt from your own chat history and the shared record, handed back as a tight current-state brief. |
| [`/blast-radius`](./skills/blast-radius/SKILL.md) | you have a small-looking change and want to know what else it could break, with the one fact it's safe because of proven by running code, not asserted. |
| [`/architect`](./skills/architect/SKILL.md) | you're about to write code that crosses a function boundary and want the caller's usage, types, and module shape settled first. |
| [`/arena`](./skills/arena/SKILL.md) | you want N parallel attempts at the same thing, then to grab the best parts of each. |
| [`/swarm`](./skills/swarm/SKILL.md) | you want N parallel workers across different slices or races, then one aggregated report. |
| [`/interrogate`](./skills/interrogate/SKILL.md) | you have a diff and want several different models to try to break it, including a strict code-quality lens. |
| [`/automate-me`](./skills/automate-me/SKILL.md) | you want your own `-mode` skill, drafted from how you've actually worked. |
| [`/make-bot-ui`](./skills/make-bot-ui/SKILL.md) | you want a page or dashboard whose buttons wake a bot over a webhook, including the sender-key handoff and Tailscale. copilot has no webhook trigger, so the user brings the endpoint. |
| [`/setup-pstack`](./skills/setup-pstack/SKILL.md) | you want to pick which models pstack uses per role. detects your models and writes a config rule. |
| [`/reflect`](./skills/reflect/SKILL.md) | a long task landed and you want the recipe captured as a skill edit. |
| [`/correct`](./skills/correct/SKILL.md) | you keep correcting agents for the same mistakes. mines history for mistake classes, fixes each at the highest level that works (architecture, then types, lint, and ci, then tests, with docs last), and keeps a table pairing each rule with what enforces it. |
| [`/teach`](./skills/teach/SKILL.md) | you want to actually understand a change or subsystem, not just have it summarized. runs how + why and weaves one plain explanation, built up diagram by diagram. |
| [`/tdd`](./skills/tdd/SKILL.md) | you're fixing a bug and there's a cheap local test path. write the failing test first, then the fix. |
| [`/benchmark-checklist`](./skills/benchmark-checklist/SKILL.md) | you ran a benchmark or measured a speedup or regression. vets the number (limiter, tuning, errors, repeat runs, end-to-end relevance) before you report or act on it. |
| [`/no-comments`](./skills/no-comments/SKILL.md) | strip comments before review; spawns Comment Sicko, fixes accepted findings, offers encodings for claimed constraints. |
| [`/typescript-best-practices`](./skills/typescript-best-practices/SKILL.md) | you're reading or editing typescript. grounds the type-system-discipline principle in syntax. |
| [`/figure-it-out`](./skills/figure-it-out/SKILL.md) | no bundled playbook fits. designs a rigorous, auditable playbook for the task. |
| [`/show-me-your-work`](./skills/show-me-your-work/SKILL.md) | you want a reviewable decision trail. logs decisions to a tsv you can commit. |
| [`/double`](./skills/double/SKILL.md) | you want an independent supervisor session to check factual claims and test edits against real session artifacts, preferring a different model vendor family from your configured pool. custom to `pstack-copilot` by [@doublexmax](https://github.com/doublexmax), not in upstream pstack. |
| [`/steward`](./skills/steward/SKILL.md) | you want a manual alignment manager with standing responsibilities for outcome, context and capability, production commitments, and confidence. it gathers relevant context and reports gaps or capability limits early. it bounds worker production across repo and non-repo work and runs a pre-handback rework critic from your configured `arena cross-judge pool`, preferring a different model vendor family. custom to `pstack-copilot` by [@doublexmax](https://github.com/doublexmax), not in upstream pstack. |
| [`/junior`](./skills/junior/SKILL.md) | related workstreams need to meet the same business scenarios and architectural pillars. junior coordinates their owners through `shared-context.md` and runs one combined alignment review from a cross-vendor critic pool. custom to `pstack-copilot` by [@doublexmax](https://github.com/doublexmax), not in upstream pstack. |
| [`/create-verification-skill`](./skills/create-verification-skill/SKILL.md) | your project has no scripted way to prove app behavior. generates a project-local verify skill with a feature map, for any language or platform. |
| [`/maintain-verification-skill`](./skills/maintain-verification-skill/SKILL.md) | your verify skill's feature map has drifted from the app. source wave + one live pass, at most one PR of proven corrections. |
| [`/unslop`](./skills/unslop/SKILL.md) | you're cleaning up writing or a code diff. prose path removes AI tells; code path is the old deslop pass. |
| [`/bro`](./skills/bro/SKILL.md) | you want the last message restated in plain human language, no jargon. |
| [`/technical-writing`](./skills/technical-writing/SKILL.md) | layered doc standard (Diátaxis + Google developer style + STE + Global English) for docs, RFCs, readmes, PR descriptions, commit messages. |

</details>



### examples

mostly i type [`/poteto-mode`](./skills/poteto-mode/SKILL.md) at the start of a task and let it route to a playbook. the other skills fire as the steps need them. a few i reach for directly.


<details>
<summary>all the examples</summary>

```
bug fix:           /poteto-mode this pr has a subtle bug where the scroll drifts every 750ms even
                   when idle. repro first, then fix and verify.
perf:              /poteto-mode a big list takes a second or two to load even though we virtualize.
                   run a cpu trace and tell me why.
feature:           /poteto-mode build a small feature behind a feature flag. verify it really works.
prototype:         /poteto-mode build two prototypes of the markdown renderer so we can compare.
                   spawn an agent for each.
multi-phase:       /poteto-mode open source these skills as a plugin. nothing internal leaks, work
                   in a temp dir, show me the dependency graph first.
overnight run:     /poteto-mode i'm going to bed. land the stack even if ci flakes. i want
                   everything merged by morning.
babysit:           /poteto-mode check on pr 123. anything outstanding?
visual parity:     /poteto-mode the row spacing is too tall when this flag is on. the second image
                   is correct. repro and fix until it matches.
figure it out:     /poteto-mode i'm stepping away. migrate every caller from the synchronous store
                   to the new async one, keeping behavior identical. i want to trust it was done
                   right when i'm back.
how:               /how do we cancel runs? do we have an n+1 when we look up every run to cancel?
why:               /why is this feature flag not on yet?
architect:         design this instrumentation to be high signal with no false positives. /architect
                   this first.
arena:             /arena take my prompt to the arena verbatim. i want to compare their proposals
                   with yours.
swarm:             /swarm check every package under packages/ against its check.sh. one worker per
                   package. one report.
interrogate:       /interrogate review this pr.
tdd:               /tdd implement
unslop:            can we unslop and tighten the new changes?
reflect:           /reflect that took too long. capture what we learned so the next run doesn't
                   repeat it.
correct:           /correct
show-me-your-work: /show-me-your-work keep a decision trail i can review when i'm back.
steward:           /steward own this end to end and keep the team aligned with the outcome we discussed.
junior:            /junior Coordinate ticket export across the dashboard and API repositories.
                   Keep queue permissions in the API and verify the download through the dashboard.
automate-me:       /automate-me
```

</details>

## the `poteto-worker` and Comment Sicko subagents

pstack also ships a subagent that runs my style end to end. spawn it from a parent agent via [`agent_type: "poteto-worker"`](./agents/poteto-worker.agent.md). it reads `poteto-mode` in full, including its inline principles index, before doing any work. substituting `general-purpose` skips that read and drifts.

[`/poteto-mode`](./skills/poteto-mode/SKILL.md) and [`agent_type: "poteto-worker"`](./agents/poteto-worker.agent.md) route through the same wrapper.

pstack also ships [Comment Sicko](./agents/comment-sicko.agent.md), a read-only comment reviewer available as `agent_type: "comment-sicko"`. usually invoke it through [`/no-comments`](./skills/no-comments/SKILL.md), not directly.

## double supervisor

[double](./agents/double.agent.md) is a custom addition by
[@doublexmax](https://github.com/doublexmax) for `pstack-copilot`.
it is not available in upstream
[`cursor/plugins` `pstack`](https://github.com/cursor/plugins/tree/main/pstack).
double checks factual claims and test or comparator edits against real repository
state and session artifacts. it is a read-only supervisor. it never writes the
worker's code or prescribes fixes.

double messages the worker only when primary evidence refutes a claim.
it stays silent on verified and unverified claims. silence is not approval.

### attach double

run [`/double`](./skills/double/SKILL.md) inside the worker session, not a separate chat:

```
/double
```

look for the nested `Double: <worker name>` verifier session. long unattended tasks
in [`/poteto-mode`](./skills/poteto-mode/SKILL.md) attach double automatically.

double selects from your configured `double verifier` pool. it prefers a model
with a different vendor family from the worker. it falls back to the first pool
entry if none differs.

double needs python, with `python` on your `PATH`. a local python watcher waits
at zero model tokens. the runtime extension at
`~/.copilot/extensions/double/extension.mjs` wakes an idle double session when the
worker resumes. verification turns spend model tokens.
the [always-on installer](./scripts/install-always-on.mjs) installs the extension.

## principles

twenty-four short skills, one principle each. `poteto-mode` indexes them inline and reads that index at task start. the standalone files are there so other skills can reference a principle by name, and so the index can point at the full rule for each.

<details>
<summary>all twenty-four principles</summary>

| principle | group | rule |
|---|---|---|
| [laziness-protocol](./skills/principle-laziness-protocol/SKILL.md) | core | Bias toward deletion and the smallest change that solves the problem. |
| [foundational-thinking](./skills/principle-foundational-thinking/SKILL.md) | core | Apply before writing logic: choosing core types and data structures, sequencing scaffold-vs-feature work, asking what concurrent actors share. Get the data structures right so downstream code becomes obvious. |
| [redesign-from-first-principles](./skills/principle-redesign-from-first-principles/SKILL.md) | core | Redesign as if the requirement had been a foundational assumption from day one, instead of bolting it on. |
| [attack-the-premise](./skills/principle-attack-the-premise/SKILL.md) | core | Apply when two or more fixes that share one premise have failed the same gate. Take a census of which actors hold the imbalance before the next fix, then question the premise instead of writing another fix that assumes it. |
| [subtract-before-you-add](./skills/principle-subtract-before-you-add/SKILL.md) | core | Remove dead weight, redundant validators, and stub references first, then build on the simpler base. |
| [minimize-reader-load](./skills/principle-minimize-reader-load/SKILL.md) | core | Count layers between question and answer, and hidden state in the reader's head; collapse one-caller wrappers and shrink mutable scope. |
| [outcome-oriented-execution](./skills/principle-outcome-oriented-execution/SKILL.md) | core | Apply during planned rewrites and migrations with explicit phase boundaries. Converge on the target architecture; don't preserve smooth intermediate states with throwaway compatibility code. |
| [experience-first](./skills/principle-experience-first/SKILL.md) | core | Choose user delight over implementation convenience; ship fewer polished features over more rough ones. |
| [exhaust-the-design-space](./skills/principle-exhaust-the-design-space/SKILL.md) | core | Build 2-3 competing prototypes and compare side by side before committing. |
| [build-the-lever](./skills/principle-build-the-lever/SKILL.md) | core | Apply to any non-trivial work, not just bulk work: edits, migrations, analyses, checks. Build the tool that does it or proves it (codemod, script, generator, or a skill your subagents follow) instead of working by hand. The tool is the artifact a reviewer can rerun. |
| [model-the-domain](./skills/principle-model-the-domain/SKILL.md) | architecture | Encode the domain in a structure instead of scattered conditionals. |
| [boundary-discipline](./skills/principle-boundary-discipline/SKILL.md) | architecture | Concentrate guards at system boundaries (CLI, config, network, external APIs); trust internal types and keep business logic in pure functions. |
| [type-system-discipline](./skills/principle-type-system-discipline/SKILL.md) | architecture | Make illegal states unrepresentable, brand semantic primitives, parse external data at boundaries, refuse to lie to the compiler, exhaust variants, derive from authoritative schemas. |
| [make-operations-idempotent](./skills/principle-make-operations-idempotent/SKILL.md) | architecture | Converge to the same end state regardless of partial prior runs. |
| [migrate-callers-then-delete-legacy-apis](./skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md) | architecture | Migrate callers and delete the old API in the same wave instead of preserving compatibility layers. |
| [separate-before-serializing-shared-state](./skills/principle-separate-before-serializing-shared-state/SKILL.md) | architecture | Eliminate the sharing first; serialize structurally only when one shared writer is a real invariant. |
| [prove-it-works](./skills/principle-prove-it-works/SKILL.md) | verification | Apply after completing a task, before declaring done. Verify against the real artifact (run the feature, read the actual value, inspect the diff), not a proxy, self-report, or 'it compiles.'. |
| [fix-root-causes](./skills/principle-fix-root-causes/SKILL.md) | verification | Trace each symptom to its root cause and fix it there; reproduce first, ask why until you reach it, resist nil-check guards that silence crashes. |
| [sequence-verifiable-units](./skills/principle-sequence-verifiable-units/SKILL.md) | verification | Apply to multi-step work (sweeps, migrations, runs of similar edits) and to how you stack commits and PRs. Break work into small units that each end in a verifiable state, check each before the next, and order delivery so the sequence proves itself to a reviewer. |
| [test-behavior-not-implementation](./skills/principle-test-behavior-not-implementation/SKILL.md) | verification | Apply when you write, change, or keep a test. Call the code the way its users do and assert the result they observe against a literal expected value. If the test would still pass when every imported function returns undefined, rewrite the assertion or delete the test. |
| [explain-the-number](./skills/principle-explain-the-number/SKILL.md) | verification | Apply before you trust, report, or act on a number you measured: a speedup, a regression, a throughput, a latency, or an eval result. Find what limits it, and rule out that it measured something other than the work you think. |
| [guard-the-context-window](./skills/principle-guard-the-context-window/SKILL.md) | delegation | Route bulk to subagents; keep summaries in the main thread, not raw payloads. |
| [never-block-on-the-human](./skills/principle-never-block-on-the-human/SKILL.md) | delegation | Proceed, present the result, let the human course-correct after the fact; reserve confirmation for irreversible actions. |
| [encode-lessons-in-structure](./skills/principle-encode-lessons-in-structure/SKILL.md) | meta | Encode the rule as a lint, metadata flag, runtime check, or script instead of more text. |

</details>

## not shipped here

a few things `poteto-mode` references but doesn't bundle:

this fork resolves the upstream plugin dependencies rather than pointing at them:

- `deslop` is the **Code** section of [`/unslop`](./skills/unslop/SKILL.md). there is no separate deslop skill; `deslop`, `deslop it`, and "clean the diff" all run that path.
- [`/create-skill`](./skills/create-skill/SKILL.md) is authored here, because copilot has no built-in equivalent.
- `/babysit` is the [babysit playbook](./skills/poteto-mode/playbooks/babysit.md), which is the only babysit in this fork.

still genuinely absent as bundled host tools: `control-cli` and `control-ui` from cursor-team-kit. playbooks do not depend on those names. they drive the project's `.github/skills/verify-*` skill, generate one with [`/create-verification-skill`](./skills/create-verification-skill/SKILL.md) when missing, or use the repo's own harness (Playwright, PTY, curl, the built binary). hand the operator the wheel only after stating why no harness can reach the target.

## why are there no planning skills?

copilot already has a great plan mode which works great with pstack. but personally, i don't believe in planning. the best spec is code. if you do want to make a plan, [`/poteto-mode`](./skills/poteto-mode/SKILL.md) covers it, but it's not a default. 

## make it yours

`poteto-mode` is my style. you may not want exactly that.

type [`/automate-me`](./skills/automate-me/SKILL.md). it mines your recent transcripts, drafts a `<your-name>-mode` skill from how you've actually worked, and routes through pstack underneath. you keep pstack as the base and end up with your own routing skill alongside `poteto-mode`.

models are configurable too. type [`/setup-pstack`](./skills/setup-pstack/SKILL.md). it detects the models you have access to and writes `~/.copilot/pstack-models.md`, a small override file mapping each role (code, judgment, the review panels) to a model. the context resolver reads it and falls back to checked-in defaults when a line is absent, so you override only what you want.

an override file written before this sync pins the old default models. delete those role lines, or delete the file, then run [`/setup-pstack`](./skills/setup-pstack/SKILL.md) again. a rerun keeps any role whose model differs from the default.

## automations

pstack also ships a dormant [benny workflow pack](./automations/benny/). benny triages incoming issue reports, then reproduces and fixes confirmed bugs with real ui evidence. its files are read by path and are not registered skills.

to set it up, point the agent at [`FOR_AGENTS.md`](./automations/benny/FOR_AGENTS.md). setup copies the pack into the target repository under `.github/automations/benny/` and keeps user configuration outside the copied pack. no per-repo registration is needed, since pstack is registered globally. the two automations run as scheduled copilot workflows created with `save_workflow`, and the intake defaults to azure devops work items.

## always-on

upstream cursor makes the mode sticky with `mode: true` in the skill frontmatter.
copilot ignores that key, so the port carries the same behaviour a different way.

```bash
node scripts/install-always-on.mjs
```

the installer manages six user-scoped changes:

1. a managed block in `~/.copilot/copilot-instructions.md`. copilot loads that
   file into the **system prompt** of every session, in every directory, git or
   not. the block is a short router. it names when the mode applies and tells
   the agent to invoke the [`poteto-mode`](./skills/poteto-mode/SKILL.md) skill
   by name, so a trivial question doesn't drag two hundred lines of playbook
   into context. invoking by name matters: a block that pointed at an absolute
   path under `~/.copilot` would be denied the read, while the skill tool loads
   the same file with no permission at all.
2. the six managed agents (`poteto`, `poteto-worker`, `comment-sicko`, `double`,
   `steward`, and `junior`) under `~/.copilot/agents/`, refreshing earlier pstack copies
   while preserving unrelated custom agents.
3. `~/.copilot` in `config.json` `trustedFolders`, so the host treats that tree
   as trusted without wiping folders you already listed.
4. a `pstack` CLI wrapper (`~/.copilot/bin/*` plus a marked profile/rc block)
   that runs `copilot --add-dir ~/.copilot ...`. playbooks, references, and
   `pstack-models.md` are normal disk reads. without that grant, non-interactive
   sessions fail the read and used to invent upstream behavior from memory. the
   mode skill now **stops** on a denied playbook read instead.
5. `~/.copilot/hooks/pstack-context.json` binds pstack-managed launches to the
   canonical context resolver. it uses direct Node execution, not a shell.
   ordinary unmanaged delegates stay unchanged. decisions have machine-readable
   records, and `skip poteto mode` opts the session out of routing too when hooks
   are enabled.
6. `~/.copilot/extensions/double/extension.mjs` activates an idle double child
   when a supervised worker resumes. the installer binds the extension to this clone.

three properties worth knowing:

- it is user-scoped, so a fresh `git clone` you open tomorrow already has it.
- the always-on block rides in the system prompt, which is re-sent with every
  model request, so a long autopilot run cannot lose the mode to context
  compaction.
- it is idempotent, and each write only touches its own markers or the
  `~/.copilot` trust entry. anything else you keep survives.

`--dry-run` shows the change without writing. `--uninstall` removes the managed
instructions, managed agents, hooks, double runtime extension, trust entry, and wrappers, not your context, model policy, or unrelated custom agents.
`--skip-shell` leaves profiles and shims alone. `--skip-trust` leaves `config.json`
unchanged, including JSONC comments. `COPILOT_HOME` isolates the target directory.
`--hooks skip` leaves existing hooks and the double runtime extension unchanged while refreshing the other integration.
`--hooks remove` removes only the owned hook config, copied hook entry, and double runtime extension.
the default installer or `--hooks install` enables them again.
`--uninstall` cannot be combined with `--hooks`.
On Windows, the installer asks PowerShell for `$PROFILE.CurrentUserCurrentHost`
instead of assuming where Documents is located. It prefers `pwsh.exe` and uses
`powershell.exe` only when `pwsh.exe` is not installed. This targets one edition,
not every installed PowerShell edition. Set `PSTACK_PROFILE_PATH` to select an
explicit profile instead. Profile discovery failures stop the installer rather
than falling back to a guessed path.
`skip poteto mode`
stands the mode down for a session without changing your preferences.
without native hooks, that command does not update the durable opt-out marker.

hook timeouts and disabled hooks can bypass native routing. callers also copy
the resolver's explicit tier. this never changes an already-running parent's
window or per-agent defaults. [context routing](./skills/context-routing/SKILL.md)
defines the launch contract and its limits.

the always-on source text lives at
[`always-on/copilot-instructions.md`](./always-on/copilot-instructions.md).
edit that and re-run the installer to change what every session sees. a session
assembles its system prompt at startup, so an edit reaches new sessions, not
ones already running.

## checking the port

```bash
node scripts/check-copilot-port.mjs
node scripts/check-upstream-sync.mjs
node scripts/check-upstream-sync.mjs --upstream <cursor/plugins checkout>
```

one zero-dependency script guards the things that silently break a copilot skill. it fails when a `name` doesn't match its folder (the skill then registers under the wrong slash command), when a `description` is missing or past copilot's 1024-character load limit, when frontmatter carries a key copilot ignores, when a relative link in the docs or skills doesn't resolve, and when prose still names a tool from another agent runtime.

a second script guards the port against its source. [`scripts/upstream-sync.manifest.tsv`](./scripts/upstream-sync.manifest.tsv) has one row per upstream file, pinned by commit and by content hash, and marked `identical`, `adapted`, or `excluded` with a reason. the gate fails on a source file that changed upstream, a source file that appeared or disappeared, an import edited in place, and an adaptation that drifted from its reviewed hash. without `--upstream` it does the local half, no clone needed. [`docs/upstream-sync.md`](./docs/upstream-sync.md) is the source of record, including the pin, the host adaptations, and how to update the manifest after an upstream bump.

there is no CI gate. this org disables hosted runners and the repo has no self-hosted ones, so a workflow here would fail on every PR without ever running the script. enforcement lives in the authoring path instead. the **create-skill** procedure and the **authoring-a-skill** playbook both name this command as a required step, which is the path an agent actually takes through this repo. run it yourself before you open a PR.

## what changed from upstream

### port adaptations

| upstream (cursor plugin) | here |
| --- | --- |
| `.cursor-plugin/plugin.json`, `/add-plugin` | a `skillDirectories` entry in `~/.copilot/settings.json` |
| project-scoped plugin install | global; every repo you open gets the skills |
| `mode: true` sticky frontmatter | a managed block in `~/.copilot/copilot-instructions.md`, plus `trustedFolders` and a `pstack --add-dir` wrapper, installed by [`install-always-on.mjs`](./scripts/install-always-on.mjs) |
| `AGENTS.md` subagent contract | `.agent.md` files spawned through the `task` tool |
| `AskQuestion` tool | the `ask_user` tool |
| one model slug per role | `model` plus `reasoning_effort`, two fields |
| three-vendor panel (opus 5.5 / sol / grok) | a fourth seat, `gemini-4-argon`, so the panels read four lineages |
| graphite (`gt`) stacking and github PR review flows | github PR tools on github repos; `az repos` PR chains and the ado mcp on azure devops repos |
| event-triggered automations | scheduled copilot workflows via `save_workflow` |
| slack intake for benny | intake adapter, defaults to ado work items |
| separate `deslop` skill | Code path inside [`/unslop`](./skills/unslop/SKILL.md) |
| bundled `create-skill` | authored here; copilot ships no equivalent |
| `control-cli` / `control-ui` | project `verify-*` skills + [`/create-verification-skill`](./skills/create-verification-skill/SKILL.md) |

`control-cli` and `control-ui` are not bundled. verification goes through a
project verify skill or a generated one, not an operator-drive default.

### custom additions

[@doublexmax](https://github.com/doublexmax) created
[double](./agents/double.agent.md), [`/double`](./skills/double/SKILL.md),
[steward](./agents/steward.agent.md), [`/steward`](./skills/steward/SKILL.md),
[junior](./agents/junior.agent.md), and [`/junior`](./skills/junior/SKILL.md)
for `pstack-copilot`. They are custom additions, not available in upstream
[`cursor/plugins` `pstack`](https://github.com/cursor/plugins/tree/main/pstack).
See the [local-only files](./docs/upstream-sync.md#local-only-files) for this port's additions.

## license

MIT
