# Long-term agent memory: the landscape, and what fits Conn

Researched 2026-12-06. Primary sources only (official docs, papers, source code), listed at the end with [n] markers. Anything I could not verify is marked as such.

Conn's constraints, as given: every model call runs through the person's own CLI or subscription (Claude Agent SDK, Codex app-server, ACP agents). Conn can inject system/instruction text, expose tools over an in-process SDK MCP server and a stdio MCP server, and start sessions and turns. It is local-first and keeps the complete history on disk.

What Conn already has (read from the repo, not changed): per-teammate notes with a 100-note cap, notes of 3 to 300 characters, and a 4,000-character `<conn-memory>` block (about 1k tokens) injected through the instruction channels. A review pass runs every 6 turns (range 3 to 20) after 20 s idle and reads up to 24k characters. The agent-facing tools are `remember`, `update_memory` and `list_memories` (with a query). There is a transcript `search()` in `src/main/history.js`, but it brute-force scans JSONL files and is not exposed to agents as a tool.

---

## 1. Letta / MemGPT

**MemGPT paper (2023) [1]**
- **What sits in the prompt.** Main context is three contiguous parts:
  - System instructions: static and read-only.
  - Working context: a "fixed-size read/write block of unstructured text" that only function calls can write.
  - A FIFO message queue. Its first entry is a *recursive summary* of the messages evicted so far.
- **What sits outside the prompt.**
  - Recall storage: every message, kept "indefinitely" and searchable through functions.
  - Archival storage: a read/write database of arbitrary-length text.
- **Memory pressure.** A warning is inserted at about **70% of the context window**. At about **100%** the queue manager evicts messages worth about **50% of the window** and writes a new recursive summary from the old summary plus the evicted messages. Retrieval results are paginated so a search cannot overflow the context.

**Letta (current product) [2][3][4][5]**
- **Core memory blocks** have a `label`, a `description`, a `value` and a `limit` in *characters*. They are "pinned to the system prompt" in an XML-like format that shows `chars_current` and `chars_limit`, so the agent can see how much room is left. Blocks can be read-only or shared across agents. The docs' examples use `limit: 5000` for `human` and `persona` and 4000 for an org block. I found no documented default.
- **Archival memory** is a vector DB. Tools: `archival_memory_insert` (with tags) and `archival_memory_search` (semantic, with tag filters and a `page` parameter). Archival entries "cannot be pinned to the context window, and must be queried on-demand via tools" [3].
- **Recall memory.** `conversation_search` searches prior history "using both text matching and semantic similarity" [4]. All state is persisted, so messages stay retrievable after compaction or eviction [2].
- **Sleep-time agents** [5][6][7]:
  - Letta creates two agents. The primary agent has no core-memory edit tools; the sleep-time agent rewrites the primary's blocks.
  - The sleep-time agent runs every N steps, `sleeptime_agent_frequency`, which the docs give as default **5** and recommend keeping at 5 to 10 because frequent runs are token-expensive. The newer docs call this "Dreaming" and allow triggering after N steps or on compaction.
  - The two agents can use different models.
  - The sleep-time compute paper reports about **5x** less test-time compute at equal accuracy, up to +13% and +18% accuracy, and **2.5x** lower cost per query when amortised over related queries [7].
- **Token budget pattern.** Always-on memory is a few thousand characters per block, a handful of blocks. Everything else is retrieved by tool.

## 2. mem0 [8]

- **Extraction.** For each new message pair, an LLM sees a conversation summary, the last **m = 10** messages and the new exchange, and extracts candidate facts.
- **Update.** For each candidate fact, the **s = 10** most similar stored memories are retrieved. An LLM then picks one operation by tool call:
  - **ADD**: no equivalent memory exists.
  - **UPDATE**: augment an existing memory.
  - **DELETE**: new information contradicts a stored memory.
  - **NOOP**: nothing to change.
- **Mem0g** adds a graph of entities and relations.
- **Published numbers (LOCOMO, LLM-as-judge J):**

| Method | J | p95 latency | Tokens in context per query |
|---|---|---|---|
| Full context | **72.9%** | 17.1 s | ~26,000 |
| Mem0 | 66.9% | 1.44 s | ~1,764 (about 7k stored per conversation) |
| Mem0g | 68.4% | 2.59 s | ~3,616 |
| Zep | 66.0% | 2.93 s | ~3,911 |
| Best RAG (k=2, 256-token chunks) | 61.0% | 1.91 s | – |
| LangMem | 58.1% | 60.4 s | ~127 |
| OpenAI memory | 52.9% | 0.89 s | ~4,437 |

- **Takeaway.** Full context is still the most accurate, but extracted memory costs more than 90% fewer tokens and cuts p95 latency by about 91%, for roughly 6 points of accuracy. Extraction runs one or two LLM calls per message pair, which is a background cost.

## 3. Zep / Graphiti [9]

- **Three subgraphs:**
  - *Episodes*: raw messages, text or JSON, "a non-lossy data store" from which facts are extracted.
  - *Semantic entities and edges*: the extracted facts.
  - *Communities*: label-propagation clusters with summaries, updated incrementally.
- **Bi-temporal edges.** Each edge carries `t_valid` / `t_invalid` (when the fact was true) and `t'created` / `t'expired` (when Zep learned or retired it). When a new edge contradicts an old one, the old edge's `t_invalid` is set to the new edge's `t_valid`. The fact is invalidated, not deleted, so history stays queryable.
- **Retrieval** combines cosine similarity, BM25 full text and BFS over the graph, then reranks with RRF, MMR, episode-mention count, node distance or a cross-encoder (the most expensive).
- **LongMemEval results:**

| Setup | Context tokens | Accuracy | Latency |
|---|---|---|---|
| gpt-4o, full context | 115k | 60.2% | 28.9 s |
| gpt-4o, Zep | **1.6k** | **71.2%** | 2.58 s |

  On long histories, retrieval beat stuffing the context on both cost and accuracy.

## 4. Anthropic

**Claude Code memory [10]**
- **CLAUDE.md** files above the working directory load at launch. Nested ones load on demand, and the docs recommend keeping each under 200 lines. `@path` imports do *not* reduce cost, because imported files load with their parent.
- **Auto memory** lives in `~/.claude/projects/<project>/memory/`: a `MEMORY.md` index (one line per memory) plus one topic file per memory.
  - Only the **first 200 lines or 25 KB** of `MEMORY.md` load at session start. Claude Code nudges Claude to shorten the index near the limit and returns an error past it.
  - Topic files are **not** loaded at startup. Claude reads them on demand with its normal file tools.
  - Memory files are exempt from the `cleanupPeriodDays` transcript sweep.
  - Settings: `autoMemoryEnabled`, `autoMemoryDirectory`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`.
- **The pattern** is a small always-on index plus files fetched on demand. It is the same idea as Letta's core and archival tiers, done with plain files.

**Claude Code compaction [11][12]**
- **Thresholds.** Native-1M models default to an `auto` window of **400K**, compacting at about **367K**. 200K models compact at their limit. The window can be changed with `/autocompact`, `autoCompactWindow`, `--autocompact` or `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (minimum 100K). There is also `idleCompaction` for idle sessions on the 1-hour TTL.
- **What survives** compaction:
  - The system prompt.
  - Project-root CLAUDE.md and auto memory, both re-read from disk.
  - Up to 5 recently touched files, each under 5k tokens.
  - Skill bodies, capped at 5k tokens per skill and 25k in total.
  - Output of SessionStart hooks that match `compact`.
  - Everything else becomes a summary. In the docs' example, 22k tokens became a 1,725-token summary.
- **`/compact <focus>`** steers what the summary keeps. `/rewind` truncates to an already-cached prefix, which is cheaper than compacting.

**Prompt caching [13][14]**
- **Pricing.** Cache reads are **0.1x** base input price, and **0.05x** on Opus 5.5 and Sonnet 5.5. Cache writes are **1.25x** with the 5-minute TTL and **2x** with the 1-hour TTL.
- **Mechanics.** Prefix order is `tools` → `system` → `messages`, and the match is exact: any change invalidates everything after it. The minimum cacheable prompt is 512 to 4,096 tokens depending on the model.
- **Claude Code's layers** are system prompt plus tools, then project context (CLAUDE.md, auto memory), then the conversation.
  - **Invalidates the cache:** switching model, changing effort on older models, adding or removing MCP tools when tool search is off, compacting, upgrading Claude Code.
  - **Keeps the cache:** editing CLAUDE.md mid-session (it reloads only on `/clear` or `/compact`), invoking skills (appended as messages), `/recap`, spawning subagents.
- **TTL by billing.** On a Claude **subscription**, the main conversation gets a **1-hour** TTL by default. API keys get 5 minutes; set `promptCacheTtl` or `CLAUDE_CODE_PROMPT_CACHE_TTL` to change it. Subagents and compaction get 5 minutes.
- **Scope.** The cache is effectively per machine and directory, because auto-memory paths and the environment are embedded in the prompt.
- **Resuming** re-sends the whole conversation. Within the TTL the prefix is a cheap cache read; after it, everything is re-read at full input price. `/compact` on a cold, resumed session is the most expensive case [14].

**Claude Agent SDK sessions [15]**
- Transcripts are stored as `~/.claude/projects/<encoded-cwd>/<id>.jsonl`.
- `resume` restores *full* context: the session grows until auto-compaction. Options include `continue`, `forkSession` and `persistSession: false`.
- `listSessions()` and `getSessionMessages()` read transcripts back.
- The docs suggest that capturing results as app state and passing them into a fresh session "is often more robust" than resuming.

**API-level tools (relevant to the design, not usable by Conn directly) [16][17][18][19]**
- **Memory tool `memory_20250818`** is client-side. Commands: `view`, `create`, `str_replace`, `insert`, `delete`, `rename` under `/memories`. When present, the API auto-injects "ALWAYS VIEW YOUR MEMORY DIRECTORY BEFORE DOING ANYTHING ELSE… ASSUME INTERRUPTION". Recommended with compaction: "compaction keeps the active context small… memory preserves the information that must survive summarization."
- **Context editing `clear_tool_uses_20250919`** has defaults trigger 100k input tokens and keep the last 3 tool uses; optional settings are `clear_at_least` and `exclude_tools`. Clearing invalidates the cache, so use `clear_at_least` to make each clear worth it. Thinking blocks are cleared with `clear_thinking_20251015`.
- **Server compaction** comes on demand (`compact-2026-09-04`) or at a token threshold (`compact_20260112`).
- **Context engineering guidance [19]:**
  - Context rot: recall degrades as context grows, so aim for "the smallest set of high-signal tokens".
  - Prefer just-in-time retrieval by identifiers over pre-loading, with a hybrid of CLAUDE.md up front and the rest fetched.
  - Use structured note-taking.
  - Subagents should return 1,000 to 2,000-token summaries.

## 5. OpenAI Codex CLI and ChatGPT

**Codex compaction (source `codex-rs/core/src/compact.rs`) [20][21]**
- **Trigger.** `model_auto_compact_token_limit` sets it; the default is the model's own. `model_auto_compact_token_limit_scope` is `total` or `body_after_prefix`. `compact_prompt` and `experimental_compact_prompt_file` override the prompt.
- **Local compaction** keeps a summary (prefixed with `SUMMARY_PREFIX`) plus the most recent real **user messages up to `COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000`**, then re-inserts the initial context.
- **Remote compaction** uses the OpenAI Responses `/responses/compact` endpoint, or `context_management.compact_threshold`, and returns an **opaque, encrypted compaction item** [21].
- **AGENTS.md** [22] is read from `~/.codex/AGENTS.md` (or `AGENTS.override.md`) plus one file per directory from the repo root down to the cwd. Files are concatenated root-first and capped at `project_doc_max_bytes` = **32 KiB**.
- **History** goes to `history.jsonl` (`history.persistence = save-all | none`, `history.max_bytes`), and rollouts are kept per thread.

**Codex Memories (off by default; `[features] memories = true`) [23][24][25]**
- **Two-phase background pipeline**, which runs when a root, non-ephemeral session starts:
  - **Phase 1, per-thread extraction.** It picks recent rollouts that have been idle long enough. Several run in parallel, under a concurrency cap and with DB leases. Each produces a `raw_memory`, a compact `rollout_summary` and a slug, with secrets redacted.
  - **Phase 2, global consolidation.** It syncs `raw_memories.md` and `rollout_summaries/`, ranks by `usage_count` and recency, and drops memories unused for more than `max_unused_days`. It writes a git-style `phase2_workspace_diff.md` and runs a sandboxed consolidation sub-agent (no network, no approvals) that updates `MEMORY.md`, `memory_summary.md` and `skills/`.
- **Separate models.** `memories.extract_model` and `memories.consolidation_model` can be set independently. `memories.min_rate_limit_remaining_percent` **skips background passes when the person's rate limit is low**, which is directly relevant to Conn's quota concern.
- **Injection.** `memory_summary.md` is injected as developer instructions, truncated to **2,500 tokens** (`MEMORY_TOOL_DEVELOPER_INSTRUCTIONS_SUMMARY_TOKEN_LIMIT`). The model is told to read a matching `rollout_summaries/*.md` only "when its additional evidence… could change your answer; otherwise do not retrieve history speculatively."
- **Tools and limits.** Memory tools are `list`, `read` (default 20k tokens), `search` (up to 200 results) and `add_ad_hoc_note`. Explicit "remember/forget" requests become small notes under `extensions/ad_hoc/notes/`, which consolidation applies later.
- **Citations.** Answers that used memory cite file and line ranges plus rollout ids.

**ChatGPT memory [26]**
- Memory has two parts: *saved memories* (explicit) and, since April 2025, *reference chat history*, which draws insights from all past chats.
- There are user controls for each part, and Temporary Chat neither uses nor updates memory.
- The internal design (retrieval versus a pre-computed profile) is not documented publicly.

## 6. Other open-source agents

**OpenClaw [27][28]**
- `MEMORY.md` is curated and loaded at session start, truncated to a bootstrap budget.
- Daily notes live in `memory/YYYY-MM-DD.md`. Today's and yesterday's notes load on `/new` or `/reset`; older ones are search-only.
- Tools: `memory_search` (semantic) and `memory_get` (file or line range).
- Search defaults:
  - Hybrid vector plus keyword. SQLite keyword search uses BM25 via an FTS index.
  - 200 candidates per retrieval leg.
  - MMR with lambda 0.7.
  - Recency decay with a **30-day half-life**. `MEMORY.md` and undated files don't decay.
- Embedding providers are pluggable, including a **local llama.cpp GGUF** model.
- Session transcript indexing is opt-in (`experimental.sessionMemory`).
- A **pre-compaction memory flush** is on by default: a silent turn asks the agent to save important context to the daily note before compaction. The exact vector/text weights and chunk sizes were not stated in the docs I could read.

**Hermes Agent (Nous Research) [29]**
- `MEMORY.md` is capped at **2,200 characters (about 800 tokens)** and `USER.md` at **1,375 characters (about 500 tokens)**.
- They are loaded as a **frozen snapshot** at session start, explicitly to preserve the prefix cache. Mid-session writes reach disk now and the prompt next session.
- Tool actions are `add`, `patch` and `remove`. A full store returns an error so the agent must consolidate.
- `session_search` runs SQLite **FTS5** over all past sessions and returns raw messages, with no LLM summarisation, in about 20 ms.
- Background review after turns can run on a cheaper auxiliary model, with an optional approval queue. Mem0, Honcho and others can be added as external providers.

**Cline Memory Bank [30]**
- Six markdown files: `projectbrief`, `productContext`, `activeContext`, `systemPatterns`, `techContext`, `progress`.
- They are read in full at the start of every task.
- They are updated on milestones or when the person says "update memory bank". This is a prompt convention, not code.

**Aider repo map [31]**
- A ranked map of symbols and signatures, built with graph ranking over file dependencies.
- Default budget is `--map-tokens` **1k**, expanded when no files are in the chat.
- It is an example of a fixed, small, always-on budget for derived context.

**LangMem / LangGraph [32]**
- Three memory types:
  - *Semantic*: facts, stored as a *collection* (searched) or a *profile* (one document updated in place).
  - *Episodic*: past successful interactions.
  - *Procedural*: prompt rules refined from feedback.
- Two ways to form memories: the *hot path* (the agent calls tools, which adds latency) or the *background* (reflect after a conversation goes inactive, with higher recall and no latency).

**Generative Agents (Park et al. 2023) [33]**
- A memory stream scored by **recency + importance + relevance**, each min-max normalised, with weights of 1.
- Recency decays **0.995 per hour** since last access. Importance is a 1 to 10 LLM rating at write time. Relevance is embedding cosine.
- **Reflection** fires when summed importance passes **150** (two or three times a day). It turns the last 100 memories into 3 questions, retrieves for each, and writes 5 insights with citations. Insights can cite insights, so they form trees.

## 7. Retrieval techniques that keep context small

- **Hybrid BM25 + embeddings.** Zep (BM25, cosine, BFS, then RRF/MMR) and OpenClaw (BM25 plus vector, then MMR and decay) both use it. BM25 catches exact names, ids and error strings that embeddings miss. Embeddings catch paraphrase.
  - **Reciprocal rank fusion** is the simplest merge and needs no score calibration.
  - **SQLite FTS5** has a built-in `bm25()` ranking function and ships with SQLite [34].
- **Local vectors.**
  - **sqlite-vec** [35] is a pure-C SQLite extension with `vec0` virtual tables, `MATCH … ORDER BY distance LIMIT k`, float/int8/binary vectors and an npm package. It is still pre-v1.
  - At personal scale (tens of thousands of chunks), brute-force KNN is fast enough.
- **Local embedding models, no API key.**
  - `all-MiniLM-L6-v2`: **384-dimensional**, runs with transformers.js (`pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2')`, mean pooling, normalised) [36].
  - Google **EmbeddingGemma-300m**: 300M parameters, 768-dimensional with Matryoshka truncation to 512/256/128, 2,048-token input, built for on-device use, Gemma licence [37].
  - OpenClaw uses a local GGUF through llama.cpp [28].
- **Hierarchical summaries.** MemGPT's recursive summary [1], Generative Agents' reflection trees [33] and Codex's per-rollout summaries consolidated into one summary [23] all do this. Day summaries roll up into week summaries, then into the profile.
- **Search tool versus auto-injection.**
  - Auto-injecting retrieved chunks every turn costs tokens even when they are irrelevant, and it changes the prompt every turn, which breaks the cache if it sits early in the prompt.
  - A tool the agent calls only when needed (Letta `conversation_search`, Hermes `session_search`, OpenClaw `memory_search`, Codex memories `search`) costs nothing on turns that don't need it.
  - Codex's instruction "do not retrieve history speculatively" is the current best practice.
- **Budgets in practice:**

| System | Always-on memory budget |
|---|---|
| Aider repo map | 1k tokens |
| Hermes | ~1.3k tokens (800 + 500) |
| Conn today | ~1k tokens (4,000 characters) |
| Mem0 retrieval | ~1.8k tokens per query |
| Zep retrieval | ~1.6k tokens |
| Codex memory summary | 2.5k tokens |
| Claude Code `MEMORY.md` | ≤25 KB / 200 lines (index only) |
| Letta blocks | a few × 4–5k characters |

---

## Comparison table

| System | Always in context | Retrieved on demand | How full history is kept | Background cost | Works through someone's CLI, no own key? |
|---|---|---|---|---|---|
| MemGPT / Letta | Core blocks (character-limited), recursive summary, recent queue | Archival (vector), recall (`conversation_search`, text + semantic) | All messages in a DB | Sleep-time agent every ~5 steps; summarisation on flush | No, Letta server calls model APIs (pattern is portable) |
| mem0 | Top-k extracted facts (~1.8k tokens) | Same, per query | Not its job (facts only) | 1–2 LLM calls per message pair | No, needs an LLM and embedder key (pattern portable) |
| Zep / Graphiti | Retrieved facts and entities (~1.6k tokens) | Hybrid BM25 + cosine + graph BFS, reranked | Episodes are lossless; facts invalidated, not deleted | LLM extraction per episode | No, needs LLM and embedding APIs |
| Claude Code | CLAUDE.md, `MEMORY.md` index (≤200 lines / 25 KB), compaction summary | Topic files via Read; transcripts are not searchable by default | JSONL transcripts (swept after `cleanupPeriodDays`) | Writes happen inside the main turn; compaction uses the person's model | **Yes**, it is the person's CLI |
| Codex Memories | `memory_summary.md` ≤2.5k tokens, AGENTS.md ≤32 KiB | `rollout_summaries/`, memory `search`/`read` tools | Rollout JSONL plus state DB | Two-phase background extraction and consolidation; configurable cheaper models; skipped when rate limit is low | **Yes**, runs in the person's Codex |
| ChatGPT | Saved memories plus chat-history insights | Undocumented | Server-side chats | Undocumented | n/a |
| OpenClaw | `MEMORY.md` (truncated), today's and yesterday's notes on `/new` | `memory_search` (hybrid, MMR, 30-day decay), `memory_get` | Daily notes; opt-in transcript index | Pre-compaction flush turn; embedding (local GGUF possible) | Yes with local embeddings |
| Hermes | MEMORY.md 800 tokens + USER.md 500 tokens, frozen per session | `session_search` (FTS5, raw messages) | SQLite of all sessions | Background review on a cheaper auxiliary model | Yes (FTS5 needs no model) |
| Cline Memory Bank | All six files every task | – | Not kept | Manual "update memory bank" turns | Yes |
| Generative Agents | Top-scored memories that fit | Recency × importance × relevance | Full memory stream | Importance rating per memory; reflections | No (paper setting) |

---

## Recommendation for Conn

The underlying principle: **keep full history on disk, put a small fixed index in the prompt, retrieve by tool, and run extraction in the background on cheap turns.** Treat "remember everything" as a *retrieval* guarantee, not a *context* guarantee. Every leading system (Letta, Zep, Codex, Hermes, OpenClaw, Claude Code) has converged on this. The benchmarks back it: Zep at 1.6k tokens beat 115k-token full context [9], and Mem0 used about 7% of the tokens for about 92% of the accuracy [8].

### A. Three tiers per teammate

1. **Tier 0: complete history, which Conn already has.**
   - Keep the raw transcripts (Claude JSONL, Codex rollouts, ACP `session/load` replays [38]), never summarised in place.
   - Copy or normalise them into Conn's own store under `~/.conn/teammates/<id>/` so that Claude Code's `cleanupPeriodDays` sweep [10] cannot delete them.
2. **Tier 1: index (local, no model calls).**
   - One SQLite database with an **FTS5** table over messages and a **sqlite-vec** table over chunks, populated incrementally as turns land.
   - Embed locally with transformers.js: `all-MiniLM-L6-v2` (384-d) for speed, or EmbeddingGemma-300m truncated to 256-d for quality.
   - Rank with BM25 and vector search, merged by **RRF**. Add an optional 30-day recency decay, except for pinned notes, and MMR for diversity.
   - Chunk by turn: the user message plus the assistant's final text, with tool output excluded or truncated (Letta likewise filters out its own search calls [4]).
   - This costs the person **zero quota**.
3. **Tier 2: always-on memory, injected.**
   - Keep the existing `<conn-memory>` notes block at about **1k tokens** (4,000 characters, which is in line with Hermes, Aider and Mem0).
   - Add an optional per-teammate *profile* block of about 500 tokens (LangMem "profile" or Hermes `USER.md`).
   - Hard ceiling of about **2.5k tokens** total, matching Codex.
   - Show the agent the character budget, as Letta does, so it consolidates rather than overflows.

### B. Tools to expose (stdio and SDK MCP, so every CLI gets them)

- **`search_history(query, teammate?, since?, until?, k=8)`** returns snippets (about 200 to 300 tokens each, **top-k 5 to 8**, so a call stays under ~2.5k tokens) with chat id, timestamp and turn index. This is the "remember everything" tool.
- **`read_chat(chat_id, around_turn, window=±3)`** pages into the raw transcript, so the agent can quote exactly, the way MemGPT does recall pagination [1].
- Keep `remember`, `update_memory` and `list_memories`. Consider an explicit "forget" or invalidate action that marks a note superseded with a timestamp instead of hard-deleting it. Conn's tombstones already lean this way, and it follows Zep's bi-temporal model [9].
- The tool descriptions and the memory note should carry Codex's guidance: search only when past context could change the answer, and don't retrieve speculatively [24]. One line in the note covers it, for example: "If the person refers to earlier work you don't see, call search_history before saying you don't know."

### C. When to compact versus start a new session

- **Prefer short sessions plus memory over very long resumed sessions.** A resume re-sends the whole history. That is cheap only while the cache is warm (1 hour on a subscription, 5 minutes on an API key [14]), and a cold `/compact` is the most expensive case.
- **Policy for a teammate chat:**
  - **Resume** if the last turn was within the cache TTL and the context is under about 150 to 200K tokens.
  - **Otherwise start a new session.** Seed it with the memory block, a ~1.5k-token "previous chat recap" (generated in the same review pass, or the last compaction summary), and `search_history` for everything else.
  - Let the CLI's own auto-compaction run inside a long working session (Claude Code at ~367K on 1M models [12], Codex at its model default). Don't fight it. Do run a **memory flush before compaction**, as OpenClaw does [27]: on Claude, a PreCompact hook or Conn's own review triggered when context passes about 70% (MemGPT's warning threshold [1]), so notes are saved before detail is summarised away.
  - After compaction, Conn's memory block survives automatically on Claude Code when it goes through the system prompt or append-system-prompt [11].

### D. What costs the person's quota, and how to minimise it

| Activity | Costs quota? | Mitigation |
|---|---|---|
| Indexing, embedding, FTS/vector search | **No**, local | – |
| Injected memory block (~1k–2.5k tokens) | Yes, on every request, but as a cache read after the first | Keep it **stable within a session** (Hermes' frozen snapshot [29]). Put it in the system/instructions layer, never in the per-turn user message |
| `search_history` results | Yes, only when called | top-k ≤ 8, snippet ≤ 300 tokens, tool-driven rather than auto-injected |
| Memory review / extraction | Yes, background | Use the cheapest model in each CLI (Haiku / `codex-mini`-class / the ACP agent's small model), as Codex's `extract_model` and Hermes' `auxiliary.background_review` do. Batch: review every ~6 turns or on idle (Conn already does this; Letta recommends 5 to 10 steps [6]). Cap the input (Conn's 24k characters is reasonable). Skip when the rate limit is low (Codex's `min_rate_limit_remaining_percent` [25]). Make the review a fresh, tool-less, short session rather than a turn in the main chat, so it doesn't pollute or uncache the main conversation |
| Consolidation (merging duplicates, rolling day notes into a profile) | Yes, rare | Run nightly or weekly, or when the note cap is reached (Codex phase 2, Letta sleep-time). Only run when something changed (Codex's git-diff check [23]) |
| Resuming a cold long session | Yes, full re-read at uncached price | Start a fresh session with recap and memory instead |

**Ordering for prompt caching (all CLIs) [13][14]:**
1. Stable content first: system prompt and tools, then persona, then the memory block (frozen per session).
2. Volatile content last: the "previous chat recap", search results and the user message.
3. Never put timestamps, counters or "N notes saved" text in the injected block. Update the block only at session start (Claude Code reloads project context only on `/clear` or `/compact` anyway [14]).
4. Keep Conn's MCP tool list fixed for a session, because adding or removing tools mid-session invalidates the cache when tool search is off.

### E. Concrete defaults to start with

- Always-on: notes block ≤4,000 characters (~1k tokens) plus profile ≤2,000 characters (~500 tokens). Hard cap 2.5k tokens.
- `search_history`: k = 8, snippet ≤ 300 tokens, hybrid BM25 + vector with RRF (k = 60, the conventional constant), recency half-life 30 days (OpenClaw [28]), MMR lambda 0.7.
- Review: every 6 turns or 20 s idle (current), cheapest model, at most 3 proposals per pass (current), skipped when the rate limit is low.
- Recap on new session: ≤1.5k tokens, produced by the same review pass.
- New session rather than resume: when the last turn is older than the cache TTL or the context is above ~200K tokens.
- Pre-compaction flush: at about 70% of the auto-compact window.
- Weekly consolidation: merge near-duplicate notes (Conn already detects 0.8 word overlap) and mark superseded facts invalid rather than deleting them.

### Open questions and gaps

- I could not verify how Cursor, Grok, Copilot or OpenCode compact internally, or whether each honours injected instructions after compaction. Check per agent whether ACP `session/load` or `session/resume` is advertised [38].
- Codex's local compaction prompt text and its default auto-compact threshold were not readable from the sources I reached. Only the 20k-token user-message carryover is confirmed.
- Subscription quota accounting for cached versus uncached tokens is not publicly specified, so the API pricing ratios are a proxy.

---

## Sources

1. MemGPT paper: https://arxiv.org/html/2310.08560v2
2. Letta memory overview: https://docs.letta.com/guides/agents/memory
3. Letta memory blocks: https://docs.letta.com/guides/agents/memory-blocks ; archival memory: https://docs.letta.com/guides/agents/archival-memory
4. Letta base tools (conversation_search): https://docs.letta.com/guides/agents/base-tools ; https://deepwiki.com/letta-ai/letta/3.3-conversation-history-and-search (secondary)
5. Letta memory and dreaming (sleep-time): https://docs.letta.com/guides/agents/architectures/sleeptime
6. Letta sleep-time frequency default: https://docs.letta.com/guides/agents/architectures/sleeptime/index.md ; https://forum.letta.com/t/sleeptime-agents-for-memory-consolidation-best-practices-guide/154
7. Sleep-time compute: https://www.letta.com/blog/sleep-time-compute ; https://arxiv.org/abs/2504.13171
8. Mem0 paper: https://arxiv.org/abs/2504.19413 (HTML: https://arxiv.org/html/2504.19413)
9. Zep / Graphiti paper: https://arxiv.org/html/2501.13956
10. Claude Code memory: https://code.claude.com/docs/en/memory
11. Claude Code context window and what survives compaction: https://code.claude.com/docs/en/context-window
12. Claude Code auto-compact thresholds: https://code.claude.com/docs/en/model-config
13. Prompt caching (API): https://platform.claude.com/docs/en/build-with-claude/prompt-caching
14. How Claude Code uses prompt caching: https://code.claude.com/docs/en/prompt-caching
15. Agent SDK sessions: https://code.claude.com/docs/en/agent-sdk/sessions
16. Memory tool: https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool
17. Context editing: https://platform.claude.com/docs/en/build-with-claude/context-editing
18. Compaction (API): https://platform.claude.com/docs/en/build-with-claude/compaction
19. Effective context engineering: https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
20. Codex compaction source: https://github.com/openai/codex/blob/main/codex-rs/core/src/compact.rs ; config reference: https://learn.chatgpt.com/docs/config-file/config-reference
21. OpenAI compaction guide: https://developers.openai.com/api/docs/guides/compaction
22. Codex AGENTS.md: https://learn.chatgpt.com/docs/agent-configuration/agents-md
23. Codex memories pipeline README: https://github.com/openai/codex/blob/main/codex-rs/memories/README.md
24. Codex memory read-path prompt: https://github.com/openai/codex/blob/main/codex-rs/ext/memories/templates/memories/read_path_v2.md ; constants: https://github.com/openai/codex/blob/main/codex-rs/ext/memories/src/lib.rs
25. Codex memories docs: https://learn.chatgpt.com/docs/customization/memories?surface=cli
26. ChatGPT memory: https://openai.com/index/memory-and-new-controls-for-chatgpt/
27. OpenClaw memory: https://docs.openclaw.ai/concepts/memory
28. OpenClaw memory search: https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory-search.md
29. Hermes Agent memory: https://hermes-agent.nousresearch.com/docs/user-guide/features/memory
30. Cline Memory Bank: https://docs.cline.bot/prompting/cline-memory-bank
31. Aider repo map: https://aider.chat/docs/repomap.html
32. LangMem concepts: https://langchain-ai.github.io/langmem/concepts/conceptual_guide/
33. Generative Agents: https://arxiv.org/html/2304.03442
34. SQLite FTS5 (bm25): https://www.sqlite.org/fts5.html
35. sqlite-vec: https://github.com/asg017/sqlite-vec
36. all-MiniLM-L6-v2 for transformers.js: https://huggingface.co/Xenova/all-MiniLM-L6-v2
37. EmbeddingGemma-300m: https://huggingface.co/google/embeddinggemma-300m
38. ACP session setup (mcpServers, session/load): https://agentclientprotocol.com/protocol/session-setup
