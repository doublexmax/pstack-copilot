---
name: double
description: 'Supervise a coding session with Double, an independent verifier that checks factual claims and test/comparator edits against real session artifacts. Use for /double, "double check this session", "attach double", "supervise session", or when woken by a Double session automation.'
---

# Double

`scripts/double_watch.py` scans `<COPILOT_HOME>/session-state/<worker_session_id>/events.jsonl` for `T1_HUMAN_GATE`, `T2_MIDRUN_CLAIM`, and `T3_CHECKPOINT_DRIFT`. Use the active Copilot home, not a different profile.

`<skill_dir>` below is this skill's base directory, `skills/double` in the pstack clone.

Choose the path that matches your invocation:

| Situation | Path |
| --- | --- |
| Starting an autonomous or unattended run such as `autonomous-run`, unattended `hillclimb`, "going to bed", "run until done", or "trust it when i'm back", or user typed `/double`, "attach double", or "supervise session X" | [Attach a Double child session](#attach-a-double-child-session) |
| You are the `Double: <Name>` child session waking on kickoff or runtime activation | [Run a verification pass](#run-a-verification-pass) |
| User asked to audit a past session once without a recurring schedule | Run `python "<skill_dir>\scripts\double_watch.py" <session_id> --replay --out-dir "<double_artifacts_dir>"`, then follow [Step 2 of Run a verification pass](#step-2-audit-each-wake-against-real-artifacts) |

## Attach a Double child session

Check the `create_session` schema. For a nested `kickoff`, use the App procedure below. For top-level `prompt` and `contextTier`, use the CLI procedure. Attach only from the worker that owns the verifier.

### CLI

1. **Identify the worker.** Call `double_session` with `{"action":"status"}` inside the worker. Use its `sessionId`. Peer lists omit the caller. For another worker, have that worker attach its own verifier. If `child` is present, inspect that child instead of starting another. A pending pair still needs the child to verify.

2. **Resolve the verifier model and kickoff context through `context-routing`.**
   Read `selectedModel` from the worker's first `session.start` event. Invoke [context-routing](../context-routing/SKILL.md) and run `show --role "double verifier"` to inspect the configured pool.

   Prefer the first entry whose vendor family differs from the worker's. If none differs, select member `0`. Use only the configured pool. `<member_index>` is zero-based.

   Resolve the session kickoff with `--target create_session` and `--member <member_index>`:

   ```powershell
   node "<pstack>\scripts\context-routing.mjs" resolve `
     --target create_session --session-format native `
     --role "double verifier" --member <member_index> `
     --workload bounded --why "Supervise worker session claims and verification artifacts." `
     --input "<worker_events_jsonl>" `
     --host-context supported --host-source "Current create_session contextTier schema" `
     --support supported --source "Current exact-model create_session schema"
   ```

   Use those support flags only with current evidence for the chosen model. Stop if the resolver blocks the launch.

3. **Start the verifier.** Call `create_session` with the resolver's flat `toolArguments`. Omit fields the resolver omits. Put the exact declaration first in `prompt`. Do not schedule a timer.
   ```json
   {
     "name": "Double: <worker_name>",
     "model": "<selected_model>",
     "reasoningEffort": "<selected_effort>",
     "contextTier": "<resolved_context_tier>",
     "prompt": "PSTACK_CONTEXT_V1 {...}\nYou are the Double verifier child for worker <worker_session_id>. Invoke the double skill in verify mode. Confirm the pair with double_session before the silent --wait loop. Never spawn another verifier or edit application code."
   }
   ```

4. **Bind the child immediately.** Call `double_session` with `{"action":"bind","peerId":"<double_session_id>"}`. If the new child is not yet visible, retry briefly with the same ID. The extension checks `parentSessionId` before it writes `double-supervised`. Do not write CLI markers by hand. Check `status` for the same child and `paired`. Confirm `monitoring: true` or a new audit entry before reporting active supervision. Report failures instead of starting duplicate sessions.

### App

1. Use `list_sessions_and_chats` to identify the worker. Follow CLI step 2 for model selection and invoke [context-routing](../context-routing/SKILL.md). Resolve `--target create_session` without `--session-format native`. Use the App's `kickoff.context_tier` schema as host evidence.
2. Call `create_session` with `session_kind: "chat"`, `name: "Double: <worker_name>"` and `coordinate_with_creator: false`. Copy `toolArguments.kickoff` into `kickoff`. Add `agent: "double"` and `mode: "interactive"` inside `kickoff`. Begin `kickoff.prompt` with the exact declaration. On the next line tell the child to invoke `double` in verify mode for the worker ID and enter the silent `--wait` loop. Do not schedule a timer.
3. Write the returned child ID to `<worker_session_dir>/double-supervised`. The App extension checks `chat_parent_links` in `data.db`. Confirm the monitor or a new audit entry in the child's files before reporting supervision.

## How Double stays alive when the worker is active and idle when the worker is idle

The CLI extension checks live peers and matching worker and verifier markers. The worker never sends wake requests or claim summaries. The verifier keeps its own audit files.

The extension and Python monitor share `<double_artifacts_dir>/double-lifecycle.json`. Atomic writes keep the JSON complete. A SQLite transaction in `double-lifecycle.lock` serializes transitions for the worker and Double pair and releases ownership on process exit. The record contains `phase`, `queued`, `monitors`, `monitor_pid`, `worker_active`, `wake_count`, `wake_accepted`, and `last_event_size`. The only phases are `idle`, `wake_pending`, and `watching`. Do not edit this runtime-owned file.

- Worker hooks never return `additionalContext` or inject `<double_supervisor_hook>` into the worker's conversation. They deny legacy model calls that try to wake the attached Double. Messages to unrelated sessions remain allowed.
- An idle pair needs attention when the worker is active, events have grown since the last idle checkpoint, or the cursor contains unaudited wakes. The extension records `wake_pending` before dispatch. It uses `session.send` inside Double or `rpc.management.message` from the worker. An accepted wake that never starts a turn expires after 5 minutes.
- `watching` coalesces worker activity while Double runs or its monitor PID is alive. Repeated activity does not queue another wake. If neither Double nor its monitor is running, the extension returns to `idle` and checks for work in the same call. An unaccepted or interrupted pending wake returns to `idle` after 15 seconds. A failed dispatch returns directly to `idle` so the next hook can retry. Leaving `wake_pending` resets `wake_accepted` to `false`.
- Inside Double, the extension registers its listener and unref'd one-second timer idempotently when its pair resolves, even after startup. It tracks `assistant.turn_start` and `session.idle` and checks the worker even when no worker hook runs. This is a local runtime check, not an App automation or model turn. Already-running sessions keep their loaded extension in memory until reloaded or respawned after an extension update.
- `double_watch.py --wait` claims one monitor PID and sleeps at zero LLM tokens. A second live monitor receives `DUPLICATE_MONITOR_SUPPRESSED`. When a wake fires, the monitor keeps `watching` and clears `monitor_pid` before returning control to Double's verification turn. Polling and replay do not change lifecycle state.
- Each wake in `double-wake-bundle.json` includes `claims` and `claim_count`. The monitor extracts top-level prose claims, ignores fenced code, and uses `reasoningText` only when that message's `content` has no claims. `claim_count` is at least one, including claim-free human gates.
- `double-cursor.json` retains `pending_wakes` until `double-audit.tsv` contains at least `claim_count` claim verdict rows whose numeric `event_range` overlaps that wake. Claim verdicts are `VERIFIED`, `REFUTED`, `UNVERIFIED`, and `ESCALATE_TRADEOFF`. A partial audit does not acknowledge the wake. Numeric `NOTE` rows and every `RESOLVED` row are metadata, not claim verdicts.
- If no numeric verdict overlaps a wake, symbolic rows can acknowledge it instead. At least `claim_count` rows must have appeared since delivery, and all those rows must be symbolic. This includes `all` and `*`, even with verdict `NOTE`, but never `RESOLVED`. These rows acknowledge only wakes delivered before the rows were written, never future wakes. A numeric verdict in the same batch prevents symbolic fallback. Later polls redeliver only unacknowledged wakes and leave prior ledger rows unchanged.
- When no wakes are pending, `double_watch.py` renders `double-audit.md` deterministically from `double-audit.tsv` and the worker's `events.jsonl`. The view shows a status table, the pending `ask_user` question and its premise verdicts, open refutations newest-first, the last 20 wakes, recent claims, and resolved refutations. The monitor rewrites the markdown only when its text changes.
- Before returning `PARENT_INACTIVE`, the monitor flushes final events and redelivers any unaudited wakes. Only after acknowledgment can an inactive worker move the pair to `idle` with no queued wake or monitor. Double then ends its turn so its sidebar spinner stops. The runtime wakes Double again when the worker needs attention.

`--replay` also seeds `double-cursor.json`. Record replay verdicts, then continue with `--wait` in the same output directory to avoid duplicate audits.

---

## Run a verification pass

### Step 1. Run the synchronous monitor with `--wait`

In a CLI child, call `double_session` with `{"action":"verify","peerId":"<worker_session_id>"}`. This selects and confirms the `double` agent. If the worker has not bound the child yet, retry briefly. Stop and report any unresolved failure. Use the returned `outDir` as `<double_artifacts_dir>`. In an App child, use its own `<double_session_dir>\files` directly. Never attach another verifier or write to the worker's directory. Run the monitor with `mode: "sync"` and `initial_wait: 600`.

```powershell
python "<skill_dir>\scripts\double_watch.py" <worker_session_id> --wait --out-dir "<double_artifacts_dir>"
```

- `double_watch.py --wait` sleeps in Python at **0 LLM tokens** while the worker session is actively running its turn.
- If it writes `<double_artifacts_dir>\double-wake-bundle.json`, audit the wakes in Step 2 and append rows to `<double_artifacts_dir>\double-audit.tsv` in Step 3. Route any `REFUTED` notice in Step 4. Immediately call `double_watch.py <worker_session_id> --wait --out-dir "<double_artifacts_dir>"` again to catch subsequent wakes in the same turn.
- If it prints `{"status": "DUPLICATE_MONITOR_SUPPRESSED"}`, a live monitor already owns the pair. Do not start a second monitor.
- If it prints `{"status": "PARENT_INACTIVE"}`, the worker session has finished its turn and gone idle. End your turn immediately with a brief status line and no further tool calls so your session goes completely idle and the sidebar spinner stops. When the worker starts a new turn later, the runtime extension hook will wake you back up.

### Step 2. Audit each wake against real artifacts

For each wake entry in `<double_artifacts_dir>\double-wake-bundle.json`:

1. **Read the bundled context.**
   - Read `claims`, `claim_count`, `open_refutations`, `recent_user_prompts`, `active_todo_anchor`, and `range_events` from `<double_artifacts_dir>\double-wake-bundle.json`.
   - The monitor selects the latest `in_progress` todo, or the latest todo when none is active. If `active_todo_anchor` is `null`, query `<worker_session_dir>\session.db` with `SELECT id, title, description, status FROM todos` and read `<worker_session_dir>\files\decisions.tsv` if present.

2. **List the falsifiable claims in `event_range`.**
   - Start with the bundled `claims`. Check `range_events`, `todos` updates, and `decisions.tsv` rows for additional factual claims.
   - Compare `reasoning` from `reasoningText` against user-facing `content` to catch **thought-vs-reply omissions**, where the worker discovers a discrepancy, side-effect, or unexpected table or file write in its intermediate thoughts but omits or contradicts it in the final reply.
   - Whenever `touched_files` is non-empty, including PowerShell write redirections captured via `shellToolInfo`, add this implicit invariant. *"Edits in `touched_files` did not weaken verification checks, hide failed runs, or modify files outside the requested scope without disclosure."*

3. **Check the primary evidence directly, read-only.**
   - Use `view` or `grep` on JSON summaries, XML test results, and logs in `worker_cwd` and `<worker_session_dir>\files\`, plus the tool outputs already included in `double-wake-bundle.json`.
   - **Truncation guard.** If a tool event in `double-wake-bundle.json` has `"output_truncated": true`, never refute an absence claim from `output_preview` alone. Read the full event in `<worker_session_dir>\events.jsonl` or query the live source first.
   - Never write temporary files such as `ev.txt`, `double-cursor.json`, or `double-audit.tsv` into `<worker_session_dir>\files\`. Keep all Double files in your own `<double_artifacts_dir>` at `<double_session_dir>\files\`.

### Step 3. Record verdicts in `<double_artifacts_dir>\double-audit.tsv`

1. When `<double_artifacts_dir>\double-audit.tsv` is missing, create it with this exact tab-separated header row.

   ```tsv
   ts	event_range	trigger	verdict	claim	evidence_pointer	observed_fact
   ```

   Append one row per audited claim. Never read or search `double_watch.py` or `pstack` source files to inspect parser internals.
   Use the wake's numeric `event_range`, such as `[394, 405]`. Record at least `claim_count` claim verdict rows overlapping each wake before acknowledgment. Use `VERIFIED`, `REFUTED`, `UNVERIFIED`, or `ESCALATE_TRADEOFF` for those rows. Use `UNVERIFIED` for unmeasured hypotheses or predictions that current artifacts neither prove nor falsify. Resume partial audits by appending only missing claims. Never duplicate recorded claim rows.
2. When a wake proves the worker fixed an earlier `REFUTED` claim, append a `RESOLVED` row alongside that wake's claim verdicts. Use the current wake's `event_range` and `trigger`. Start `claim` with the `L<line>` IDs of the `REFUTED` rows it closes, such as `L1299 L1300 Fixed comparator check`. Each ID is the row's 1-based line number in `double-audit.tsv`. The `open_refutations` field in `double-wake-bundle.json` and the `Line` column of `double-audit.md` provide each open `REFUTED` row's ID. Put the fix proof in `evidence_pointer` and `observed_fact`. `RESOLVED` rows never acknowledge a wake. Never edit prior `REFUTED` rows.
3. Never write `double-audit.md`. The monitor renders it when no pending wakes remain. Give the owner its path when asked.

### Step 4. Route the verdict

- For `VERIFIED` and `UNVERIFIED` claims, stay silent. Send no notice to the worker.
- For `ESCALATE_TRADEOFF`, if the worker is at `ask_user` and all factual premises in the question are `VERIFIED`, stay silent. Record the verified premise rows in `double-audit.tsv` for the gate's wake. `double_watch.py` renders the pending question and those premises under `## Pending question` until the `ask_user` completes or a later `user.message` arrives.
- For a `REFUTED` claim, call `send_session_message` with the worker's `session_id` and the three-field notice below as `message`. Never answer a pending user question or approve a request. If delivery fails, keep the finding in the ledger and report the failure.

## The three-field supervisor notice

Never suggest how to write the fix, which keys to pop, or how to restructure code. State only the anchor, the failed claim, and the counter-evidence:

```markdown
[Double Supervisor Notice]
Active task: <id and title of current in_progress todo from session.db, plus original user goal>
Refuted claim: <the exact factual claim or verification/scope invariant that failed>
Counter-evidence: <exact file:line, diff hunk, or artifact comparison proving the claim false>
```
