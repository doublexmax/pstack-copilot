# Coordinate related workstreams with `/junior`

[`/junior`](../../skills/junior/SKILL.md) acts as a junior-level developer who
coordinates related Steward workstreams. Describe what people need to do,
which architectural pillars protect that experience, and where the work must
stop. You do not need to split the work or ask for multiple sessions up front.
Junior checks current state before deciding whether anyone needs to act.

## Choose the right layer

| Layer | Use it when |
| --- | --- |
| [`/poteto-mode`](./02-poteto-mode.md) | You have a bounded engineering task and want one agent to build and verify it. |
| [`/steward`](./11-steward.md) | One session can own the outcome, even if it needs several workers. |
| `/junior` | Related workstreams need shared architectural direction or coordination across Steward sessions. |

Junior is opt-in. Each extra delegation layer costs time and moves the
coordinator further from the code, so use Steward when one owner suffices.

## How Junior works

```mermaid
flowchart TD
    brief["Guiding context, scenarios, and pillars"] --> junior["Junior checks state and holds shared context"]
    junior --> sessions["Zero, one poteto-mode session, or Steward sessions"]
    sessions --> workers["poteto-mode workers as needed"]
```

The four responsibilities below apply throughout the work. They are not stages.

### Direction and fundamentals

Junior keeps your exact words and boundaries separate from its interpretation
in `<session_dir>/files/overview.md`. It brings decisions about intent or scope
back to you.

### Judgment and restraint

Junior checks the code or environment before assigning work:

- If behavior meets the scenarios and pillars, Junior reports the evidence
  without starting a session.
- For one bounded fix with no open product decisions or dependencies between
  workstreams, Junior hands it directly to `poteto-mode`.
- When a track needs discovery or local judgment, Junior briefs a Steward.
  It coordinates multiple Stewards only if separate owners need to agree on
  how their work fits together.

### Workstream coordination

Junior gives each child an outcome and boundaries. It records shared scenarios,
pillars, interfaces, authorized tests, and limits in
`<session_dir>/files/shared-context.md`. Children use separate test resources
or reserve a shared resource for one child at a time. Standing approval does
not override a reservation. Each local child gets the absolute path and reads
the file without editing it. A child without access gets the agreement in its
kickoff or a session message.
As a child, Junior reads the parent's file before planning and never edits it.

Each child edits its own worktree and sends blockers and a final handoff
through `send_session_message`. The handoff includes a commit SHA or clean
diff and verification evidence.

A child's verification or authorization hold binds Junior too. Junior resolves
the hold or narrows the scope instead of doing the blocked work itself.

### Grounded confidence

Junior prefers recurring idle notices for children it expects to resume.
It needs a fresh final handoff and confirmed idle status for each assignment,
including resumed work. A recurring notice prompts the status check.
Without one, the fresh handoff prompts the check. If the child is still busy,
Junior leaves the assignment open for a later turn or an authorized scheduled
check instead of polling.

Junior reports isolated branch and PR checks separately. It reports combined
readiness only after an end-to-end check against the accepted revisions
running together. Junior names any unexercised path.

- With multiple children, Junior runs one combined alignment critic from
  `arena cross-judge pool`. Child Stewards may skip a duplicate critic on a
  clean first pass if Junior authorizes it. They still run a local critic
  after substantive rework or if verification finds risks outside the shared
  interface.
- With a single Steward, Junior leaves the rework critic to Steward.
- For direct `poteto` work, Junior runs one outcome critic from `arena cross-judge pool`.

After verified integration, Junior preserves the evidence and archives
finished children. It keeps sessions with open PRs or ongoing work.

## Examples

Send these prompts in the GitHub Copilot App.

### Check current state before assigning work

```text
/junior Check whether new warehouse operators receive shift-change notifications in staging.
Delivery must use each operator's own site membership.
Check scheduling and notifications before assigning work. Leave any changes for review.
```

If delivery and permissions work, Junior reports that evidence without
starting any sessions. A bounded fix to the site membership check can go
straight to `poteto-mode`. If the gap needs discovery and ownership, Junior
briefs a Steward.

### Coordinate a feature across Steward workstreams

```text
/junior Coordinate invoice receipts across the Billing API and Customer Portal repositories.
A customer should see the exact posted amount on the receipt. Billing owns that amount
and the portal must not calculate it again. Keep existing receipt links working.
Leave the changes for review and verify the receipt from the portal.
```

Junior can give each Steward a separate outcome, record what Billing returns
in `shared-context.md`, and verify that the portal shows the posted amount
with both revisions running together.

## Switch layers cleanly

In the GitHub Copilot App, select the `junior` agent or send this in a conversation:

```text
/junior
```

You can also say `work as Junior` mid-session. Junior stops direct execution,
records the current state, and hands the remaining work to children.

Use the App for separate sessions or cross-repository checkouts. Prefer
`interactive` mode when waiting across turns for handoffs. Junior leaves long
CI and PR waits with the owning child. A separate authorized check can use
`save_session_automation` at intervals of at least 30 minutes. Clear the
schedule when the work settles.

For work in one checkout, start Junior from the terminal:

```bash
copilot --agent junior
```

If you installed the wrapper, use:

```bash
pstack --agent junior
```

The terminal CLI lacks `create_session` and `send_session_message`. Junior
checks current state and delegates bounded work in the current checkout.
If the goal needs separate sessions or cross-repository checkouts, direct the
user to `/junior` in the App.

Junior stays active across follow-ups. Send `/steward` for single-outcome
ownership or `/poteto-mode` for direct execution. To opt out, send `skip junior`
or `skip junior mode` on its own. When enabled, native hooks preserve the opt-out
on resume. A prose role switch does not clear it. Send `/junior`, `/steward`,
or `/poteto-mode` on its own to re-enter managed routing.

Back to the [guide index](./README.md).
