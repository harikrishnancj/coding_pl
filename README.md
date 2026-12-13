# REZE — a local Code OSS IDE with a multi-provider assistant

REZE runs the real Code OSS workbench through pinned code-server 4.145.2: native file explorer and file operations, Monaco editors and tabs, search, Git UI, integrated shell terminals, debugger UI, and Open VSX extensions. REZE itself is a VS Code extension inside that workbench: persistent conversations, provider switching, file attachments, usage limits, skills, proposal review and checkpoints.

## Start locally

Requires Linux x86_64, curl, tar, Node 22+ and npm. In this environment Node is installed at `.runtime/node-v22/bin`:

```sh
export PATH="$PWD/.runtime/node-v22/bin:$PATH"
npm run setup:ide
npm run ide
```

Open **http://127.0.0.1:8123**. The backend runs on 127.0.0.1:3001. `IDE_PORT`, `PORT`, `IDE_WORKSPACE` and `IDE_DATA_DIR` can be overridden; defaults preserve `workspace/` and `.ide-data/`. IDE preferences and installed extensions persist in `.runtime/user-data` and `.runtime/extensions`. Setup is repeatable and verifies the code-server download SHA256. Upstream licenses are retained; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

For the compact browser studio, run `PATH="$PWD/.runtime/node-v22/bin:$PATH" npm run dev` and open **http://127.0.0.1:5173**. It uses the same local workspace and API, with a text editor, provider setup, conversation history, attachments, usage, skills, reviewable proposals and checkpoints. Configure API providers from the assistant panel; keys stay in the local server configuration. The full Code OSS workbench remains available through `npm run ide`.

Use **REZE: Open REZE Chat** from the Command Palette if the panel is closed. Open or create files in the Explorer; open a shell from Terminal → New Terminal. The assistant operates on the configured workspace, so restart with `IDE_WORKSPACE=/absolute/project/path` to change projects. This is a local single-user app: the unauthenticated workbench intentionally binds only to loopback.

## Providers, shared history, attachments and usage

One conversation can switch providers at any point. Every turn is stored in a canonical transcript. Each provider receives the most recent 30 messages plus a digest of the five most recent earlier user requests, **including attached file contents and `@path` mentions inside that window**. Older assistant replies and their attachments are not replayed, so keep long-lived requirements in a recent message or in `AGENTS.md`. Switching to Claude Code, Codex, Antigravity, Ollama, OpenRouter or an API provider does not start over or erase anything. Model choices are remembered per provider; selected skills belong to the conversation. Attachments are capped at 40,000 characters per file and 80,000 characters total; anything cut off is marked in the transcript and the reply.

Conversations can be renamed and deleted from the **More** menu. A running provider call shows **Cancel**; cancelling stops the CLI or HTTP request, keeps the interrupted turn visible, and excludes it from later provider context. Closing the panel also aborts its running request. The message appears in the transcript immediately, before the provider replies.

- **Claude Code CLI** (`claude`): authenticated subscription; runs headless with tools disabled in a disposable directory. Proposals only.
- **Codex CLI** (`codex`): authenticated ChatGPT subscription; runs headless in a read-only sandbox. Proposals only.
- **Antigravity CLI** (`agy`): authenticated Google account; runs headless in plan mode with the terminal sandbox enabled, in a disposable directory. Proposals only. Models include Gemini and Antigravity-hosted Claude/GPT-OSS.
- **Ollama** (`ollama`): lists models installed locally; pull models in the integrated terminal.
- **OpenCode CLI** (`opencode`): uses the OpenCode CLI and its free hosted models (or paid providers added with `opencode auth login`); runs headless with JSON events in a disposable directory and all tool permissions denied. Proposals only.
- **OpenRouter / OpenAI / Anthropic API / OpenAI-compatible**: enter a key or endpoint with **Configure provider**.
- **Demo**: deterministic offline example for trying the review flow.

The **Usage & limits** panel shows the same session/weekly windows T3 reports for connected CLIs (Claude, Codex, Antigravity), including reset times and reset credits, read from the local CLI caches. OpenCode and API providers do not publish quota there; the panel says so instead of leaving a blank area. The selected provider's windows also appear under the composer's model pill. OpenRouter limits appear when a key is configured; API-key providers do not expose quota here and link to their dashboards instead.

To pass context, attach files in **Context & attachments** or type `@path/to/file` in a message. Attachments, mentions, skills, proposal decisions and model choices persist with the conversation.

## Structural index (built in, on by default)

REZE builds a structural map of the workspace itself on startup. It parses imports and exported symbols for JavaScript, TypeScript, Python, Go and Rust, and a generic pattern set for other text files, then records directories and how often each file is imported. There is no model call, no network request and no Python or Graphify dependency; the index is computed in Node and stored in `.ide-data/graph.json`. A restart restores it and only rebuilds when a file's modification time or size changed (checked at most every four seconds).

That index is used automatically for every provider call, not through a separate tool:

- **Ranking instead of alphabetical walks.** Files are scored by query-token and path matches, exported-symbol matches, attachment and `@`-mention seeds, one- and two-hop import neighbours, shared directory clusters, and centrality. The highest-scoring files fill the 60,000-character project context first, so a deep relevant module is no longer dropped because a filler file sorts earlier.
- **A compact code map.** An additional 8,000-character map (separate from the file budget) lists the connected files, their imports and their most relevant symbols, so the model can propose a targeted `oldText`/`newText` edit for a file that was too large to include in full.
- **Honest edge labels.** Edges parsed from source are labelled `EXTRACTED`; relations inferred from shared symbols or directories are labelled `INFERRED` and may be wrong. Graphify's `AMBIGUOUS` edges are dropped rather than presented as fact. The prompt tells the model the same thing.
- **Optional Graphify interop.** If `graphify-out/graph.json` or `graphify-out/graph/graph.json` exists, its nodes, links and communities are imported read-only and merged into the map. A malformed file is ignored and the failure appears in the index status; the native index keeps working. REZE never runs Graphify itself.
- **Visible, not hidden.** The topbar index chip shows file and link counts (plus Graphify when imported) and its tooltip names the parsed-import counts, directories, build time, most-connected files and any Graphify error. **More → Rebuild index** forces a rebuild. `GET /api/graph` and `POST /api/graph/refresh` expose the same status.

The index is a relevance and description aid. It does not grant the model tools, does not read protected paths, and does not replace reviewing the diff. Very large workspaces are capped by the file-count and parse-size limits, and a failed index build falls back to the original file order instead of blocking chat.

## Review flow and checkpoints

Changes proposed by any provider appear inline under the reply and as an index in the **Review proposals** section, with **Open diff**, **Open file**, **Accept** and **Reject**. Saves and accepts require the original content hash, so stale changes return a conflict instead of overwriting disk edits. Two proposal forms are supported: a complete replacement (`content`) and a targeted edit (`oldText`/`newText`). Targeted edits work on files of any size up to 1 MB without sending the whole file: the old text must match the current file exactly once, and the result is still shown as a full before/after diff. A whole-file proposal is refused when its target was only partly in context or was never read; ask for a targeted edit instead. Accepted assistant edits are recorded as before/after checkpoints per conversation and can be restored when the file still matches. Native editor and terminal changes are ordinary filesystem edits; use Git for durable history.

## Storage, security and limits

- Sessions, proposals, checkpoints and provider settings persist in `.ide-data/`; keep that directory outside your project. API keys stay on the server and are never sent to the browser. The conversation list is a summary; full transcripts and diffs load on demand.
- Credentials for Claude Code, Codex and Antigravity remain in their own CLIs (`claude auth`, `codex login`, Antigravity sign-in). REZE never copies them.
- Path traversal, hidden credential paths (`.env*`, `.ssh`, `.aws`, `.npmrc`, `.netrc`, `credentials.json`, keys and certificates), protected directories and symlinks are rejected. This is not an OS sandbox against a hostile local process racing filesystem operations.
- No user authentication or encryption of local chat history. This is designed for a single-user machine: keep the service on loopback, protect local data with OS permissions, and never expose ports 3001 or 8123 to a shared network.
- CLI providers are proposal-only. Claude runs with tools disabled, Codex with a read-only sandbox, Antigravity in plan mode with its terminal sandbox, and OpenCode is configured with all tool permissions denied. CLIs receive only a minimal environment, so REZE's API keys are not inherited by child processes. A slow provider call does not block reviews or other conversations; a failed or cancelled turn stays visible in the transcript but is excluded from later provider context. Codex's read-only sandbox prevents writes but does not restrict reads, so run REZE on a machine or account whose files the agent may read.
- A provider whose API key is configured cannot be pointed at a new base URL without re-entering the key, and keyed providers require HTTPS or a loopback host.
- When a CLI agent fails, its error is shown with a short trimmed diagnostic (for example a usage-limit or sign-in message). Secret-shaped values in that text are redacted, and failed-turn text is excluded from later provider context.
- Antigravity and OpenCode receive the prompt as a command-line argument, so another process running as the same user can read it from the process list. Claude and Codex receive it on stdin. This is a same-user local exposure, not a remote one.
- Very large repositories are not fully indexed. Project context is capped at about 60,000 characters and is sent to whichever provider you select, just like your messages and attachments. Files outside that budget are not used to build a whole-file proposal; use a targeted `oldText`/`newText` edit for them. Proposal targets may be up to 1 MB, and text files over that limit cannot be edited through the review flow.
- Usage data reflects the last local CLI check and the provider's own reporting. Providers can change or omit limits. When no local cache exists, the Usage drawer says so instead of staying blank.
- Anthropic API replies request up to 16,000 output tokens by default (set `FORGE_MAX_OUTPUT_TOKENS`, 1,024–64,000). A reply that is still cut off keeps any complete proposals and adds a warning.

## Tests

```sh
npm test
```

Covers path/symlink and credential-path rejection, prototype-shaped session ids, conflicts, persistence across restarts, interrupted-turn repair, skills, cross-provider history, attachments and mentions, usage-window parsing, session summaries, rename/delete, lock release during generation, failure recording, truncated/unseen-file refusal, targeted `oldText`/`newText` edits on large files, truncated-reply salvage, keyed base-URL re-entry, the CLI environment allowlist, and the Claude, Codex, Antigravity and OpenCode adapters with mock binaries and isolated CLI discovery. Paid APIs and live quotas are not exercised by the suite.

With the IDE running, `node scripts/smoke.mjs` drives the panel in Chromium through Playwright and verifies the model menu and limits, disabled unavailable agents, the chat mode selector, attachments, `@` suggestions, Ctrl/Cmd+Enter, an inline proposal, the review index, the usage drawer, rename/delete controls, the idle Cancel state, Accept, the checkpoint and the on-disk write. If Playwright is not a local dependency, set `PLAYWRIGHT_MODULE=/path/to/node_modules/playwright`; set `PLAYWRIGHT_CHROMIUM` if the browser path differs. It writes screenshots and `report.json` to `/tmp/forge-qa` and exits nonzero if a check fails or the REZE view cannot be found. The workbench itself requests two `vsda` assets that code-server does not ship; those 404s are outside REZE and are reported separately from app console errors.


## REZE chat placement and native chat distinction

REZE Chat contributes a secondary-sidebar view (right side), an editor-title action and a status-bar entry. It reveals once on first activation. The model pill is always visible and opens the **Agent & model** menu, which lists agents, their models and the selected agent's usage limits. The Settings drawer holds the connection summary and **Configure provider**. The model field accepts custom IDs; a custom ID only works when the selected provider supports it, including Fable. Ollama, Codex, OpenCode and Antigravity catalogs come from their local services/CLIs/cache; API providers may offer configured defaults rather than complete catalogs.

The installed Code OSS workbench source exposes chatParticipants and languageModelChatProviders extension points. This change does **not** register a native chat participant or language-model provider: REZE's history, reviewed proposals and checkpoints remain in its own webview. It does not replace GitHub Copilot's private Agent/Model controls or claim that CLI agents are native Copilot models. Copilot and unrelated extensions are not disabled by the launcher.

## Chat modes

Each conversation has a mode, shown beside the model pill and persisted per conversation:

- **Agent** (default) — every proposed edit queues for review; accept or reject each one.
- **Ask** — read-only answers. Any edit the model returns is discarded with a note naming the mode.
- **Plan** — the model returns a step-by-step implementation plan instead of edits; returned edits are discarded with a note. Pairs naturally with Antigravity's own plan mode.
- **Auto** — proposals that already passed the safety checks are applied automatically, capped at 8 per turn (`REZE_AUTO_MAX_EDITS`), each recorded as a restore checkpoint. Anything beyond the cap or an apply that fails the hash check waits for manual review.

Protected paths (`.env*`, `.git`, `.ssh`, `.aws`, keys and certificates) are never written in any mode, and CLI agents keep their proposal-only sandboxing. The transcript records the mode used for each turn.

Tests use env-based Node shebangs because an absolute Node executable path containing spaces is not a valid Linux shebang interpreter. Run tests with the persistent Node directory on PATH.

The command center is restored, but its internal menu is not a public extension contribution in this installed build. REZE uses the supported editor-title button (visible with an editor open), Command Palette and status bar instead. Visual interaction verification was blocked by collaborative preview snapshot timeouts.

Effort options come from verified sources: Claude Code exposes Low, Medium and High; Codex levels come from each installed model descriptor; Antigravity models with a `-high`/`-medium`/`-low` variant expose those three levels and the selection rewrites the model variant. OpenCode uses Provider default because its model variants are not verified. No unsupported effort is silently asserted.

Attachment-based full-file proposals require the entire file within 20,000 characters and the 24,000-character total attachment budget. Automatic project context can include a larger complete file within its 40,000-character total budget; partial files cannot be replaced safely. Reduce attachments or split large files before retrying. This unauthenticated tool is scoped to a single-user machine.

## Markdown skill library

Set `IDE_SKILL_VAULT` to a dedicated local Markdown folder and restart the server. The default is `~/.forge/skill-vault`, outside the project. See `samples/skill-vault` for validated, non-sensitive examples; these are not enabled automatically. No Neo4j service or Obsidian installation is required.

REZE discovers deliberate `SKILL.md` documents and explicitly marked skill Markdown, rather than treating every vault note as instructions. A bounded local matcher uses document metadata, project technology and task terms to suggest skills with matching evidence. Scores indicate heuristic relevance, not truth or confidence. The Skills drawer also supports manual browsing when the matcher misses.

Review suggestions before sending: inspect exact content and source, apply your selections, or skip. Approval is specific to the document content hash, source, workspace and conversation; it persists with the session across provider switches and restarts. Edited or missing documents cannot retain active approval. Declines suppress repeated matching suggestions within the applicable scope; active skills can be revoked. Only approved content enters the model prompt. Approval does not grant scripts, tools, commands or network access, and accepting code changes remains a separate decision.

This is a Markdown compatibility subset, not a general YAML or Obsidian engine. Name, description, tags and technology metadata support local discovery; `[[related-skill]]` references are descriptive and do not load or approve dependencies. The sample documents show the supported authoring pattern. Scanning is capped at 2,000 entries, 300 files, eight directory levels, 64 KiB per document and 2 MiB aggregate. Symlinks and escaping paths are rejected. A configured vault within the project is excluded from ordinary project context and attachment reads.

Existing `.claude/skills`, `.agents/skills`, and `.opencode/skills` libraries use the same explicit approval boundary. Previously selected IDs alone are not approval. Project-root `AGENTS.md`, `CLAUDE.md` and `SKILL.md` retain their existing role as project instructions; they are distinct from optional vault skills. As before, these instructions are untrusted coding context, not execution authorization. This local application is not an OS sandbox against a hostile same-user process.

## REZE naming and compatibility

REZE is the product name. Existing `forge.*` extension IDs, `FORGE_*` environment variables and `~/.forge/skill-vault` remain stable for compatibility with saved settings and skill approvals. Conversation data stays in `.ide-data`.

### REZE themes

Open **REZE: Choose Theme** from the command palette, or the **Themes** control beside the top command centre. The gallery includes 24 original palettes across REZE, Cyberpunk, Vintage, Dark, Light, and Popular-inspired collections. Search, filter by light/dark, or save favourites. Preview changes the workbench and chat; Apply keeps the selection. Cancel preview or close the gallery to restore the last applied theme. Follow system uses Midnight Bloom at night and Porcelain in light mode; Reset theme restores Dark Modern.

Palettes and their native VS Code theme contributions live in `extension/themes/`. Restart the IDE after adding theme contributions. Gallery browser verification: `PLAYWRIGHT_MODULE=/path/to/playwright node scripts/theme-smoke.mjs` (uses the same Chromium prerequisite as `scripts/smoke.mjs`).

The pinned Code OSS build exposes the title-bar theme control through scripts/patch-titlebar.cjs. Startup reapplies this idempotent patch. Review its contribution-point anchor after a Code OSS upgrade if startup reports an unsupported build.

### Welcome screen

First run opens a **Welcome to REZE** tab (reopenable with **REZE: Welcome** from the palette): quick actions for chat, themes, provider setup and the command list, plus an overview of proposals, checkpoints and the local structural index. The startup checkbox is off by default, so the page opens only on the first launch unless you opt in. The choice is stored in extension global state, which only persists across graceful shutdowns — after a hard kill the welcome may reopen once.
