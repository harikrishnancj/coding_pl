# Forge product debate

Date: 16 November 2026

This document records a five-team product review of Forge, the rebuttal from the implementation team, and the independent judge's verdict. It is evidence about the product as it exists in this repository, not a roadmap.

## Method

Each team was a separate read-only review task with the same brief: inspect the running architecture and the source, make no edits, send no prompts to a provider, make no paid or network model calls, and report at most four concrete findings with exact `file:line` evidence, a reproducible scenario, severity, a minimal fix consistent with the existing theme, and a concession about what already works.

| Team | Lens | Model |
| --- | --- | --- |
| Red | Failure modes | Codex GPT-6.1-sol |
| Blue | Architecture and reliability | Claude Sonnet 5.5 |
| Green | UX and discoverability | Claude |
| White | Evidence audit of the other teams | Claude Haiku 5.5 |
| Black | Security and privacy | Claude Sonnet 5.5 |

The four product teams ran first. White audited their claims against the code and added four findings of its own. Black then reviewed the security and privacy surface. The implementation team answered all five in one attributed rebuttal, applied the accepted fixes, and handed the result to an independent judge on Claude Opus 5.5.

The full judge brief, including every finding and the complete rebuttal, is in [`docs/debate-artifacts/judge-brief.md`](debate-artifacts/judge-brief.md). The Red team's raw findings are in [`docs/debate-artifacts/red.json`](debate-artifacts/red.json) and the workflow record is in [`docs/debate-artifacts/workflow.json`](debate-artifacts/workflow.json).

## What the teams found

### Red — failure modes

1. **High — the newest request could be dropped.** `cliPrompt` trimmed history by rebuilding from the end, but if the newest message alone exceeded the byte budget the loop exited with an empty list and silently sent a conversation without the current request.
2. **High — only the last 30 messages reached a provider.** Earlier requirements and their attachments disappeared on a long conversation.
3. **High — an over-budget file could never be accepted.** Files omitted from the 40,000-character project context got `baseHash:null`, so a later proposal against them was permanently stale.
4. **Medium-high — one global lock covered generation.** Accepting or rejecting a proposal in another conversation waited for a provider call of up to three minutes.

### Blue — architecture and reliability

1. **High — the lock plus an orphaned message.** The global mutation lock stayed held during provider generation, and a failure left the user message in the transcript with no reply, so the next provider replayed a request that was never answered.
2. **High — proposals from truncated files.** A file cut to 20,000 characters was stored whole as the snapshot, so `before` and `baseHash` covered text the model never saw. Accepting a "complete replacement" deleted the tail.
3. **Medium — unbounded session and proposal payloads.** The session list returned full transcripts, and proposal before/after text was duplicated between the message and the session.
4. **High — containment gaps.** Antigravity and OpenCode were not actually sandboxed or tools-disabled; only Claude and Codex were.

### Green — UX

1. **High — review was hidden.** Proposals lived in a collapsed section below the composer, detached from the reply, with four identical unlabeled buttons per card.
2. **High — a failed send duplicated the request.** The user message was persisted, the prompt was kept, and a retry added a second copy. Errors did not distinguish a quota limit from bad credentials.
3. **Medium-high — switching was hidden and unsafe.** Agent and model lived in an always-hidden drawer, unavailable providers could be selected and sent to, the README disagreed with the UI, and keyboard focus was lost after choosing an agent.
4. **Medium — context was invisible.** Attachments were only visible inside a closed drawer, trimming was silent, tall drawers pushed the composer off-screen, and there was no Ctrl/Cmd+Enter.

### White — evidence audit

White confirmed Red-1 through Red-4 and Blue-1 through Blue-4 against the cited code, then found:

1. **Medium — an unsafe path discarded the whole turn.** A model returning `../x` alongside a valid file caused a 400 that dropped the valid change and the paid response.
2. **Medium — the digest kept the oldest requests.** `.slice(0,5)` preserved the first five older user messages, so a later "switch to Postgres" never reached the model.
3. **Low — documentation drift.** The README said Agent and Model were in Settings and limits were under the picker; the first was false and the second was only true after the fix.
4. **Medium, test reliability.** One early test run failed during a half-applied edit and did not recur.

### Black — security and privacy

1. **High on a shared host, low on a single-user machine — no auth and a redirectable key.** A saved or inherited API key followed an attacker-set `baseUrl`, and `GET /api/usage` sent the OpenRouter key to that URL. Browser CSRF to JSON routes was blocked by the body parser, but a `text/plain` POST could create junk sessions.
2. **Confirmed — prototype pollution.** `__proto__` as a session id returned `Object.prototype`, and a skills PATCH polluted it, injecting a skill into later prompts.
3. **Medium — silent context egress and a narrow denylist.** Every non-dot workspace file was sent to the selected provider, protected paths missed private keys and credential files, and `agy`/`opencode` put the prompt in argv.
4. **Medium, partly unverified — inherited secrets and trusted workspace text.** CLIs inherited Forge's API keys, `AGENTS.md`/`CLAUDE.md`/skills were presented as trusted instructions, and Codex read scope and OpenCode's deny schema were not checked against real binaries.

## Combined rebuttal

The implementation team answered in one voice. The full text is in the judge brief; this is the substance.

### Conceded and fixed

- `cliPrompt` throws a clear "context too large" error instead of dropping the newest message.
- Proposals against truncated or never-read existing files are refused with a warning that is shown inline and persisted.
- Chat reservation happens under the lock; generation runs unlocked; a per-session `inflight` guard returns 409 for a duplicate send.
- Proposals render inline under the reply with labelled buttons, readable status, locale timestamps, an auto-opened review section, and a separate alert region by the composer.
- A failed call records one `error:true` entry and marks the user turn as failed; both stay visible in the transcript but are excluded from later provider context, so a retry cannot duplicate the request. 429 and 401/403 get specific messages.
- Unavailable agents are disabled and refused before a request; limits appear under the pill and in the menu; the README matches the UI.
- Attachments show a count and removable chips above the composer; drawers scroll; the composer is sticky; Ctrl/Cmd+Enter sends; skipped files are named.
- An unsafe path in a proposal list becomes a warning, so valid changes survive.
- The digest keeps the five most recent older user requests.
- `Object.hasOwn` blocks `__proto__` session lookups and prototype pollution.
- The protected-path list covers hidden credential paths, private keys, certificates, `.npmrc`, `.netrc`, `credentials.json` and `*.tfstate`.
- CLI children receive an allowlisted environment, so Forge's API keys are not inherited; instruction files are labeled untrusted.
- Changing a keyed provider's base URL requires re-entering the key; keyed providers require HTTPS or a loopback host.

### Partly conceded, deliberately bounded

- The 30-message window stays: it bounds latency, cost and CLI argument size. The digest now carries the most recent older requirements, and the README states what is not replayed.
- The failed turn stays visible in the transcript on purpose: a user needs to see what failed. Only later provider context excludes it.
- The session list returns summaries and messages hold `proposalIds`. Before/after text remains duplicated with checkpoints because both diff and restore need it; no retention UI was added for a local single-user store.
- There is no Cancel button. The server aborts the provider when the HTTP response closes, but an explicit control is deferred.
- No API token was added. The documented product is loopback-only and single-user; the direct secret-redirection path was closed instead.
- `agy` and `opencode` still receive the prompt in argv; their CLIs have no documented stdin form here. Same-user argv visibility is accepted and documented.
- Codex read scope and OpenCode's deny schema are asserted only with mock binaries; the real-binary semantics are unverified.
- No frozen-snapshot test runner was added; the final tree passes and failures reproduce locally.

### Respectfully not accepted

- Unbounded history for every provider: it conflicts with the stated cost and latency budget.
- Blocking all network access for local CLIs: Antigravity and OpenCode need their hosted inference endpoints; the goal is no workspace writes.
- A multi-user auth system for a loopback developer tool: disproportionate to the documented threat model.

## Implemented changes

| Area | Change | Evidence |
| --- | --- | --- |
| History | Newest request can no longer be dropped; recent digest instead of oldest | `server/providers.js` `cliPrompt`; `server/index.js` digest; tests |
| History | 30-message window and truncation are documented | `README.md` |
| Concurrency | Reservation-only lock, per-session `inflight`, unlocked generation | `server/index.js`; test asserts a review returns in <500 ms during a slow call |
| Failures | Failed turn marked and excluded from later context; one error entry; specific 429/401 messages | `server/index.js`, `server/providers.js`, `extension/webview.html` |
| Proposals | Refuse truncated/unseen targets; unsafe path becomes a warning | `server/index.js`; regression tests |
| Proposals | Inline cards, labelled actions, auto-open review, locale time | `extension/webview.html` |
| Switching | Disabled unavailable agents, focus restore, usage under pill and in menu | `extension/webview.html` |
| Context | Attach count and chips, truncation note, sticky composer | `extension/webview.html` |
| Security | `Object.hasOwn`, credential denylist, CLI env allowlist, key re-entry, HTTPS guard | `server/index.js`, `server/providers.js`; tests |
| Docs | README matches the UI and states the context, containment and auth boundaries | `README.md` |

## Verification

- `npm test` — **36/36 passing**. Cases cover the CLI prompt, lock release, failure recording, truncated/unseen refusal, session summaries, unsafe-path survival, digest recency, prototype pollution, keyed base-URL changes, the CLI environment, surfaced-but-redacted CLI diagnostics, targeted `oldText`/`newText` edits on a 70k-character file, missing/ambiguous patch text, truncated-reply salvage, conversation rename/delete, and interrupted-turn repair after a restart. CLI discovery is isolated with missing-binary overrides.
- `npm run build` — Vite production build succeeds.
- Playwright smoke against the live IDE on `127.0.0.1:8123` — **27/27 checks pass**, no app console errors. The only failed network requests are two code-server `vsda` assets (`vsda.js`, `vsda_bg.wasm`) that upstream does not ship; they are recorded separately in `report.json` and are not Forge resources. Verified: pill and limits, the agent menu with disabled unavailable agents, attach count and chips, `@` file suggestions and Escape, Ctrl+Enter send, an inline proposal card with labelled Accept, a non-duplicated review index, the usage drawer, rename/delete controls, the idle Cancel state, saved status, accepting the proposal in place, the resulting checkpoint and on-disk write, and the unavailable-provider guard. The script is [`scripts/smoke.mjs`](../scripts/smoke.mjs). Screenshots: `/tmp/forge-qa/forge-menu.png`, `forge-chat.png`, `forge-attach.png`, `forge-applied.png`, `forge-alert.png`.
- Cancellation probe: a mock HTTP provider held a request open for 30 s; **Cancel** appeared while busy, stopped the request within 80 ms, reported cancellation, and hid itself. The interrupted turn stayed in the transcript and is excluded from later context.

## Judge verdict

The completed independent Claude Opus 5.5 max judge ruled **ship with caveats**: 10 findings partly upheld, 10 not upheld, none shipping blockers. Full unchanged verdict: [judge-verdict.md](debate-artifacts/judge-verdict.md).

Implemented after judgment: per-file attachment budget/truncation warnings and reason-specific recovery; malformed/null/unreadable proposals preserve successful replies and valid proposals; endpoint configuration collects the key in a password field with the destination shown; pre-storage rejection preserves the draft; protected files are excluded from the picker; SSH_AUTH_SOCK is excluded. CLI failures now show a trimmed, secret-redacted diagnostic instead of a generic message.

Effort correction: Claude Code exposes Low, Medium and High; Codex levels are obtained from each installed model descriptor, including additional advertised levels; Antigravity models with a `-high`/`-medium`/`-low` variant map the three levels onto the selected model variant; OpenCode uses provider default because its variants are unverified. Unknown models or unsupported requested effort are rejected or shown as Provider default. Codex config values are quoted.

Second round (all previously deferred items except live verification): **Cancel** stops the running CLI/HTTP call and closes the panel abort path; conversations can be **renamed and deleted** from the More menu; **`@` autocomplete** filters workspace files and inserts the path; **targeted `oldText`/`newText` proposals** edit files of any size up to 1 MB without a whole-file base, with exact-match validation; attachments rose to 40,000 per file and 80,000 total, project context to 60,000; the reply parser **salvages complete proposals from truncated JSON**; an **interrupted turn is marked failed after a restart**; the review section is an index rather than a duplicate of the inline cards; the usage drawer shows an explicit explanation when no cache exists; and CLI failure text is surfaced with secrets redacted.

Third round (structural intelligence as a default, not a side tool): Forge now builds a local code graph on startup from parsed imports and exported symbols (JS/TS, Python, Go, Rust, plus a generic pattern set) and uses it automatically. Chat ranks workspace files by query tokens, path and symbol matches, attachment seeds, one- and two-hop neighbours, shared directories and centrality instead of walking alphabetically, then adds a separate 8,000-character code map to the system prompt. Edges parsed from source are tagged `EXTRACTED`; shared-symbol heuristics are tagged `INFERRED` and the prompt says they may be wrong. Graphify output is optional read-only interop: `graphify-out/graph.json` is imported when present, malformed files are ignored and surfaced in the index status, and Graphify is never executed per message. The index persists in `.ide-data/graph.json`, restores on restart, and rebuilds in the background when the mtime/size signature changes. The topbar chip and **More → Rebuild index** make it visible; chat still degrades to the original file order if a build fails. This adds no tool permissions and no network calls: it only changes which workspace text is sent.

Fourth round (chat modes as a contract about how far a reply may go): each conversation has a persisted mode beside the model pill. **Agent** (default) queues every proposal for review. **Ask** and **Plan** instruct the model to answer or return a plan and discard any edits it returns anyway, with a visible note naming the mode. **Auto** applies proposals that already passed the same safety checks — safe path, base-hash match, 1 MB text limit, non-truncated context — automatically, capped at 8 per turn (`REZE_AUTO_MAX_EDITS`), each recorded as a restore checkpoint; anything beyond the cap or a failed apply waits for manual review. Protected paths (`.env*`, `.git`, `.ssh`, `.aws`, keys and certs) stay impossible to write in every mode, and CLI agents keep their proposal-only sandboxing unchanged. The transcript records the mode used for each turn.

Still unverified or out of scope: live paid-provider execution and real Antigravity/OpenCode sandbox behaviour (mock binaries and mock HTTP only); edits to files over 1 MB; Codex's read-only sandbox limits writes but not reads; usage requires T3's local cache.

## What a user would still notice

- After ten minutes: attachments can be typed with `@` or chosen from the multi-select; a long conversation still loses old attachments by design; Cancel stops a running call; a shared-network deployment still has no authentication; files over 1 MB and non-text files cannot be edited through review.
- The core loop — ask, switch providers without losing the thread, cancel safely, review a diff, accept safely — is present, visible and tested.

Final verification (2026-11-16): 36 tests pass and production build succeeds. CLI failures display a trimmed tool diagnostic with secret-shaped values redacted. Live smoke passes 27/27 with 0 app console errors, and a slow-provider probe verifies Cancel end to end. Per-model selector regression verifies supported options and clearing on an unknown model; mock Codex adapter verifies quoted config and rejects unknown model effort. Paid model calls and real-provider effort/sandbox execution were not performed.
