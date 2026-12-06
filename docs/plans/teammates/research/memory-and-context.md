# Teammates that remember everything, cheaply: research summary

Asked by the owner on 2026-12-06 after phase 5 merged: the teammate should remember everything,
always, without burning usage in a few messages, and the complete chat history must be kept. This
file sums up three reports in this folder:

- `conn-today.md`: what Conn does now, with file paths.
- `openbot-rakazo.md`: how OpenBot (nightly-labs/openbot, PolyForm Noncommercial: ideas only) and
  Rakazo (elie222/rakazo, Apache-2.0) do it, from their source.
- `landscape.md`: Letta/MemGPT, mem0, Zep, Claude Code, Codex, OpenClaw, Hermes and on-device search,
  with benchmarks and 38 sources.

## The one idea everyone converged on

"Remember everything" does not mean "send everything". Every serious system splits memory in three:

1. **The complete history, on disk, forever**, never in the prompt by default.
2. **A small always-on block** (1k to 2.5k tokens) of the facts that matter most, unchanged within a
   session so the prompt cache keeps it cheap.
3. **Retrieval on demand**: the agent calls a search tool over the full history (and over the
   longer list of facts) when it needs something, and reads the exact passage.

The measured results back this. Zep: about 1.6k tokens of retrieved context scored 71% against 60%
for 115k tokens of full context. Mem0: about 7% of the tokens of full context for slightly lower
accuracy and 91% lower latency. Rakazo's own evals: recent turns plus search passed 54 of 54
long-history tests, about 10% cheaper, with no summarising calls; their older summarising policy lost
rare distant facts. Summaries forget; search over the original does not.

## Where Conn stands today

- **History is not Conn's.** Conn keeps no transcripts; it reads each CLI's own store. Claude Code
  deletes transcripts older than 30 days by default (`cleanupPeriodDays`; not set on this machine),
  so a teammate's old chats can silently disappear.
- **A teammate cannot search its own past.** `conn_thread_read` reads only the current chat. The
  palette's search is for the person, covers Claude and Codex in open folders only, and scans files.
- **Sessions only grow.** Every message resumes the same CLI session; Conn passes no compaction
  settings and acts on nothing when the context fills. Each CLI's own auto-compaction then drops
  detail that is never put back. Phase 3 messages pile into the receiver's newest chat.
- **Memory is a thin layer.** Phase 5's notes (100 × 300 chars, 4k-char block) come from the dialogue
  only, never tool output or files. The review reads at most 24k chars, so long stretches between
  reviews are skipped for good.
- **Fixed cost per session start**: about 2.5k to 6k tokens for Claude, 6.5k to 9.5k for Codex and
  ACP agents (Conn's MCP tool list alone is 21k chars, 48 tools). Stable within a session, so cached,
  but most sessions start cold (parked chats, routine runs).
- **Usage**: context % per chat is known (`contextUsage()`) but nothing acts on it; review cost and
  per-teammate cost are not shown.

## What OpenBot and Rakazo do that fits Conn

OpenBot drives agent CLIs like Conn does, so its approach transfers almost directly:

- Every message kept with a full-text index; agents get `history_search` and `history_read`.
- Facts in two kinds: *essential* (always in the prompt, hard 8 KB budget) and *searchable* (found
  with a `search_memories` tool). Caps of 64 to 512 per agent.
- The memory block rides on the user message and only changes are sent after the first, so the
  cached prefix stays valid.
- A background review every 20 turns (or 15 minutes idle) reads only what is new since its last
  position, on the CLI's cheapest default model at the lowest effort, and returns add, update or
  forget operations.
- Compaction requested at 80% of the window; for CLIs that cannot compact, a fresh session seeded
  with a 32k-character packet of recent messages, built without any model call. Long idle Claude
  threads are compacted just before the cache expires.

Rakazo adds: dated memory entries with end dates that archive themselves, a separate "open work" list
so unfinished tasks do not clog memory, a hard 4 KB memory cap where the bot must make room in the
same call, and no summarising at all: the last 8 exchanges plus up to about 16k tokens of older
history, the rest searched.

## A design for Conn

All of it runs through the person's own CLIs, as today. Only the review pass and the agent's own
searches cost quota; indexing and search are local.

1. **Keep every chat, in Conn's own store.** Mirror each teammate chat into
   `~/.conn/teammates/<id>/history/` as turns finish (person, replies, tool calls with their output
   trimmed, files touched), for every CLI, so no CLI's cleanup can lose it. Optionally also raise
   Claude's `cleanupPeriodDays` for Conn's sessions.
2. **Index it locally.** SQLite with FTS5 (keyword, BM25) first; optionally on-device embeddings
   (transformers.js, a small model, sqlite-vec) merged with the keyword results. No API key, no quota.
3. **Give teammates their past as tools.** `search_history` (top 8, short snippets with chat and date)
   and `read_history` (an exact passage around a hit), across all of that teammate's chats on every
   CLI. This is what makes "remembers everything" true: nothing is ever out of reach.
4. **Two kinds of facts.** Keep phase 5's notes but split them: *pinned/essential* (always in the
   prompt, about 1k to 2.5k tokens, frozen for the session) and *searchable* (unlimited, found with
   `search_memories`). Add dates, end dates for temporary facts, and an open-work list.
5. **A cheaper, gap-free review.** Cursor-based: it reads everything since it last stopped, in
   chunks, so nothing is skipped; tool output summarised, not ignored. Cheapest model and lowest
   effort, batched, and skipped when the person's rate limit is low (Codex does this).
6. **Keep sessions small on purpose.** Watch context % per chat. At about 70%: save memory first,
   then compact (CLIs that can) or hand off to a fresh session seeded with recent turns verbatim, the
   essential facts and a pointer to `search_history` (CLIs that cannot), with no model call to build
   it. After the cache has expired (1 hour on a subscription, 5 minutes on an API key), a long idle
   chat restarts fresh with a short recap rather than re-reading 150k tokens.
7. **Order for the cache.** Stable text first (Conn's tool list, instructions, essential facts), the
   volatile last (new facts, recaps). Send memory changes as deltas within a session.
8. **Show the cost.** Per-teammate usage, review cost, and a context meter that says what Conn will do
   next ("Fresh session at 70%").

## Choices for the owner

- Mirror history in Conn's store (recommended), or only stop Claude's cleanup.
- Keyword search only (simple, small), or keyword plus on-device embeddings (better recall for
  paraphrases, about 25 to 100 MB of model and some CPU).
- Long chats: compact or hand off to a fresh session at about 70% (recommended), or leave it to
  each CLI as today.
- Messages from teammates and routine runs: keep using the receiver's newest chat, or give team work
  its own rolling session that hands off cleanly.
