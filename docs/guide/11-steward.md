# Work above `/poteto-mode` with `/steward`

[`/poteto-mode`](./02-poteto-mode.md) is pstack's core execution engine. Give it a bounded
engineering task, and it picks a playbook, applies the engineering principles, and verifies
the result against the real artifact. Every [`poteto-worker`](../../agents/poteto-worker.agent.md)
runs that same contract on its delegated slice.

Clean code can pass every test and still solve the wrong problem. Use
[`/steward`](../../skills/steward/SKILL.md) when one session can own the outcome. Steward
researches missing context, checks available tools, and directs `poteto-worker` subagents
and `poteto-mode` project sessions. That can mean code and tests in a worktree alongside
a design, document, script, or media file outside it.

## Choose the right layer

| | `/poteto-mode` | `/steward` |
| --- | --- | --- |
| What you bring | A bounded task with a result you can check. | An outcome that may need more discovery, several slices, or different deliverables. |
| What the session owns | The engineering task and its playbook. | The intended outcome and the team that produces the deliverables. |
| What you get back | A fix, feature, refactor, or investigation with evidence. | A checked set of deliverables, in or outside a repository. |
| What it checks | The actual behavior or artifact for that task. | The fit with your goal and the quality of the combined result. It also calls for independent checks. |
| How you switch | Enter with `/poteto-mode`. Stand it down with `skip poteto mode`. | Enter with `/steward`. Switch to `/poteto-mode` or stand Steward down with `skip steward`. |

## How Steward works

```mermaid
flowchart TD
	U["Your goal, constraints, or new direction"] --> S["Steward owns the outcome"]
	S -->|Ask when a missing decision changes the build| U
	S -->|Brief for each slice| W["poteto-mode in workers and project sessions"]
	W -->|Deliverables and evidence| C["Steward checks the result against your goal"]
	C -->|Needs revision| S
	C -->|Meets the goal| H["Hand back within your permissions"]
```

Steward keeps `<session_dir>/files/overview.md` outside the worktree as its working
ledger. It records your exact words and decisions alongside its interpreted outcome, labeled
inferences, known facts, open gaps, current slices, and evidence or limits, anchoring to
any shared project context when goals span sessions. When the host offers `open_canvas`,
Steward uses it to refresh the view.

The next four responsibilities stay active throughout the run. If new evidence changes the
goal during verification, Steward revisits the outcome and updates the worker briefs. It
tracks concrete slices and open questions in a todo list rather than using the
responsibilities as phases.

### Outcome

Steward preserves your exact words and decisions in `overview.md` while separating its
interpreted outcome, labeled inferences, and proposed scope changes. It checks the result
against the lived experience you want, who it's for, and what you ruled out, rejecting
high-friction workarounds that satisfy literal wording while shifting burden onto you unless
you accept that trade-off. When your direction or the evidence changes, Steward keeps only
the work that still fits. Time spent on earlier code or drafts does not justify keeping them.

### Context and capability

For repository work, Steward traces what the code does now. For open work, it checks the
domain, product details, references, and the public work of any creators you name, settling
observable unknowns with direct checks or cheap probes first. It checks available host tools
such as the browser, `image_generation`, and MCP servers as well as local shell tools before
turning to external dependencies.

If a coordinating parent supplies a path to `shared-context.md`, Steward reads it before
framing slices. The parent's pillars, contracts, and resource reservations bind the work.
Steward never edits that file.

If a missing reference, conflicting fact, or tool limit would change the build, format,
or quality you can get, Steward finishes discovery before it starts production. It updates
`overview.md` and presents its findings and viable options that preserve your goal rather
than process overhead or premature abandonment. It recommends a path before assigning work.
Once direction, medium, and environment scope are affirmed, Steward carries reversible
operational steps inside isolated local or authorized test environments straight through
without extra permission prompts, including test-resource setup or grants, disposable test
resets, and requeueing stuck or cancelled runs.

### Production commitments

When entering Steward mid-session, Steward drops direct-execution habits from earlier turns
and moves remaining execution into bounded worker slices. Steward keeps brief discovery
reads, option comparisons, `overview.md`, slice briefs, host-only asset plates, final output
inspection, accepted git steps, and at most a single trivial one-line touch-up in its own
session. Workers create and revise deliverables, iterative fixes, and multi-step operational
or query sweeps. Steward translates your goal into resolved slice direction rather than
passing raw user text for workers to interpret, and leaves tactical design and implementation
choices to the worker unless a verified interface or constraint binds them. Steward does not
invoke `poteto-mode` or `figure-it-out` in its own session.

- For dependent work, Steward starts fresh `poteto-worker` slices one at a time. When `task`
  exposes `mode`, it uses `mode: "sync"` for these slices. Fresh slices share files on disk
  rather than waiting on `write_agent`, which can time out on non-interactive hosts.
  If fidelity, subjective fit, or technical viability carries real uncertainty, Steward runs
  a short synchronous proof sample and inspects the output before the full build.
- For independent slices with separate owners and no shared writes, Steward starts workers
  in one parallel wave. It uses `mode: "background"` when `task` supports it. Steward waits
  for the completion notices before calling `read_agent`.
- For long external builds, pipelines, or jobs, Steward never sleeps or polls in a shell and
  never attaches short-interval `save_session_automation` ticks to the root session. It uses
  a background watcher or coordinated child session that reports back on completion, failure,
  or stall, or schedules a dedicated child or coarse check of at least 30 minutes and clears
  it once the run settles.
- From a chat without a repository, Steward uses `create_session` when a worker needs
  repository access or its own branch or PR. It starts a `poteto-mode` project session
  with `coordinate_with_creator: true`, `kickoff.mode: "interactive"`, and
  `notify_on_idle: "once"` for error notices and one idle notice. Children send explicit
  handoffs, questions, and blockers through `send_session_message`. Steward sends briefs
  through the same tool and omits `source_user_message` unless relaying an explicit user
  restriction or permission.
  It inspects changes with `get_changes_overview`. Deliverables that need no checkout can
  go to `poteto-worker`.

As a coordinated child of [`/junior`](./12-junior.md), Steward sends clarifying questions
and proposals outside the agreed scope to Junior with `send_session_message` instead
of opening an isolated `ask_user` prompt. Junior coordinates decisions that affect more
than one session. In the App, start Steward in `interactive` mode when coordinating
multiple sessions and waiting across turns for handoffs or scheduled checks.
If you start in `autopilot`, expect continuation nudges until those handoffs or checks settle.

Before each managed delegate or session kickoff, Steward invokes
[context routing](../../skills/context-routing/SKILL.md). It copies the resolver's literal
launch arguments and `PSTACK_CONTEXT_V1` declaration. Worker slices use the role that fits
the work, such as `feature, refactoring`, `bug-fix`, `perf-issue`, `hillclimb`, or
`hardest tasks`. Read-only scouts, background run watchers, and non-repository judgment or
prose passes use `how explorer` or `judgment and prose`. Their briefs forbid file writes,
`poteto-mode`, playbooks, and nested subagents.

### Confidence

Steward exercises user-visible behavior and inspects the deliverables and live state itself
before reporting completion or status. It runs the flow, opens the PDF, or compares the
exported data with the expected output. It separates what it verified from worker reports
and gaps in the evidence.

When `create_session` is available, Steward attaches [Double](../../skills/double/SKILL.md)
if you request supervision or leave a long run unattended. Double uses the `double verifier`
role. It checks factual claims and edits to tests or comparators against repository state
and session artifacts. It contacts the worker only when evidence refutes a claim. Double
neither writes code nor prescribes fixes.

Before returning multi-file or multi-step work, Steward always checks scope fit,
numbers and denominators, and plain wording free of coded shorthand against `overview.md`.
It does this even when its parent owns the combined critic.

A coordinated Steward may skip its rework critic only when the parent authorizes it and
local verification passes on the first attempt without finding risk outside the shared
interface. The final `send_session_message` handoff says the parent's combined critic will
review the work and includes the commit SHA or diff summary, verification evidence, and
the child's `<session_dir>/files/overview.md` path. Steward runs its own critic when it
works alone, needs substantive rework, or finds risk outside the shared interface.

When local review is needed, Steward runs one single-pass, read-only `general-purpose`
rework critic. The critic uses `arena cross-judge pool`. Steward prefers a model vendor
family different from both Steward and the worker, then one different from the worker,
then `--member 0`.

Steward asks the critic both whether Steward's direction drifted from or diluted your intent
and what practical experience friction would make you send the result back. It shares your
exact words and constraints, `overview.md`, and the deliverables with inspection evidence.
For repository work, Steward includes the cumulative merge-base diff, `git status --short`,
and untracked files. Steward batches material intent, factual, denominator, or experience
defects into one worker revision and runs at most one follow-up critic pass when substantive
behavior, structure, or facts change, dismissing pure framing or copy-editing nitpicks rather
than looping repeated critic passes.

## Examples

### Start a new build at the Steward layer

Start a session from the terminal:

```bash
copilot --agent steward
```

If you installed the `pstack` wrapper from the [setup guide](./01-setup.md), you can use it instead:

```bash
pstack --agent steward
```

In an existing chat, enter Steward with:

```text
/steward
```

Then describe what the user needs to do, what stays out of scope, and how you'll check the result:

```text
Own the first version of CSV export. A support lead should be able to export one week's tickets without reading a manual.
Keep billing and permissions unchanged. Show the flow with a sample account and check the downloaded rows.
Leave the result in a local worktree for review.
```

Steward checks the app's current behavior, then assigns the work needed for the flow and its verification.

### Shape an outcome in chat, then hand it off

Start without a repository. Talk through who needs the work, what they need to do, and what you won't build. Once you're ready to hand it over, name the Copilot project and the deliverable that stays outside it:

```text
/steward take it on from here. Use our discussion as the brief for the Support Dashboard project.
Build saved filters in the dashboard and write a one-page training guide outside the repo.
Show me that a saved filter survives reload. Give me the guide as a separate file. Don't publish either.
```

Steward briefs a `poteto-mode` project session for the dashboard. It can assign the guide to a `poteto-worker` without another repository session. Steward checks both against the workflow you agreed on.

### Check alignment without editing files

Switch to Steward in an engineering session if you need to compare the work to the original goal:

```text
/steward review our chat against my goal. Check the current changes and what they actually prove.
Show what meets the goal, what to drop, and what still needs building. Don't edit files or start implementation.
```

Steward checks the work and proposes a revised roadmap. When that roadmap matches what you want, tell Steward to carry it out:

```text
good, complete this in steward
```

### Change direction mid-run

Describe the new audience or result rather than managing the workers:

```text
Managers need to print the weekly report for their meeting. Replace the interactive chart with a one-page PDF.
Keep the verified totals. Show me the PDF for the same sample input before you build the rest.
```

Steward updates the overview and briefs fresh slices. The time spent on the chart doesn't count toward keeping it. Steward keeps the verified totals because they still meet the goal.

### Leave a long build with independent checks

Give Steward a finish condition, an evidence request, and a stopping point:

```text
/steward I'm stepping away. Migrate all reports to the shared CSV formatter and update the support guide.
Done means no old formatter callers and sample exports match the expected headers, rows, and order.
Attach Double. Before handback, run the rework critic against the full diff and the updated guide.
Keep the changes local for review. Stop and report if matching the sample exports requires a format change.
```

Steward can prove one report first, then run independent report slices in parallel once the shared formatter is ready. Double audits claims during the run. Before handback, the critic checks whether the migration and guide meet the agreed outcome.

## Switch layers cleanly

Steward stays active across follow-ups such as `continue` or a status check. To switch to direct engineering, send:

```text
/poteto-mode
```

To stand Steward down for the session, send either command on its own:

```text
skip steward
```

```text
skip steward mode
```

Both stand-down commands also opt out of managed context routing. Native hooks save the opt-out across resumes when enabled. Send `/steward` or `/poteto-mode` on its own to re-enter managed routing.

## Pitfalls

- Describe who the work is for and what they should be able to do. Don't assign workers and models unless you need to override a default.
- Don't ask Steward to guess at a missing product fact. If the tools can't produce the medium you requested, decide whether a proposed alternative meets the goal. Permission to proceed doesn't authorize a quiet downgrade.
- Don't treat a passing sample as the finished deliverable or a silent Double session as approval. Ask Steward to show the final output and say what it checked.
- Name your environment and publishing boundaries. Reversible setup, resets, and reruns inside isolated local or authorized test environments proceed within an affirmed grant, while Steward never merges, deploys to shared or production targets, mutates shared data, publishes externally, or pushes to `main` without an explicit instruction in the current turn.

Back to the [guide index](./README.md).
