# Forge debate: independent judge's verdict

The team kept editing during my review, and the brief (written at 07:28) is now partly out of date. I judged the files as they stood at 07:40. Several things improved while I was reviewing and I've credited them:

- A failed request is now left out of what later providers see.
- The error alert now sits inside the composer.
- Retry now restores the attachments as well as the text.
- The README now mentions that two CLIs receive the prompt on the command line.
- The Antigravity test no longer needs a real install.

I made no edits and sent nothing to any provider. I ran the test suite in an isolated environment (empty HOME, no inherited secrets, `node --test` called directly so npm makes no network calls), syntax-checked all three code files, and read the Playwright report and screenshots. I also searched the installed CLI binaries for the flags Forge passes, without running them; that check reaches outside the repo.

## 1. Verdicts

None of the 20 findings blocks shipping. 10 are partly upheld and 10 are not upheld.

| ID | Verdict | Reason |
|---|---|---|
| R1 | Not upheld | `cliPrompt` now throws a clear error instead of dropping the newest message (providers.js:136-138), and the test passes. |
| R2 | Partly upheld | The 30-message window plus a digest of the five newest older requests (index.js:132-133) is a deliberate budget, documented at README:21. |
| R3 | Not upheld | A proposal for an existing file that was never read is refused with a warning (index.js:146). The usability cost is fix 1 below. |
| R4 | Not upheld | Generation runs outside the lock (index.js:94-136). The test for reviewing another conversation passes in under 500 ms. |
| B1 | Not upheld | The lock is fixed. A failed request is now marked `failed` and left out of later context (index.js:132, :157), matching README:45. The one leftover: stopping the server mid-reply leaves an unmarked request that gets replayed. |
| B2 | Not upheld | Proposals built from a truncated file are refused (index.js:145), and the test passes. |
| B3 | Partly upheld | The conversation list returns summaries and messages store proposal ids (index.js:20, :87). There is no delete or retention, and every change rewrites the whole store (index.js:24). |
| B4 | Partly upheld | Antigravity runs with `--mode plan --sandbox` and OpenCode with `permission:"deny"`, both in a throwaway directory (providers.js:114, :180). This is tested only with mock binaries. The installed OpenCode 2.2.5 reads `"deny"` as deny-all (`{"*":"deny"}`); Antigravity's behaviour is unverified. |
| G1 | Not upheld | Inline cards, file-named labels, Applied/Rejected wording, an auto-opening review section, and the alert inside the composer are all present (webview.html:152, :221-259). Cosmetic only: each pending card appears twice. |
| G2 | Partly upheld | HTTP 401/403/429 errors now get specific messages (providers.js:67) and Retry works cleanly. All four CLI adapters throw away the CLI's own error text (providers.js:98-100, :120-123, :160-162, :187-199). There is no Cancel button. An old error entry can still wipe a typed message (webview.html:308-309). |
| G3 | Not upheld | Unavailable agents are disabled and show their reason, sending to one is blocked (webview.html:194-197, :299), focus is restored, and the README matches. Model rows under an unavailable agent stay clickable, which is how a user reaches its configuration. |
| G4 | Partly upheld | Attachment chips, the sticky composer and Ctrl/Cmd+Enter all work. Attachments beyond the 24,000-character total are dropped without notice (index.js:111). The user is never shown that a file was truncated. `@` autocomplete was neither built nor conceded. |
| W1 | Partly upheld | A `../x` path is now a warning (index.js:143). A `null` change (:142) or a target that can't be read (:146) still throws away the whole turn. |
| W2 | Not upheld | The digest takes the five most recent older requests (index.js:133), and the 70-message test passes. |
| W3 | Not upheld | README:63 matches the UI. Minor: README:31 implies OpenCode has usage windows, and the data comes from T3's `~/.t3/caches` folder (providers.js:62). |
| W4 | Partly upheld | During my review the suite was 27/28 in a clean environment, because the Antigravity test needed a real `agy` install. That was fixed at 07:40 and it is now 28/28. Tests that list providers still run any real claude, codex or opencode binary installed on the machine. |
| K1 | Partly upheld | Changing the base URL of a provider that already has a key now requires re-entering the key, over HTTPS or loopback (providers.js:65, tested). A base URL set before the key is entered still receives the key. The bundled code-server runs with `--auth none` (start-ide.sh:33). This is acceptable only because the product is scoped to a single-user machine. |
| K2 | Not upheld | Both session lookups use `Object.hasOwn` (index.js:22, :89), and `__proto__` returns 404 (tested). A similar unguarded lookup in providers.js:64-65 is harmless. |
| K3 | Partly upheld | Protected names are checked on every part of a path (index.js:28-30), and README:47-48 disclose that project context and command-line prompts are exposed. The attach picker still lists protected files such as `id_rsa` and `*.pem` (index.js:36). On this machine any local account can read another process's arguments, not only the same user (`/proc` has no `hidepid`). |
| K4 | Partly upheld | The CLI environment allowlist is tested (providers.js:11), and instruction files are labelled untrusted (index.js:134). The allowlist still passes `SSH_AUTH_SOCK` to the CLIs, and Codex's read-only sandbox does not limit what it can read. |

## 2. The three highest-value remaining fixes

**1. Refusals for large or skipped files send users in a loop.** This is the one most users will hit.
- **Evidence:** an attachment is cut at 20,000 characters (index.js:114) and then refused (:145). Line :150 always adds "Attach the file and ask again for a safe proposal." That advice is also given for protected paths (:143), which can never be attached. Attachments past the 24,000-character total are dropped by `if(budget<=0)break;` (:111) with no warning. If the model then edits a dropped file, the user is told to attach a file they already attached (:146).
- **Why it matters:** on a real repo, a file over about 20,000 characters (roughly 500 lines) gets a proposal only if it happens to fit the 40,000-character project context. A file over 40,000 characters never does. Re-attaching gives the same refusal every time, and the two-file demo workspace hides all of this.
- **Minimal change:** at :111, add a warning for each skipped attachment. At :150, give advice that fits each reason:
  - "not in context": attach the file and ask again.
  - Truncated: the file is over the 20,000-character limit.
  - Protected path: no advice.

  State the largest editable file size in README:21 and :37.

**2. One bad change still throws away a successful reply.** This is the leftover from W1.
- **Evidence:** at index.js:142, `typeof change.content` throws a TypeError if the model returns a `null` entry. The `read()` at :146 is unguarded and throws for an existing folder, a binary file, or a file over 1 MB (:35). A large `package-lock.json` is a realistic example. The error handler at :157 then marks the user's request as failed, with "Provider request failed: Only text files up to 1 MB are supported."
- **Why it matters:** the provider succeeded and the quota was spent. The reply text and every valid proposal are lost, and the provider gets blamed. W1 reported exactly this class of bug, and only `safe()` errors were fixed.
- **Minimal change:** change :142 to `if(!change||typeof change.content!=='string')continue;`. Wrap :146 in a try/catch that adds a warning instead of failing. Add a test with `[null, {path:'somedir',…}, {path:'ok.txt',…}]`.

**3. A provider with a saved key can't have its base URL changed from the UI.** The K1 fix caused this.
- **Evidence:** providers.js:65 now requires the API key in the same request as a base URL change. extension.cjs:7 (`configure()`) always sends exactly one field.
- **Why it matters:** Configure provider → Base URL always fails for a provider with a key ("Changing the base URL requires re-entering the API key"), and no UI path can send both. README:28 documents changing the endpoint as supported.
- **Minimal change:** in `configure()`, when changing the base URL of a provider that has a key, also prompt for the key as a password field and send `{baseUrl, apiKey}` in one request. Show the current base URL in the API-key prompt as well, which also exposes a pre-planted URL.

**Also worth doing:**
- Show the CLI's own error text (providers.js:100 and the other adapters). Error entries are already left out of provider context, so this text won't leak to other providers.
- Clear the prompt only if the server actually stored the turn (webview.html:303, :308-309).
- Remove `SSH_AUTH_SOCK` from the allowlist (providers.js:11).
- Change README:44 from "shared network" to "single-user machine".

## 3. Is the combined rebuttal honest?

Mostly yes. The fixes it claims are real and tested, and in several places the code now goes further than the rebuttal says. Where it overstated, or left something out, as written:

- **K3:** "noted in the README threat model" was false at 07:28; README:47 only appeared around 07:40. It also says "same user", but on this host anyone on the machine can read the command line.
- **K1:** "closes the direct key-redirect path" holds only when the key already exists. It doesn't mention base URLs set before the key, or that the new guard broke the UI (fix 3).
- **K4:** the environment list it gives leaves out `SSH_AUTH_SOCK`, `SHELL`, `USER` and `TERM`, which the allowlist also passes.
- **G2:** the "specific messages" apply to HTTP providers only. The CLI case isn't conceded.
- **G4:** "skipped/truncated files are named in a note" is untrue for attachments dropped over the budget. `@` autocomplete is silently missing from the response.
- **G3:** "unavailable agents are disabled" applies to the agent rows only. This is harmless.
- **W1:** the claim is accurate but narrow. The same bug class at :142 and :146 isn't mentioned.
- **B1:** the paragraph now contradicts the code, which excludes the failed request (index.js:132, :157). Harmless, but stale.
- **Evidence:**
  - "28/28" depended on the developer's machine; it was 27/28 in a clean environment until the 07:40 fix.
  - "Playwright 17/17, no console errors": the current report.json has 20 checks and two "404" resource errors, which the filter at smoke.mjs:135 removes.
  - The unavailable-provider check sets the provider in code (smoke.mjs:123) rather than through the menu.

## 4. Verdict

**Ship with caveats.** For a loopback, single-user tool the trust core holds:
- Accepting a proposal checks a hash of the exact text shown in the diff.
- Proposals built from partial or unseen files are refused.
- Protected paths and prototype-shaped session ids are rejected.
- The CLIs never see Forge's API keys.
- Reviews no longer wait on a slow provider.

The suite passes 28/28 in a clean environment. Under the documented threat model I found nothing that corrupts files or leaks secrets. The three fixes are small. At minimum, fix the reply-discarding `read()` and the base-URL dead end before calling this done, because both sit in code the rebuttal calls fixed.

## 5. What a user would still call broken after ten minutes

- **Big files can't be edited.** On a real project, any file over about 20,000 characters gets "Not proposed… attach the file and ask again", and attaching it changes nothing. The Anthropic API provider is also capped at 8,192 output tokens (providers.js:67), so a multi-file reply comes back as cut-off raw JSON with no proposals.
- **Long waits with little feedback.** CLI calls can run 120–180 seconds, and there is no Cancel button.
  - The sent text stays in the box, and the message isn't shown in the conversation until the reply arrives.
  - Closing the panel doesn't stop the request (extension.cjs:4).
  - The reply then waits for a full refresh that re-runs every CLI status check (webview.html:304 → providers.js:66).
- **CLI failures look like Forge bugs.** A Claude usage-limit error is shown as "Claude Code returned an invalid/error result" (providers.js:100).
- **Base URL changes fail** for any provider that already has a key (fix 3).
- **The Usage panel is empty** unless T3 Code has written `~/.t3/caches` (providers.js:62, :73).
- **Smaller rough edges:**
  - Conversations can't be deleted or renamed.
  - Each pending proposal is shown twice.
  - If the previous turn failed and the next send is rejected before it is stored, the typed message is wiped (webview.html:308-309). That happens with a paste over 20,000 characters, or a binary or protected file chosen in the attach picker, which offers them.
