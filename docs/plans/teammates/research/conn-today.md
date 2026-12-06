# Conn today: chat history, sessions, context, memory (as of main @ 6c62b23, 2026-12-06)

Read-only investigation. Paths are relative to `/home/xclore/Applications/conn`. Sizes in section 3 were
measured by requiring the shared modules and listing `mcp/server.js` tools from a scratch script
(`/home/xclore/.claude/jobs/ab525609/tmp/scripts/measure.cjs`, `mcplist.mjs`); tokens are chars/4.

---

## 1. Chat history

### Where each provider's transcript lives (Conn keeps no copy)

| Provider | Store | Conn reader |
| --- | --- | --- |
| Claude | `~/.claude/projects/<slug(cwd)>/<session>.jsonl`, written by the claude binary | `src/main/history.js`: `listSessions`, `readSession`, `search`, `deleteSession`, `forkBefore`, `listSubagents`/`readSubagent`. Header comment: "we list and replay those rather than keeping a second copy". |
| Codex | `~/.codex/sessions/...` rollouts | `src/main/codex-history.js` talks to a shared, idle-timed `codex app-server` via `thread/list` / `thread/read` (binds to protocol, not files); only `injectedHandoffs(file)` reads a rollout directly. Ephemeral threads skipped. |
| Cursor / Grok / Copilot / OpenCode | Each CLI's own store | `src/main/providers/acp-history.js` `createAcpHistory`: `session/list` to list, `session/load` replay folded by `foldUpdates` to read. No search. |

Conn-side stores about chats (all in Conn's data dir, `projects.DIR`, i.e. `~/.conn`), none hold transcript text:
- `chat-teammates.json` (`src/main/chat-teammates.js`): session -> `{ teammate, reply (200 chars), dir, at }`. The only link between a teammate and its chats.
- `chat-segments.json` (`src/main/chat-segments.js`): sessions of a chat that switched agent.
- `chat-titles`, `canvas-ids`, `completed.js`, `pinned.js`, `hidden-sessions.js` (parts of deleted chats), `memories.json` `hidden` (ACP review sessions).
- `usage.json` (`src/main/usage-ledger.js`): per-chat token/cost totals.
- Team messages ledger (`src/main/team-messages.js`): previews only, newest 1000 / 30 days.
- Routine runs ledger (`src/main/routines.js`): newest 2000 / 90 days.
- `src/main/chat-export.js`: on-demand Markdown export only.

`src/main/thread-read.js` (`createThreadReader`) is not a store: it replays the calling chat's sessions (all segments) off disk through `shared/replay.readThread`, cached by `stitch-cache.js`.

### Kept forever?
Not by Conn. Retention is each CLI's. Conn sets nothing (no `cleanupPeriodDays` anywhere in `src/`). Claude Code's default `cleanupPeriodDays` (30 days) deletes old `~/.claude/projects` transcripts at startup unless the user changed it (worth checking `~/.claude/settings.json`). Codex rollouts and the ACP stores follow their own rules. Deleting a chat in Conn (`src/main/delete-chat.js`) deletes the CLI sessions themselves.

### Can Conn read every past chat of a teammate?
- The window: yes, for chats whose folder is open. A teammate's list is `teammateChats(id)` in `src/renderer/ui/shell/rail-store.js`: walks `folders()` (open folders only) and keeps rows tagged with that teammate, newest first. Rows come from `sessionsIn(dir)` in `src/main/index.js` (~L313), which calls every provider's `listSessions(dir)` and attaches `chatTeammates.get(id)`.
- `teammateLatest()` (`src/main/index.js` ~L1424) reads `chat-teammates.json` across all folders, but only to find the newest chat per teammate (rail preview, phase 3 target).
- The `Conversations` dropdown (`src/renderer/ui/App.jsx` ~L1390) shows `teammateChats(...)`, pinned first, capped at 20 rows, plus "New conversation".
- The agent: no. `conn_thread_read` reads only the calling chat ("Only the calling chat is read", `thread-read.js`). No tool lists or reads a teammate's other chats.

### Search across past chats
- UI only: palette search via `agent:search` (`src/main/search-handler.js`, `createAgentSearch`), across open folders, Claude (`history.search`: ripgrep over the newest 500 files / 64 MB per folder, user and assistant text only, skips compact summaries and sidechains) and Codex (`codex-history.search`, cached words per thread). ACP providers are `titleOnly`. Results: up to `LIMIT` hits with one snippet each. Not scoped to a teammate, no tool for agents.

---

## 2. Session model

- One chat key = one CLI session, resumed in place. `ensureAgent` (`src/main/index.js` ~L1445) reuses a live session; otherwise starts one with `resume: <last session id>`.
  - Claude: `sdk.query({ resume, forkSession: false, ... })` (`src/main/agent.js` `#boot`), same jsonl grows.
  - Codex: `thread/resume` vs `thread/start` (`src/main/codex.js` ~L251).
  - ACP: `session/load` vs `session/new` (`src/main/providers/acp-session.js` ~L337).
- Parking: when the panel moves off an idle chat it resets the session (`agent.reset(key, { idleOnly: true })`, `useAgent.js` ~L1564); the next message resumes it. Context is identical, but the prompt cache is usually cold after 5 min, so the first turn after a resume re-reads the whole history at cache-write price.
- No limits from Conn: no `maxTurns` (only the review runner sets `maxTurns: 1`), no compaction options, no context budget. A session grows until the CLI compacts it:
  - Claude: the CLI's own auto-compact (settings come from `settingSources: ['user','project','local']`). Conn draws `compact_boundary` as "context compacted, Nk down to Mk" (`useAgent.js` ~L660). The jsonl keeps the pre-compact lines, so the full transcript stays on disk; the model only sees the summary.
  - Codex: app-server's own auto-compaction. Conn passes nothing, and `codex-history.js` drops compaction notices from replay.
  - ACP agents: whatever each CLI does; Conn just shows the `usage_update` reading.
- `/compact`: no Conn UI. Claude's built-in slash commands, `/compact` included, come through the live catalog (`src/main/catalog.js` ~L459) and are sent as text.
- Who resumes what:
  - Person: clicking a teammate opens its newest chat (`teammateLatest`). Unless they press "New conversation", everything piles into one ever-growing session that gets compacted.
  - Phase 3 messages: go to the receiver's newest chat (spec 03 "Which chat gets it", `team-messages.js` `send` -> `relay.forward`). They grow that same session, or start a new one if another window holds it.
  - Phase 4 routines: `chat.kind` is `'new'` by default (`shared/routine.js` `normalize`), so every run pays the full fixed overhead below plus a cold cache, and knows nothing from earlier runs except the memory block. `'keep'` resumes one chat, which grows and compacts.

---

## 3. What is injected per session, and what it costs

Assembled in `ensureAgent` (`src/main/index.js` ~L1471-1492) for Claude and Codex:
`[codex computer note], teamNoteFor, routinesNoteFor, memoryNoteFor, teammateInstructions`.
Claude puts this on `systemPrompt: { preset: 'claude_code', append }` after the browser `INSTRUCTIONS` and `COMPUTER_INSTRUCTIONS` (`agent.js` `#appended`). Codex puts it in `developerInstructions` after `CODEX_INSTRUCTIONS` (`codex.js` `developer()`). ACP agents get `[computerNote, teamNote, routinesNote, memoryNote, instructions]` in front of the first message, and only when not resuming (`useAgent.js` ~L1194-1213). That text is stored in their transcripts.

Measured sizes (chars):

| Piece | Chars | Source |
| --- | --- | --- |
| Browser INSTRUCTIONS (Claude append) | 1,060 | `shared/browser-tools.js` |
| CODEX_INSTRUCTIONS | ~400 | `codex.js` L127 |
| COMPUTER_INSTRUCTIONS (if computer) | 730 | `shared/computer-tools.js` |
| Team note (3-person team) | ~390 | `teamInstructions` |
| Routines note | 78 | `routinesNote` |
| Memory note | 284 | `memoryNote` |
| Skills note | 109 (none), ~1,760 (30 skills, capped 20 listed / 1,500) | `skillsNote` |
| `<conn-memory>` block | 0 to 4,000 (budget) | `memoryBlock` |
| Teammate instructions | 0 to 8,000 (`INSTRUCTIONS_MAX`) | `shared/teammate.js` |
| Claude always-loaded tool defs: 10 browser tools | 3,044 | `ALWAYS_LOADED` |
| plus team tool (always) | 639 | |
| plus 3 routine tools (all `alwaysLoad: true`) | 3,916 | `agent.js` L240 |
| plus memory tools (only `remember` always) | ~500 of 2,253 | |
| plus thread tool, computer tools (only screenshot always) | deferred | |
| All 29 browser tool defs (if tool search off) | 7,630 | |
| Conn MCP server for Codex/ACP, teammate chat, all features | 48 tools, 21,035 chars tools/list + 1,101 instructions | `mcp/server.js` |
| Same, plain shell | 30 tools, 10,418 chars | |

Fixed overhead Conn adds at teammate session start (not counting the CLI's own system prompt, built-in tools, CLAUDE.md or the user's MCP servers):
- Claude: about 2.5k-3k chars of notes plus the memory block (up to 4k) plus instructions (up to 8k), plus about 8k of always-loaded tool defs. That's roughly 2.5k tokens minimal and about 6k tokens at the caps. The `claude_code` preset and built-in tools add their own ~15-20k (not Conn's).
- Codex / ACP: about 22k chars of MCP tool list (~5.5k tokens) plus the same notes, block and instructions. About 6.5k tokens minimal, about 9.5k at the caps.

Stability (prompt cache): fixed for the session's life. The spec (05 section 5, "When it is refreshed") chose this on purpose so it doesn't bust caching. Notes saved mid-session are not re-injected. But the block changes between sessions whenever any note changes, is pinned or ages (the `count="N"` attribute, the dates, newest-first order). So the first request of each new or resumed session is a cache miss on the system prompt anyway. Parking already makes resumes cold. Routine `'new'` runs are always cold.

---

## 4. Cost / usage visibility

- Per chat meter under the composer: `src/renderer/ui/components/usage-meter.jsx`, "N% · $x". Accounting comes from `modelUsage` in result messages (`src/renderer/ui/lib/usage.js`; banked across parked queries; list-price fallback; codex unpriced). Context % is the last main-thread request size against the window. When the popover is open, it asks main for `agent.contextUsage()` (Claude `query.getContextUsage()` with categories and deferred tools, `agent.js` L610; Codex `modelContextWindow` from `thread/tokenUsage/updated`; ACP `usage_update` used/size). So window fullness is known per live chat, but only when shown, and nothing acts on it.
- Usage page (`src/renderer/ui/components/usage-page.jsx`): per-chat totals from `usage.json` plus `src/main/usage-history.js`, which re-reads Claude/Codex transcripts from the last 30 days (`KEEP_MS`). Plan windows come from `src/main/plan-limits.js`.
- Not tracked: review-pass cost (spec defers to phase 8; `memories.json` keeps `kind: 'review'` and session only); per-teammate rollups; routine cost (ledger marks `source: 'routine'` for phase 8).
- Compaction UI: only the "context compacted" line after the fact, and `/compact` sent as text via the CLI's slash menu. No auto "start fresh with summary", no warning threshold.

---

## 5. Phase 5 memory specifics

- Limits (`LIMITS` in `src/shared/memory.js`): 100 notes per teammate; 3-300 chars, one line; block 4,000 chars (pinned first, then newest; overflow counted "N older notes are not shown here; list_memories finds them"); near-dup 0.8 word overlap (5+ words); secrets refused (`looksSecret`). Skills (`SKILL_LIMITS`, `shared/memory-tool.js`): 30 per teammate, 8,000-char body, 20 listed in the note.
- Store: `memories.json` in the data dir (`src/main/memory.js`), mode 600, merged by id; skills in `~/.conn/teammates/<id>/skills/<name>/SKILL.md` (`src/main/teammate-skills.js`), loaded as a local plugin for Claude.
- Writers: the teammate's `remember` / `update_memory` tools (in-process for Claude, `mcp/server.js` with `CONN_MEMORY=1` for others), the person in the Profile, and the review pass.
- Review pass (`src/main/memory-review.js` `createReviewer`): `turnEnded` counts finished, non-failed turns per chat. Every `every` turns (default 6, range 3-20, setting `memory.every`) it waits for 20 s idle. One runs at a time per process, queue of 10. On demand via the palette and Profile "Review recent chats". Turn counts reset on restart; the read mark is persisted per session (`reviews`, 90 days).
  - Model: Claude `haiku` via one-shot `query` (`persistSession: false`, no tools/MCP/settings, `maxTurns: 1`), falling back to the chat's model once. Codex: an ephemeral read-only thread on the smallest `-mini` model, else the chat's model at low effort. ACP: a fresh plan-mode session on the teammate's own model, hidden from the lists but possibly left in the CLI's store.
  - Reads: `readThread(chat)` -> entries after the mark -> `reviewTurns`. Only `kind: 'message'` user/assistant text, wrappers split off. Each item cut to 2,000 chars, newest kept first up to 24,000 chars total. Output: at most 3 adds/replaces per review, JSON.
- Not remembered: tool calls and results (file contents, command output, pages, diffs), thinking, subagent text. Anything older than 24k chars of dialogue since the last mark (if 6 turns produce more, the oldest are skipped for good, because the mark advances to the last item). Anything after the 3-proposal cap. Long reasoning or decisions made inside tool-heavy turns that the reply text doesn't spell out. Anything the model doesn't think "lasting". Notes past 4,000 chars of block are only reachable if the teammate calls `list_memories`. Memory is per teammate, not shared with the team (non-goal).

---

## 6. Gaps vs "remember everything always"

1. Transcripts aren't Conn's and aren't guaranteed to persist. Claude's default 30-day `cleanupPeriodDays` can delete old teammate chats. Conn neither sets it nor archives anything (`history.js` deliberately keeps no copy). ACP/Codex retention is theirs. Deleting a chat deletes the CLI sessions (`delete-chat.js`).
2. A teammate can't reach its own past chats. `conn_thread_read` is limited to the calling chat (`thread-read.js`). There's no `search_my_chats` / `read_chat` tool, no per-teammate index.
3. Search is UI-only, open-folders-only, Claude and Codex only (ACP is title-only), and only the newest 500 files / 64 MB per folder (`history.js` `SEARCH_FILES`, `SEARCH_BYTES`). Not filterable by teammate.
4. The teammate chat list depends on open folders (`teammateChats` walks `folders()`). `chat-teammates.json` knows every chat's dir but is only used for the newest one. Conversations shows 20.
5. Compaction loses detail from live context (Claude auto-compact, Codex auto-compaction). Nothing from Conn is put back after a compact (no memory re-injection, no pointer to the pre-compact items). The one long "newest chat" that phase 3 and the person keep using is exactly the one that compacts most.
6. The memory is a thin summary: 100 x 300 chars, only 4k injected, written from dialogue text only. Tool outputs, files touched, commands run, artifacts, and decisions inside tool turns are never captured. Review windows larger than 24k chars drop their oldest turns permanently (the mark advances).
7. There are no episodic summaries. Nothing records "chat X on 4 Dec was about Y, decided Z". Routine `'new'` runs start blank apart from the 4k block. ACP resumed sessions never get a refreshed block (the preamble goes only on the first message).
8. No context management policy. No `maxTurns`, no threshold-based "roll to a new session with a summary", no warning. Fullness is known (`contextUsage`) but only drawn in the meter popover.
9. Cache and cost: the per-session prefix is stable within a session but changes whenever memory changes, and parking or routines make most session starts cold. Codex/ACP teammates carry ~21k chars of MCP tool list every request. Review cost and per-teammate cost aren't shown (phase 8).
10. Cross-provider continuity exists only within one chat (handoff copies missed turns verbatim, up to the target's budget, `shared/handoff.js`). Across chats only the memory block carries over, and the review runs on the teammate's current CLI.
