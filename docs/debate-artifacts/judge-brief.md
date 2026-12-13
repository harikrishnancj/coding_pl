# Forge product debate — judge brief

## Product

Forge is a local coding IDE at `/home/harikrishnan/Desktop/coding t3-anti`. It runs the real Code OSS workbench through pinned code-server 4.145.2 on `127.0.0.1:8123`, with an Express backend on `127.0.0.1:3001` and a Forge VS Code extension. The differentiator is one conversation that can switch between Claude Code, Codex, Antigravity, OpenCode, Ollama, OpenRouter/OpenAI/Anthropic-compatible APIs and a demo provider without losing history. Providers return complete-file proposals that a human reviews in a diff and accepts or rejects with hash checks. CLI providers are proposal-only.

Threat model and constraints:
- Loopback-only, single local user; no multi-tenant hosting, no user accounts.
- No paid or live model calls in tests; adapters are exercised with mock binaries and mock HTTP.
- The theme and the plain chat layout must be preserved.
- Only evidence-supported, high-priority fixes should ship.

## Team findings

### Red — failure modes

R1 (high): `cliPrompt` could discard the newest request entirely under byte pressure, because an over-limit loop left `kept` empty.
R2 (high): only the latest 30 messages reached providers; older requirements and attachments were silently dropped.
R3 (high): a file omitted from the 40k project-context budget received `baseHash:null`, so a proposal against it could never be accepted and its tail could be lost.
R4 (medium-high): one global mutation lock was held during provider generation, so accepting a proposal in another conversation waited up to three minutes.

### Blue — architecture and reliability

B1 (high): the global lock stayed held for the whole provider call and a failed call left an orphaned user message that the next provider replayed.
B2 (high): proposals could be built from a 20k-truncated view of a file while `baseHash` and `before` covered the full file, so accepting a "complete replacement" deleted the tail.
B3 (medium): full sessions and all before/after text were returned by the session list and duplicated between messages and the session; no retention.
B4 (high): Antigravity and OpenCode were not actually tools-disabled or sandboxed; only Claude and Codex were.

### Green — UX

G1 (high): the review flow sat below the composer, collapsed, detached from the reply; every card repeated unlabeled Accept/Reject buttons and showed raw status/timestamps.
G2 (high): a failed send left an orphan message and kept the prompt, so retrying duplicated it; errors were generic across 401/429.
G3 (medium-high): provider switching was hidden in an always-hidden drawer; unavailable providers were clickable and sendable; the README disagreed with the UI; keyboard focus was lost after choosing an agent.
G4 (medium): attachments were invisible when the drawer was closed; context was silently trimmed; the composer was pushed below the fold by tall drawers; no Ctrl/Cmd+Enter; `@` had no autocomplete.

### White — evidence audit

White confirmed Red-1..4 and Blue-1..4 against the cited code, then found:
W1 (medium): an unsafe proposed path (`../x`) threw out of the proposal loop and discarded the whole turn, including valid changes.
W2 (medium): the earlier-context digest kept the five *oldest* older user requests, so a later "switch to Postgres" was lost.
W3 (low): README and webview disagreed about where Agent/Model/limits live.
W4 (medium, test reliability): one early test run failed during a half-applied edit; it did not recur.

### Black — security and privacy

K1 (high on a shared host, low on a single-user machine): no auth, and a saved/env API key follows an attacker-set `baseUrl`; `GET /api/usage` sends the OpenRouter key to that URL. Browser CSRF to JSON routes is blocked today, though a `text/plain` POST can create a junk session.
K2 (confirmed repro): `__proto__` as a session id returned `Object.prototype`, and `PATCH /api/sessions/__proto__/skills` polluted it, injecting a skill into later prompts.
K3 (medium): every non-dot workspace file is sent to the selected provider without opt-in; the protected list missed `id_rsa`, `*.pem`, `*.key`, `.npmrc`, `.netrc`, `.envrc`, `credentials.json`, `*.tfstate`; `agy`/`opencode` pass the prompt in argv.
K4 (medium, partly unverified): CLIs inherited Forge's API keys; `AGENTS.md`/`CLAUDE.md`/skills were presented as trusted instructions; Codex read scope and OpenCode's `permission:'deny'` schema were not verified against real binaries.

## Combined rebuttal (single Forge-team synthesis)

This is one attributed response, not five independent voices.

### Fully conceded and fixed

- R1: `cliPrompt` now throws a clear "context too large" error instead of dropping the newest message. Regression test in `server/debate-fixes.test.js`.
- R3/B2: a proposal against a truncated or never-read existing file is refused and reported in `warnings`, inline under the reply and in the persisted message. Tests cover both.
- R4/B1 (lock): `/api/chat` reserves the conversation under the lock, then generates unlocked. A per-session `inflight` guard returns 409 for a duplicate send. Reviewing another conversation no longer waits; test asserts under 500 ms.
- G1: proposals now render as inline cards under the assistant reply, with `aria-label`s naming the file, "Applied"/"Rejected" wording, locale timestamps, auto-open of the review section, and a separate `role="alert"` region by the composer.
- G2 (partly): a failed provider call appends one `error:true` assistant entry, excluded from later context; the prompt is restored/cleared so retry cannot duplicate it silently; the UI has a Retry action. 429 and 401/403 now get specific messages ("usage limit reached… Open Usage", "credentials or model access rejected").
- G3: unavailable agents are `disabled`, show their reason, and are refused before a request; limits appear under the model pill and in the menu; choosing an agent restores focus; README now matches the UI.
- G4: attach count and removable chips sit above the textarea; the drawer has `max-height:40vh`; the composer is sticky; Ctrl/Cmd+Enter sends; the More menu closes on choice and Escape; skipped/truncated files are named in a note.
- W1: `safe()` failure inside the proposal loop is now a warning, so a valid change in the same response still becomes a proposal. Test included.
- W2: the digest uses the five most recent older user requests, not the oldest. Test with a 70-message transcript included.
- W3: README corrected; the unused agent-controls drawer is now a plain hidden input holder.
- K2: session lookup uses `Object.hasOwn`, and the direct session route does too. `__proto__` now returns 404 and does not pollute. Test included.
- K3 (partly): the protected-path list now covers hidden credential files/dirs, `credentials.json`, `id_rsa*`, private-key/certificate extensions and `*.tfstate`, at any depth. README says project context is sent to the selected provider. Test included.
- K4 (partly): CLIs now receive an allowlisted environment (PATH, HOME, locale, temp, XDG, display), so `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY` and `COMPATIBLE_API_KEY` never reach a child. Instruction files are labeled untrusted workspace text. Test inspects the child environment.
- K1 (partly): changing a keyed provider's base URL now requires re-entering the key in the same request, and keyed providers require HTTPS or a loopback host. This closes the direct key-redirect path; test included.

### Partly conceded, deliberately bounded

- R2: a 30-message window is a product budget, not an oversight. It keeps latency, cost and CLI argument size bounded. The digest now preserves the most recent older requirements, and README states plainly that older assistant replies and their attachments are not replayed. Deeper summarization would require an extra model call and is out of scope for this pass.
- B1: the failed user request stays in the transcript on purpose; it is what the user said. Only the synthetic error entry is excluded from provider context, and README now says exactly that.
- B3: the list returns summaries and messages hold `proposalIds`, removing the duplicate proposal payload. Before/after text remains duplicated between a proposal and its checkpoint because both diff and restore need it. This is a local single-user store; no retention or delete UI was added.
- G2: there is no Cancel button in the UI. The server aborts the provider when the HTTP response closes (AbortController wired through every adapter), but an explicit cancel control is deferred.
- K1: token auth for the API was not added. It is a real hardening step for a shared host, but the documented product is loopback-only and single-user, and a token changes the extension↔backend bridge. The direct secret-exfiltration path was fixed instead.
- K3: `agy` and `opencode` still receive the prompt in argv; their CLIs document no stdin prompt form here. Same-user processes can read argv, which is accepted for a local tool and noted in the README threat model.
- K4: real-binary semantics for Codex read scope and OpenCode's `permission:'deny'` are unverified; the flags and config are asserted with mock binaries. `--sandbox read-only` and deny-all permissions are the strongest documented settings available without an interactive approval ceremony.
- W4: no snapshot mechanism was added. The suite now runs 28/28 on the final tree and failures are reproducible locally; the earlier red run was a half-applied edit.

### Respectfully not accepted

- Requiring full unbounded history for every provider: it conflicts with the stated cost/latency budget and CLI limits, and no evidence shows a user lost a requirement after the digest change.
- Blocking network access for local CLIs entirely: Antigravity and OpenCode need their hosted inference endpoints; the containment goal is no workspace writes, which the flags and deny-all permission target.
- Adding a multi-user auth system to a loopback-only developer tool: disproportionate to the documented threat model.

## Current evidence

- `npm test`: 28/28 passing (`server/debate-fixes.test.js` covers every accepted finding above).
- `npm run build`: Vite production build succeeds.
- Playwright smoke on the live IDE: 17/17 checks pass, no console errors. It verifies the pill and limits, the agent menu with disabled unavailable agents, attach count/chips, Ctrl+Enter send, an inline proposal card with labelled Accept, auto-opened review, saved status, and the unavailable-provider guard. Screenshots: `/tmp/forge-qa/forge-menu.png`, `forge-attach.png`, `forge-chat.png`, `forge-alert.png`.

## Decision requested

Act as the independent judge. Do not edit files, run providers, or make network/model calls; you may read the repository. For each finding R1–R4, B1–B4, G1–G4, W1–W4, K1–K4, return one verdict: **upheld** (must fix before ship), **partly upheld** (fix or document, with the residual risk named), or **not upheld** (the rebuttal is sufficient). Then:

1. Name the three highest-value remaining fixes, if any, with file:line evidence and a minimal change.
2. Say whether the combined rebuttal is honest and whether any concession is overstated.
3. Give a ship / ship-with-caveats / do-not-ship verdict for a loopback-only local developer tool, in at most 120 words.
4. Note anything a user would still reasonably call broken after trying the product for ten minutes.

Be strict about correctness and trust, but do not invent a multi-tenant requirement the product never claimed.
