# Coordinate related workstreams with `/junior`

Give [`/junior`](../../skills/junior/SKILL.md) a question or outcome that spans
related work. Describe what people need to do, which architectural pillars
protect that experience, and where the work must stop. Junior interprets that
guiding context and checks the evidence before deciding what to do. An upstream
coordinating session can also provide that context.

## Choose the right layer

| Layer | Use it when |
| --- | --- |
| [`/poteto-mode`](./02-poteto-mode.md) | You have a bounded engineering task and want one agent to build and verify it. |
| [`/steward`](./11-steward.md) | One session can own the outcome, even if it needs several workers. |
| `/junior` | You need a judgment across related work or need several Steward sessions to share architectural direction. |

Junior is opt-in. If the task calls for one owner and no decisions across
workstreams, use Steward. Each extra delegation layer costs time and moves the
coordinator further from the work.

## How Junior works

```mermaid
flowchart TD
	G["Guiding context, scenarios, and pillars"] --> J["Junior interprets intent and checks evidence"]
	J --> R["Findings and open decisions"]
	J --> A["Steward session A"]
	J --> B["Steward session B"]
	A --> WA["poteto-mode workers"]
	B --> WB["poteto-mode workers"]
```

The four responsibilities below apply throughout the work. They are not stages.

### Direction and fundamentals

Tell Junior which business scenarios matter and why the architectural pillars
support each other. Junior keeps your exact words and boundaries separate from
its interpretation in `<session_dir>/files/overview.md`. It brings back genuine
trade-offs, gaps in intent, or useful proposals outside the agreed scope.

### Judgment and restraint

Junior may answer a readiness question with brief reads or a read-only scout.
It reports what it found even when nothing needs to change. It reuses suitable
sessions or involves a Steward when an outcome needs someone to own the scope
and execution.

### Workstream coordination

Junior uses the guiding context and its findings to define an outcome and
guardrails for each Steward. A Steward decides how to investigate, build, and
prove its part. Junior settles decisions where workstreams meet and shares
findings across sessions. When Junior is a coordinated child, it sends findings
and questions back to its parent with `send_session_message`.

### Grounded confidence

Junior checks the actual interfaces and outputs where the workstreams meet.
Passing tests in two repositories do not prove that the repositories work
together. Junior asks for a bounded, read-only review of the combined result
without repeating each Steward's own review.

## Examples

These prompts show how Junior can use judgment. They are not steps to follow
on every run.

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

Start Junior from the terminal:

```bash
copilot --agent junior
```

If you installed the `pstack` wrapper, use:

```bash
pstack --agent junior
```

In an existing session, send:

```text
/junior
```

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
