# How OpenBot and Rakazo handle memory, context budgets and chat history

Researched 2026-12-06 from each project's source code (shallow clones, read only, nothing run).
Mechanisms are described in my own words. OpenBot is PolyForm Noncommercial: use its ideas only, never its code or wording.
Rakazo is Apache-2.0.

## Sources

- OpenBot: https://github.com/nightly-labs/openbot, commit `46aa7093d445fc4aa079ef2a83012a5fdfa60947` (2026-12-05), package version 0.85.0, LICENSE is PolyForm Noncommercial 1.0.0. This is the Synthetify / nightly-labs desktop app ("local-first desktop workspace for persistent AI teammates"). It is not Intel's robotics OpenBot and not CopilotKit's MIT OpenBot.
- Rakazo: https://github.com/elie222/rakazo, commit `9220a88751eb7bb54cc75acd82d3b6a72aa05c32` (2026-12-05), desktop 0.20.0 (CHANGELOG 2026-12-03), Apache-2.0.
- Rakazo docs read: `docs/memory.md`, `docs/context-and-evals-tasks.md`, `docs/evals/history-findings.md`, `docs/evals/history-retrieval-offline.md`, `docs/self-host-models.md`, `docs/bots-and-chats.md`.
- OpenBot screenshot `~/Pictures/conn-references/openbot-tour/15-server-memory.png`. It shows the Settings, Memory page: "Memories per agent: 256", "Memory review: Every 20 turns", "Skill learning: Automatic", and a "Learn from my browsing" toggle. `28-memory-saved.png` turned out to show the Threads list, with nothing about memory.
- The local OpenBot AppImage was not extracted, because the public repository is complete.

Local clones: `/home/xclore/.claude/jobs/ab525609/tmp/research/repos/{openbot,rakazo}`.

## The architectural difference that matters most for Conn

- **OpenBot drives agent CLIs, as Conn does:** Claude Code, Codex app-server, OpenCode, Grok, Pi, ACP agents and others. It cannot control what the CLI sends to the model on each call. Its levers sit around the CLI:
  - what it puts in the system prompt or the turn message;
  - its own tools, exposed over its MCP bridge;
  - when it compacts, or rotates the CLI session.
- **Rakazo runs its own agent loop**, an embedded Pi runtime that calls model APIs directly. It builds every request itself, so it can choose message by message what goes in.
  - It can also use the Claude Code CLI or `opencode acp` as a "model only" backend on single-user servers. In that mode it turns off the CLI's own tools and resumes the CLI session so the prompt cache carries over (`docs/self-host-models.md`, sections "Claude Code CLI" and "OpenCode CLI").

For Conn, OpenBot's design is the one you can copy almost directly. Rakazo's design is the better reference for history retrieval and for cost reasoning.

---

## OpenBot

### Memory model

- **Storage:** SQLite through `node:sqlite`. The main table is `projection_agent_memories` (agent_id, memory_id, text, origin manual|automatic, source_turn_id, site, timestamps). Alongside it:
  - `agent_memory_selections` (memory_id, inclusion essential|searchable, user_controlled, revision);
  - an FTS5 table `agent_memory_search` (migration `src/backend/migrations/0032-agent-memory-selection.ts`).
  - Code: `src/backend/memory-store.ts` (shared base), `src/backend/agent-memory-store.ts`, `src/backend/agent-memory-selection.ts`.
- **Unit of memory:** one short fact per row.
  - Maximum 500 characters (`INPUT_LIMITS.agentMemoryText`).
  - A per-agent cap on the number of memories, which the user can set to 64, 128, 256 (the default) or 512 (`AGENT_MEMORY_LIMITS` in `packages/contracts/src/ipc-agent-memories.ts`).
  - Hitting the cap refuses the save; the agent is told to merge or forget first.
  - No embeddings or vectors anywhere in the backend.
- **Scopes:**
  - per agent;
  - per channel (group chat; `projection_channel_memories`, cap 32): in an "isolated" channel, `remember` writes a channel memory instead of the agent's own;
  - per messaging connection (Telegram, Slack and so on, cap 32);
  - "site memories": facts about how a website works, tagged with a host and shown when the agent browses that host (`forHost`, maximum 5 per host).
- **Two tiers:** each memory is either **essential** (put in every prompt) or **searchable** (found only through search).
  - Essential memories share an **8,192-byte budget**, measured on the serialised block (`AGENT_MEMORY_CONTEXT_BUDGET_BYTES` in `packages/contracts/src/agent-memory-context.ts`).
  - When the tiers are first set up, manual memories fill the budget first, then the newest automatic ones; the rest become searchable (`initializeAgentMemorySelection`).
  - The user can pin a memory as essential or searchable. A user choice is locked (`user_controlled`): the agent cannot change it and cannot delete a user-written memory.
- **How memories get created**, three ways:
  1. **Agent tools** (`src/backend/agent/agent-memories.ts`, `memory-tool-inputs.ts`): `remember` (text, optional memoryId to update, inclusion, site), `forget_memory`, `search_memories`, `list_memories`, `set_memory_inclusion`.
     - Changes are *staged* during the turn and committed only if the turn succeeds.
     - Every change is checked against the revision it read (optimistic concurrency).
  2. **Background "memory review"** (`src/backend/agent/memory-review.ts`, `memory-review-prompt.ts`). This is the automatic extraction pass. It fires when either:
     - every N counted turns (setting `MEMORY_REVIEW_INTERVALS` = off, 10, 20 (the default) or 40); or
     - after 15 minutes idle, once at least 3 turns have built up; and also when the chat is cleared.
     It works like this:
     - It reads the chat **since a saved cursor** (`memory-review-cursors.ts`), capped at the latest 200 messages. Only new messages are ever reviewed.
     - If the agent itself saved a memory during a turn, the counter resets, so work is not duplicated.
     - It sends the reviewer the current memories: all essential ones, plus the searchable ones that share the most words with the chat, up to about 12,000 characters (`reviewedMemories`).
     - The model answers with strict JSON listing at most 20 add, update or forget operations. "Most chats need no change" is the expected answer.
     - The rules ask for durable facts only: no task progress, no logs, no how-to steps (those become *skills*). Standing rules ("always", "never") belong in the agent's instructions file, not in memory. The pass must not touch user-owned memories.
     - Applied changes show up as a "memory changes" line in the chat (`memory-changes-message.ts`).
     - The same pass can also propose or update a *skill*, and can learn site memories from the user's own browsing ("Learn from my browsing" toggle).
  3. **Manual:** the user creates or edits memories in the agent's Memories settings.
- **Dedupe:**
  - Saving text identical (after normalising) to an existing memory returns the existing one.
  - Updating one memory to the text of another merges them and their selections (`#mergedSelection`).
- **Decay:** none automatic. Stale entries are removed by the review's "forget" operations or by the agent on request.
- **External memory:** the marketplace has optional MCP memory apps (Hindsight, Supermemory, Mem0). They are just MCP servers; when built-in memory is turned off the prompt tells the agent to use them.

### Retrieval

- **Essential memories** go into context every turn, as a JSON array inside a tagged block with a fixed preamble and a line like "you have N memories, M more searchable, limit L" (`developer-instructions.ts`, `memoryContext`, `memoryCountLine`). Secrets are redacted first.
- **Placement is cache-aware.** For CLIs that support per-turn context (`turnContext = true`: Claude, Codex app-server, ACP, Pi):
  - memories are **not** put in the system or developer prompt;
  - the full block rides on a user message once;
  - after that, only a **diff block** (added or changed entries plus removed ids) is sent, and only when something changed (`memoryContextUpdate`). If the diff would be longer than the full block, the full block is sent instead.
  - The system prompt therefore stays byte-stable and the CLI's prompt cache keeps hitting.
- **Searchable memories** are reached through `search_memories`:
  - FTS5 with bm25 ranking, plus prefix terms for long words;
  - a `LIKE` fallback for scripts written without spaces (Chinese, Japanese, Thai and so on);
  - 5 results by default, 10 at most, results capped at 8 KB.
  - The instructions tell the agent to search before asking the user to repeat anything.

### Context management

- **Compaction policy** (`src/backend/agent/context-compaction.ts`):
  - It watches token usage reported per thread and asks for compaction at **80% of the window** (`CONTEXT_COMPACTION_THRESHOLD`).
  - Safety checks:
    - It stops after 2 failed or 2 ineffective compactions. "Ineffective" means still above 70% afterwards.
    - It requires minimum growth (5% of the window, or 1,024 tokens) between compactions.
    - The timeout is 120 seconds.
  - Each provider adapter declares how it compacts (`contextCompaction`):
    - `native`: Claude Code's own autocompact;
    - `events` or `request`: Codex app-server and Pi, where OpenBot sends a compact request;
    - `handoff`: OpenCode and Antigravity, where OpenBot **rotates to a fresh CLI session and seeds it with a handoff packet**;
    - `unsupported`: custom ACP agents.
- **The handoff packet** (`src/backend/agent/handoff-history.ts`) is deterministic. **No model call** builds it.
  - Total budget is 32,000 characters:
    - recent messages verbatim, about 24K characters, each tagged with its message id;
    - older messages as 600-character head-and-tail excerpts, about 4K;
    - captured work steps, about 2K;
    - a header.
  - Every cut is marked "omitted; use history_read with this messageId". The packet says plainly that it is not a summary and that `history_search` and `history_read` reach everything.
  - Routine runs get a smaller version: 8K, including excerpts from earlier runs of the same routine.
- **New chat or context reset:** a reset marker goes into the thread. The new session gets only a note: "earlier messages exist; find them with history_search".
- **Claude prompt cache:**
  - **Cache-expiry compaction** (`src/backend/agent/cache-expiry-compaction.ts`): Claude and Pi clients record the cache TTL their last request wrote (`#cacheTtls`). When a thread goes idle with a TTL of at least 1 hour and context of at least **200K tokens**, a timer fires at 90% of the TTL and compacts the thread *before* the cache expires. The next turn then doesn't pay full price for a 200K+ prompt the cache no longer holds. User toggle: `cache-expiry-compaction-v1`.
  - **Claude compact window:** the user can set the `CLAUDE_CODE_AUTO_COMPACT_WINDOW` env var (100K to 1M) passed to the Claude CLI (`src/backend/provider-drivers.ts`), so a 1M-context model can be made to compact at, say, 200K.
- **Group channels** (`src/backend/channel-history.ts`): a *rolling LLM summary* of the shared transcript.
  - The context budget is about 120K characters.
  - Once the transcript passes its share of that, the oldest chunk is folded into the summary, which aims for 8K characters and has a hard cap of 12K.
  - The summary is versioned, with a through-sequence pointer.
  - Channel history pages are capped at 24K characters per page and 16K per message.
- Tool output of the CLIs themselves is left to each CLI.

### Chat history

- **Every message is kept** in SQLite (`projection_thread_messages`), across resets and compactions. Resets are markers, not deletions; deletion is an explicit user action (`AgentDeleteHistoryDialog`).
- **Full-text index:** `thread_message_search`, an FTS5 table with the **trigram** tokenizer, contentless, kept up to date by triggers (`migrations/0073-stability-indexes-and-search.ts`, `database/conversation-message-search.ts`).
- **Agent access** (`src/backend/agent/history-tools.ts`):
  - `history_search`: with no query it lists chats newest first; with a query it searches all chats or one; date filter `after`. 5 results by default, scanning 200 rows, results capped at 8 KB.
  - `history_read`: pages through a chat by message-id cursor, offsets into long messages, and can include captured work steps.
- The developer prompt says that for past work, other chats or compacted text, the agent should run `history_search` first, not memory search.

### Cost controls

- **Background model:** `backgroundModel()` (`src/backend/agent/background-model.ts`) picks the provider's default model when its input price is lower than the agent's model. `withBackgroundEffort()` sets the lowest reasoning effort the model supports. The review runs as a **tool-less, one-off CLI turn in an empty temp directory** (`generateTextWithoutTools`).
- The review runs only when a spare CLI slot is free (`profileClients.hasSpare()`); otherwise it queues.
- **User settings:** memory review interval (off, 10, 20, 40), memories per agent, cache-expiry compaction on or off, Claude compact window, skill learning, learn from browsing, per-agent memory on or off.
- Context-usage ring in the composer (`ContextUsage.tsx`, `context-usage-v1`).

### Notable ideas

- The essential/searchable split, with a hard byte budget, lets memory grow (up to 512 entries) while the always-on cost stays fixed (about 8 KB, roughly 2K tokens).
- Diff-only memory updates in user turns keep the system prompt stable for caching.
- Compacting before the cache expires is a real money saver for long Claude threads.
- Deterministic handoff instead of LLM summarisation for CLIs that can't compact. It costs nothing, and points the agent at the search tools.
- Staged memory writes are committed only on a successful turn.
- A cursor-based review never re-reads old chat.

### Weaknesses

- Memory search is keyword-only: no semantic recall unless an external MCP memory app is connected.
- The review sees at most 200 messages since the cursor. Anything older that it missed because it was off stays missed.
- The handoff packet is excerpts, not a summary. Long-ago context depends entirely on the agent remembering to search.
- Lots of prompt text is spent teaching each CLI how to reach the tools.

---

## Rakazo

### Memory model

- **Storage:** Markdown documents in Postgres, in the `memoryDocument` table plus an append-only `memoryRevision` history that records the source run and thread. Writes are serialisable transactions with an expected revision (`packages/memory/src/index.ts`, `MarkdownMemoryStore`).
- **Documents:**
  - Each bot has `MEMORY.md` (bot scope).
  - The space has **shared memory** documents (scope `user`): every bot in the space reads them and keeps them up to date.
  - An archive document holds expired entries.
  - Markdown import and export are supported.
- **Format:** one fact per line. Each entry is stamped "(saved YYYY-MM-DD)"; a temporary one also gets ", ends <date or event>" (`packages/adapters/src/memory/memory-expiry.ts`, `stampMemoryEntry`).
- **Size limit:**
  - The bot may write at most **4 KB** to its memory (`RAKAZO_BOT_MEMORY_MAX_KB`, `packages/core/src/node/bot-memory-limit.ts`). People can write more by hand.
  - A save that would exceed the cap is refused with a message telling the bot to make room in the *same call*: remove ended items, merge duplicates, rewrite dated logs as the current state, or move detail to a file. Abbreviating is ruled out (`editMemory` in `packages/adapters/src/memory/memory-tools.ts`).
- **Creation:**
  - Explicit `remember` tool: an atomic batch of add, replace (with old_text) and remove, with an optional `until`.
  - The run instructions push the bot to save, *before answering*, lasting facts the user mentions in passing, and to save time-limited states with `until` (`run-instructions.prompt.ts`).
  - There is **no background LLM extraction pass** for `MEMORY.md`.
  - An optional external provider (Hindsight) "learns from conversations" automatically. That is done on the provider's side; Rakazo submits bounded excerpts of at most 200 messages and 32K characters per turn (`packages/adapters/src/memory/conversation-memory.ts`).
- **Dedupe and decay:**
  - Adding a line that already exists (ignoring the saved date) is a no-op.
  - Replacing an entry replaces every copy of it.
  - **Expiry:** at run start, entries whose end date has passed (in the last time zone to reach that date) move to the archive and leave the prompt (`loadAgentMemoryContext`, `archiveEndedEntries`).
- **"Open work" scratchpad**, separate from memory: in-progress items, at most 40 items and 4 KB in the prompt. Items untouched for 14 days are set aside (`scratchpad-context.ts`, `docs/memory.md`). This keeps task state out of memory.
- **Optional semantic memory providers:** Supermemory, Serenity, Honcho, Hindsight and Mnemoverse (`packages/adapters/src/providers/memory/*`). They add the tools `save_memory`, `recall_memory`, `reflect_memory` and `forget_memory`, with an isolated or shared scope per bot.

### Retrieval

- **Always in the prompt:** the bot's `MEMORY.md`, then its other documents, then shared memory, ordered so the bot's own notes can never be pushed out by shared edits. The block is escaped as data, has a **32 KB budget** (or 4x the bot cap), and records which documents were cut (`memory-context.prompt.ts`, `buildAgentMemoryPrompt`).
- The heading shows "used X of 4096 bytes". When less than 512 bytes are free it adds a "nearly full: tidy up" nudge, so the bot cleans up before a save is refused.
- **Placement:** memory and the scratchpad go as "current turn data" JSON in the user turn, not the system prompt. Instructions are ordered stable-first, volatile-last to keep the prefix cacheable (`currentTurnDataPrompt`, `userTurnInstructions`).
- **Semantic recall, when a provider is connected:** an automatic top-**5** recall using the current prompt as the query, put in a "recalled memory" history message (`run-assembly-history.ts`, `formatRecalledMemory`, `MAX_RECALLED_MEMORIES = 5`), plus explicit `recall_memory` and `reflect_memory` tools.

### Context management

Rakazo builds each model request itself. Default strategy: **`retrieval`** (`DEFAULT_CONTEXT_STRATEGY` in `packages/adapter-kit/src/types.ts`; alternatives `current`, `snapshots`, `cache-aware`).

- **Recent history** (`packages/adapters/src/runtime/context/runtime-context.ts`, `context-selection.ts`):
  - The last **8 exchanges** are a floor.
  - Older exchanges stay while they fit an allowance: the smaller of 16,384 tokens and a quarter of (window minus output reserve minus fixed prompt).
  - Short chats are sent whole, which avoids extra search calls.
  - Where kept history starts is anchored to about 1 in 4 user messages, chosen by hashing the message id. The start therefore moves only every few exchanges, and the cached prefix holds.
- **No summarisation under the default strategy.**
  - LLM compaction (`history-compaction.ts`) runs only with the legacy `current` strategy: a background job once 50 messages sit uncompacted beyond the 50-message window. It folds each batch of 50 into a rolling summary, capped at 20,000 characters, using the bot's own model.
  - The eval write-up (`docs/evals/history-findings.md`) found retrieval passed 54 of 54 long-history workflows at about 10% lower total cost than snapshots, with **zero compaction calls**. The old summarising policy lost rare distant facts.
- **Old history is reached through tools:** `search_history` and `read_history`.
- **Tool output** (`context-pruning.ts`, `tool-result-recovery.ts`):
  - Only the last 2 computer screenshots and the last 3 page-state results are kept.
  - Older tool results are shortened, keeping their JSON valid. The cut text is marked "shortened before use" (evidence missing) or "shortened after use" (statements made from it stand).
  - The full text can be paged back with `read_tool_result` (4 KB pages, kept for the attempt).
- **Cache-aware rebuilds** (`rebuildPaysOff`):
  - The transcript within a run is append-only, so the cached prefix holds.
  - Stale content is dropped only when that saves at least 16,384 tokens *and* stale² ≥ 25 x fresh x growth-per-call. That formula comes from cache writes costing about 1.25x input and cache reads about 0.1x.
  - A rebuild also happens when 8 or more stale images build up.
  - If the provider has no prompt cache (`RAKAZO_LOCAL_PROMPT_CACHE=off`), stale content is cut once about 3,000 tokens of it build up.
  - Connections can declare `cacheCapabilities` (retentionMs and so on), which turns on cache-aware selection.
- A conservative 16,384-token window is assumed for unknown models. A `ContextBudgetError` is raised rather than silently dropping instructions or tools.

### Chat history

- All messages are kept in Postgres until the user chooses **Clear conversation**. Clearing also purges what external memory learned from that chat. Optional content encryption is described in `docs/content-encryption.md`.
- **Search:** a GIN index over `to_tsvector('simple', …)` of message blocks, including file names (migrations `20261126120000_message_history_search_with_files`, `20270112120000_..._with_products`), implemented in `packages/db/src/history/history-retrieval.ts`.
- **Agent tools** (`packages/adapters/src/tools/builtin-memory.tool-definition.ts`, `runs/tools/run-tools-memory.ts`):
  - `search_history`: literal keywords, where all words must match one message. It accepts 2 to 4 query variants, date bounds and a cursor, and returns ready-to-call `nextSearch` arguments. Scope is `this_chat` by default, or `my_chats`, which is allowed only on a direct human request.
  - `read_history`: pages around a hit, including linked runs, artifacts and outcomes, with exact text offsets. Results are capped at about 11 KB.
  - Search never returns the current question or anything newer, so the agent cannot "find" the user's own question.
- The prompt gives detailed search tactics: start with one project word, follow cursors, never claim "not found" while a broader query still has pages left.

### Cost controls

- No separate cheap background model: compaction, when it runs, uses the bot's own resolved model. The main saving comes from *not* summarising at all.
- Prompt-cache-aware ordering and rebuild maths; the `RAKAZO_LOCAL_TOKENS_PER_MINUTE` pacer; maximum output tokens capped at a quarter of the window for local models.
- An eval harness with a hard spend cap and per-call cost ledger; the measured costs are published in the eval docs.

### Notable ideas

- A **hard 4 KB bot-written memory cap** with a "make room in the same call" error, and visible fullness in the prompt. Memory stays dense and always fits.
- Dated entries plus `until`, with **automatic archiving of expired facts**.
- Task state goes in a separate scratchpad with 14-day staleness, so memory isn't polluted.
- Measured evidence that keyword search over full original history beats LLM summaries for distant recall, at lower cost.
- Prefix anchoring by hashed message id keeps the cache warm while history slides.

### Weaknesses

- `MEMORY.md` only grows through the agent's own `remember` calls. Without an external provider there is no automatic extraction, so what gets remembered depends on the model's diligence.
- Default memory search is a substring match.
- Retrieval only works if the model actually searches. The evals show occasional failures to follow cursors.
- Most of the context machinery needs Rakazo to own the agent loop. Little of it transfers to wrapping a CLI.

---

## Takeaways for Conn: remember forever, cheaply, with full history

1. **Keep every message in SQLite and give each teammate `history_search` and `history_read` tools over MCP.** Both projects make full history reachable by tools rather than by prompt. Use an FTS5 trigram index (OpenBot) or a word-level index; return message ids and cursors.
2. **Use two memory tiers with a hard byte budget for the always-on part.** Either OpenBot's essential (8 KB) plus searchable rows, or Rakazo's 4 KB `MEMORY.md` with a must-make-room rule. The always-on part stays at a fixed 1 to 2K tokens no matter how much is stored.
3. **Put memory in the turn message, not the system prompt, and send diffs** (OpenBot). This keeps the CLI's prompt cache valid.
4. **Run a cheap, cursor-based background review** every N turns or on idle, as a tool-less one-off CLI call on the provider's cheaper default model at the lowest effort. It should return strict JSON add, update and forget operations, with "no change" as the norm (OpenBot). Make it optional, as both projects do.
5. **For CLIs without native compaction, hand off deterministically** (recent messages verbatim plus excerpts plus a pointer to `history_search`) rather than paying for summaries (OpenBot `handoff`). The Rakazo evals back this up.
6. **For Claude Code:** pass `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, and consider compacting idle threads with large contexts just before the cache TTL runs out (OpenBot).
7. **Add expiry dates for temporary facts and a separate open-work list** (Rakazo).
