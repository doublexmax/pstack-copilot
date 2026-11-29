# Coordinate related workstreams with `/junior`

Give [`/junior`](../../skills/junior/SKILL.md) an outcome or a question about
related work. Say what people need to do, which architectural pillars protect
that experience, and where the work must stop. You do not need to ask for
multiple sessions or name workstreams. Junior checks live state against those
scenarios and pillars before deciding who, if anyone, needs to act. A parent
session can also provide that context.

## Choose the right layer

| Layer | Use it when |
| --- | --- |
| [`/poteto-mode`](./02-poteto-mode.md) | You have a bounded engineering task and want one agent to build and verify it. |
| [`/steward`](./11-steward.md) | One session can own the outcome, even if it needs several workers. |
| `/junior` | You want to supervise a rollout or need a judgment across related work. |

Junior is opt-in. If the task calls for one owner and no decisions across
workstreams, use Steward. Each extra delegation layer costs time and moves the
coordinator further from the work.

## How Junior works

```mermaid
flowchart TD
	G["Guiding context, scenarios, and pillars"] --> J["Junior interprets intent and checks evidence"]
	J --> R["Findings and open decisions"]
	J --> S["Zero, one poteto-mode session, or Steward sessions"]
	S -->|Steward delegates| W["poteto-mode workers as needed"]
```

The four responsibilities below apply throughout the work. They are not stages.

### Direction and fundamentals

Tell Junior which business scenarios matter and why the architectural pillars
support each other. Junior keeps your exact words and boundaries separate from
its interpretation in `<session_dir>/files/overview.md`. It brings back genuine
trade-offs, gaps in intent, or useful proposals outside the agreed scope.

### Judgment and restraint

Junior uses brief reads or a read-only scout to check readiness. It leaves
healthy components and those that already meet the need untouched. When no
change is needed, Junior reports what the evidence supports without assigning
work. When the evidence points to one bounded repair with clear scope, no open
product decisions, and no dependencies between workstreams, Junior gives it
directly to one `poteto-mode` project session in the App or one bounded `task`
in the terminal. Junior reuses a suitable session when possible. It involves a
Steward when the outcome needs discovery, several workers, or local judgment.
It involves several Stewards only when distinct outcomes need separate owners
and Junior must settle how they fit together.

### Workstream coordination

Junior defines an outcome and guardrails for each child, then lets the child
decide how to investigate, build, and prove its part. Junior writes
`<session_dir>/files/shared-context.md` when work spans multiple coordinated
children or shares pillars, contracts, or resource reservations across
sessions. It skips the file for read-only assessments or a self-contained
single-session repair that needs no shared contract. It records resolved
scenarios, pillars, interface shapes, and resource reservations without secrets.

For local children that share the file, Junior's kickoff includes the
absolute path to this read-only contract. Junior updates the file before
sending local children only the changes through `send_session_message`. When
remote or cloud children cannot read local paths, Junior sends the current
resolved contract and readable handoff evidence directly in the kickoff or
through `send_session_message`. If a parent supplies a path to its contract,
Junior reads the parent's file before planning and never edits it.

Junior uses `workspace_type: "worktree"` for both Steward and direct
`poteto` repository children. Each child keeps edits in its own worktree. It
sends questions and blockers upstream with `send_session_message` instead of
opening an isolated `ask_user` prompt. It sends its final commit SHA or clean
diff and verification evidence through the same tool. `get_changes_overview`
shows one child's diff at a time.

### Grounded confidence

Junior waits for every participating child to finish verification and any
local rework critic, send its final handoff, and go idle. Only then does Junior
integrate changes, run scenario checks, or start a critic. It never starts
those checks from a running child's worktree.

Within one repository, Junior has an integration worker or session merge,
cherry-pick, or apply the accepted branches or diffs into one runnable
integration checkout. For a cross-repository split, Junior runs the accepted
revisions together. It checks the business scenarios end to end.

- With multiple coordinated children, Junior runs one read-only alignment
  critic from `arena cross-judge pool` on the integrated checkout. It gives the
  critic the exact upstream words and constraints, Junior's `overview.md`
  and `shared-context.md`, and every child's handoff and `overview.md`.
  The critic checks whether scenarios and pillars hold where changes meet
  and whether Junior or its children drifted from upstream intent or caused
  friction for users. Junior tells Stewards they may defer duplicate review
  if local verification passes on the first attempt. Stewards still run their
  critic after substantive rework or when verification finds risk outside the
  shared interface.
- With a single Steward child, Steward runs the rework critic. Junior does not
  repeat it.
- For direct `poteto` work or a code change from a bounded terminal `task`,
  Junior runs one read-only outcome critic from `arena cross-judge pool`
  before acceptance. The critic reviews the integrated commit or diff
  against the exact upstream words and constraints, Junior's `overview.md`,
  the business scenarios, and the architectural pillars.

If substantive changes follow, Junior reruns the affected checks and runs at most
one follow-up critic pass. For either agent, Junior uses `archive_session` only
after verification passes and the target branch or pull request holds the
integrated changes.

## Resume rollout checks

In an ordinary session, Junior uses `save_session_automation`
to wake the same session for authorized checks over hours or days. In a
Persistent Project, the tool creates a dedicated child session by default.
Set `inline: true` when creating the automation to wake the Project's own
conversation instead. Use an interval of at least 30 minutes, such as
`interval: "minutes"` with `every_minutes: 30`, or choose `daily`, `cron`, or
`once`. The session that wakes keeps its own conversation,
`<session_dir>/files/overview.md`, pillar decisions, and links to active
Stewards. Each wake checks live state before assigning more work.

Junior can also pass `schedule` to `create_session` or target a coordinated
child's `session_id` with `save_session_automation`. The child wakes with its own
context and reports findings or repairs that need action using
`send_session_message`. Once the outcome settles or the authorized monitoring
window ends, Junior clears the automation with `clear: true` on the session
that owns it. In a Persistent Project, Junior passes the automation's
`automation_id`.

A background `task` watcher stays tied to the current session runtime and does
not wake Junior later. Junior does not run short polling loops in the root.
`list_workflows` lists the workflows configured with `save_workflow`. Each run
starts a new, uncoordinated session. The new session does not inherit Junior's
notes, decisions, or active Steward sessions. It can only read context you
persist where it has access.

## Examples

Send these prompts in a GitHub Copilot App conversation. The App is required
for separate Steward sessions, cross-repository checkouts, and durable checks.

### Monitor a deployment rollout

```text
/junior Monitor and resolve any issues with the checkout rollout in staging.
A shopper must see the final total and get one charge even if they retry a timed-out payment.
Checkout owns the total. The payment API must deduplicate retries with the same idempotency key.
Check the staging canaries hourly for the next day. Leave changes for review and do not deploy.
```

Junior checks the purchase and retry results against the total and payment
rules. If both paths work, it leaves them alone. If it finds a bounded retry
repair that needs no decisions across workstreams, it can send it straight to
one `poteto-mode` session. If checkout and payment each need a change, Junior
can involve separate Stewards, settle the shared contract, and verify both
changes together.

### Check live state before handing off work

```text
/junior Can new warehouse operators receive shift-change notifications in staging?
Check what's live across scheduling and notifications before we call it ready.
Delivery must use the operator's own site membership. Keep the assessment read-only.
If you find a confirmed gap, brief a Steward to own the fix. Leave any changes for review.
```

Junior might find that events arrive and site membership is enforced. In that case,
it can report the evidence without assigning anything. If it confirms that one path
uses the wrong site membership, it can give a Steward the affected path, the
authorization guardrail, and the intended result.

### Coordinate a change across repositories

```text
/junior Coordinate invoice receipts across the Billing API and Customer Portal repositories.
A customer should see the exact posted amount on the receipt. Billing owns that amount
and the portal must not calculate it again. Keep existing receipt links working.
Leave the changes for review and verify the receipt from the portal.
```

Junior can give each Steward a separate outcome, settle what the API returns
where both teams depend on it, and verify that the portal shows the posted amount.

## Switch layers cleanly

In the GitHub Copilot App, select the `junior` agent or send this in a conversation:

```text
/junior
```

The App exposes `create_session`, `send_session_message`, `get_sessions_status`,
`get_session`, and `save_session_automation`. Use the App for separate
sessions, cross-repository checkouts, or durable checks. Start Junior in
`interactive` mode when waiting across turns for handoffs or automation wakes.
If you start in `autopilot`, expect continuation nudges until the handoffs or
wakes settle.

Junior uses `kickoff.agent: "steward"` for outcomes that need local ownership
and `kickoff.agent: "poteto"` for a direct repair. Both use
`kickoff.mode: "interactive"` and `coordinate_with_creator: true`. Junior uses
`notify_on_idle: "once"` to receive errors and one idle notice per child.
Children send explicit handoffs, questions, and blockers through
`send_session_message`. When Junior resumes a child with that tool, it waits
for a fresh handoff and confirms the child is idle with `get_sessions_status`
or `get_session`.

For work in one checkout, start Junior from the terminal:

```bash
copilot --agent junior
```

If you installed the `pstack` wrapper, use:

```bash
pstack --agent junior
```

The terminal CLI does not expose `create_session` or `send_session_message`.
Junior can check live state and delegate bounded `task` work in the current
checkout. If the goal needs separate sessions, send `/junior` in the App.

Junior stays active across follow-ups. To put one session in charge of the
outcome, send:

```text
/steward
```

To work on a bounded task directly, send:

```text
/poteto-mode
```

To stand Junior down, send either command on its own:

```text
skip junior
```

```text
skip junior mode
```

Native hooks preserve the opt-out on resume when enabled. Send any of the three
slash commands on its own to re-enter managed routing.

Back to the [guide index](./README.md).
