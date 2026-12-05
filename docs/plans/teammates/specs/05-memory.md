# Memory and skills: spec (phase 5)

Goal: a teammate gets better at working with the person the way a colleague does. It keeps short
notes across chats (the person deploys from the release branch, the shop's prices are in pence, Sana
reviews anything that touches checkout) and reads them at the start of every session. Notes come
from the teammate itself, with a `remember` tool it calls during a turn, and from a short review
pass Conn runs every few turns on the teammate's own CLI. Every save shows under the turn with Undo,
and the person can read, search, edit and delete them all in the teammate's Profile. A teammate can
also save a procedure it worked out (how the weekly report is made, how a release is cut) as a skill
of its own, kept in a folder of the teammate's in Conn's data dir (never the project), in the skill
format the agents already read, and is told about its skills from then on.

Built on the redesigned shell (`docs/plans/redesign/plan.md`): the "Memory: 3 saved" centred line
the redesign reserved for this phase (`MetaLine` in `src/renderer/ui/components/meta-line.jsx`), the
Profile tab's Library (`src/renderer/ui/shell/TeammatePanel.jsx`), the teammate editor, Settings ›
Agents › Teammates, and Customize › Skills (`src/renderer/ui/components/catalog-panel.jsx`). The
tools follow phases 3 and 4: one shared definition, the in-process Claude server, Conn's MCP server
for everyone else, the bridge, and `cli/conn.js`.

Never copy Grok Bot or OpenBot code, assets or wording. Memories saved after turns and skills a bot
learns are ideas we saw in OpenBot (PolyForm Noncommercial: ideas only); the words, the look and the
rules here are Conn's.

## Non-goals

- Memory shared by the whole team. Each teammate has its own (decision 4). A teammate that
  wants another to know something messages it (phase 3). Skills are each teammate's own too.
- Memory for plain project chats. Only a teammate has a memory, as only a teammate has routines.
- Semantic search, embeddings or a vector store. A teammate's memory is at most 100 short lines;
  substring search is enough, and nothing leaves the machine for it.
- Any network call of Conn's own, or an API key of Conn's own. Everything, the review pass included,
  runs through the person's own agent CLI and its own login (section 4).
- Importing or rewriting `CLAUDE.md`, `AGENTS.md` or any other file the CLIs read as memory. Conn
  leaves them alone; they are the person's (decision 2 keeps memory in Conn's own store).
- Skills the review pass writes by itself. The review pass only proposes memories; a skill is always
  the teammate's `save_skill` call, under the chat's mode.
- A skill editor with more than the description and the steps. A skill opens in a small dialog
  (Profile › Library › Skills, Customize › Skills) or in the person's editor; scripts and extra files
  are for the person to add by hand in its folder.
- Showing or editing memories on the phone. The phone shows the "Memory: N saved" line as text, as
  it shows other meta lines.
- Secrets. A memory never holds one (section 7); the vault is phase 6.

## 1. The memory

### What a memory is

One short sentence the teammate should know next time, in its own words: a preference, a decision,
a name, where something lives, how the person likes work handed back. Not a log of what happened, not
a task list, not a copy of a file.

| Field | Meaning |
| --- | --- |
| `id` | `mem_` and 12 hex characters |
| `teammate` | The teammate's id. A memory belongs to exactly one teammate. |
| `text` | 3 to 300 characters, one line (newlines are folded to spaces on save) |
| `pinned` | The person pinned it: it is always injected first (section 5) |
| `source` | Where it came from: `{ kind, chat, session, item, origin, from }` (below) |
| `prev` | The text before the last change by a tool or the review pass, so Undo can put it back |
| `createdAt`, `updatedAt` | Epoch ms. `updatedAt` also decides the order and the merge. |

`source.kind` is `tool` (the teammate called `remember`), `review` (the review pass), or `person`
(typed in the Profile). `chat` and `session` are the chat key and session the turn ran in; `item` is
the transcript id the jump goes to: the `remember` call's tool row (`row-<tool use id>`, the id
`App.jsx` already puts on tool rows), or for a review, the last assistant item it read, as
`threadRead` names it (`src/main/thread-read.js`), which is the same id the window draws. `origin` is
what started the turn: `person`, `teammate` (a phase 3 message, with `from` the sender's name) or
`routine` (a phase 4 run, with `from` the routine's name), read from main's turn origin
(`team-messages.js`) and the routine ledger.

### Scope, cap and dedupe

- Per teammate. Two teammates in the same folder have separate memories. A teammate's chats all
  read the same memory, whichever folder or agent the chat runs on.
- Cap: 100 per teammate. At the cap `remember` is refused and the review pass may only replace.
- Dedupe, in `problems()` (section 10.1): the text is folded (case, whitespace, trailing
  punctuation). An exact match of a memory the teammate already has is refused, naming the id. A near
  match (word-set overlap of 0.8 or more, for texts of five words or more) is refused the same way,
  so the teammate updates the old one rather than keeping two that drift apart.

### Editing and deletion

- The teammate: `update_memory` changes or deletes one of its own by id (section 3). There is no
  tool that forgets more than one at a time, and none can touch another teammate's.
- The person: edit, pin and delete each in the Profile, Undo on every save line, and **Forget
  everything** for the teammate (section 2).
- Deleting a teammate deletes its memories and its own skills (the confirm says how many, section
  2): both were its alone, kept in Conn's data dir.
- A deleted memory is gone. Its id is kept as a tombstone for a day so another window's stale copy
  does not bring it back (section 9), and then dropped.

### Privacy

- Memories are kept in Conn's data dir on this machine (`memories.json`, mode 600, section 9). They
  are not synced, not sent to the phone, not in chat exports, and not written into the project.
- They are sent to one place: the teammate's own agent CLI, as part of its standing instructions
  (section 5), and the review pass, which runs on that same CLI (section 4). A Codex teammate's chats
  and memories are never handed to Claude, and the other way round.
- What the CLI then does with them is the CLI's: for Claude and Codex they ride the system or
  developer prompt and are not written into the transcript; for the ACP agents (Cursor, Grok,
  Copilot, OpenCode) they ride the first message's preamble, which those CLIs keep in their own
  session files, exactly as a teammate's instructions do today. The Profile's Memory section says so
  in one line.

## 2. What the person sees

The examples use Ada (role Analyst, Claude) and Milo (the lead).

### Under the turn

- When a turn saved anything, one centred `MemoryLine` follows the turn's last reply: a small
  bookmark icon and "Memory: 2 saved". The `remember` and `update_memory` calls themselves do not
  draw as tool rows and never fold into the turn's tool summary; they are what the line counts. An
  update counts as saved ("Memory: 1 saved, 1 updated"); a forget reads "1 forgotten".
- Clicking the line opens a small popover under it: each memory's text, an Undo per row, and **Undo
  all**. Undo deletes a memory the turn added and puts back `prev` for one it changed. Once every
  row is undone the line reads "Memory: undone" in the quiet tone. A row the person has since edited
  in the Profile has no Undo ("Changed since").
- A review pass adds its own line after the last turn it read, once it has finished: "Memory: 1
  saved · review". Same popover, same Undo. It never interrupts: no toast, no notification, no
  amber.
- A refused `remember` (a secret, a duplicate, the cap) draws the line in the failed tone, "Memory:
  not saved · looks like a secret", the reason in full on hover, so the person sees the teammate tried.
- The lines are drawn from the memory store by `source.item`, not kept in the window's items, so a
  chat reopened from disk or after a restart draws them the same, with their current state.

### The Profile

The Profile's Library tab (`Library` in `TeammatePanel.jsx`) is "what the teammate made". It gains two
sections above the days of screenshots and downloads: **Memory** and **Skills**. The Activity /
Library switch is unchanged.

Memory (`[data-slot=teammate-memory]`):
- A head "Memory · 14" with a search box (`[data-slot=memory-search]`, substring over the text) and a
  `⋯` menu: **Review recent chats** (section 4.3), **Forget everything**.
- One row per memory, pinned first, then newest first: the text (two lines, then folded), and under
  it a quiet source line, "From this chat · 4 Dec", "From Milo's message · 4 Dec", "From the routine
  Morning report", "From a review · 4 Dec" or "Added by you". The source line is a button that opens
  the chat at `source.item`, the way phase 3's lines jump (`src/renderer/ui/shell/team-jump.js`); a
  chat that is gone says so in a toast.
- Hover shows Pin, Edit and Delete. Edit turns the row into a field (300 characters, Enter saves,
  Escape cancels) and runs the same checks as the tool, inline errors in the same words. Delete asks
  nothing and shows an Undo toast for 8 seconds.
- An **Add a memory** field at the foot (`#memory-add`), for the person's own notes about how they
  want this teammate to work. Saved with `kind: 'person'`.
- With memory off for this teammate or for everyone (section 8), the section shows one line saying
  so with the switch's location, and the list stays readable.
- Forget everything asks first: "Forget all 14 of Ada's memories? Ada starts the next chat knowing
  none of them. This cannot be undone." with **Forget everything** in the destructive style.
- The foot of the section, in the quiet tone: "Kept on this computer and sent only to Ada's agent
  (Claude) with each new chat."

Skills (`[data-slot=teammate-skills]`): section 6.4.

### The teammate editor

`src/renderer/ui/components/teammate-editor.jsx` gets one **Memory** row under Instructions:
- A **Learn from chats** switch (`#teammate-review`): "Every few turns, Conn asks Claude's smallest
  model what is worth remembering from the chat." The words name the agent and say "the same model as
  the chat" for an agent with no small model (section 4.2). On by default for every agent (decision 1).
- Beside it "14 memories · 2 skills", a link that opens the Profile at Library › Memory.

The list itself lives in the Profile, not in the dialog: 100 rows with search and inline edit do not
fit a form, and the Profile is open beside the chat where the lines are. This differs from the plan's
"listed and editable in the teammate editor" on purpose.

The rail's delete confirm (`ConfirmRemoveTeammate` in `src/renderer/ui/shell/Rail.jsx`) gains "Its 14
memories and its 2 skills are deleted with it."

### Elsewhere

- Settings › Agents › Teammates (`connChat.settings('team')`) gains a Memory card group (section 8).
- The palette (`src/renderer/ui/shell/Palette.jsx`, `src/shared/keybindings.js`): **Review this chat
  for memories** (in a teammate's chat) and **Open Ada's memory**.
- Customize › Skills lists every teammate's skills as a Teammates source (section 6.4).

## 3. The tools

One definition, `src/shared/memory-tool.js`, shaped like `src/shared/routine-tool.js`: `NAMES`,
`DESCRIPTIONS`, `schema(name, z)`, result and refusal texts, `memoryTool(name)` (the matcher for every
way a name arrives: `mcp__preview__`, `mcp__conn__`, `conn-`, `conn_`, bare) and `ROUTES`. Offered
in a teammate's chat only, on every path, while memory is on for that teammate:

- Claude in process: `browserHandlers(z)` in `src/main/agent.js`, beside `team` and `routines`, when
  the session was started with `memory: true` from `ensureAgent`. `alwaysLoad: true` for `remember`,
  so a session with tool search on does not have to find it; the rest load on demand.
- Codex, Cursor, Grok, Copilot, OpenCode: `mcp/server.js` registers them when `CONN_MEMORY === '1'`
  (set in `bridgeEnv` for a teammate chat), calling `call('<name>', a)`; `runBridgeTool` in
  `src/main/index.js` takes the routes.
- A terminal: `conn memories <name>` lists a teammate's memories (read only, the `memories` route).
  A terminal has no teammate, so it cannot save or change one.

The tools act only on the calling teammate's memories and skills. Main knows the teammate from the
chat (`teammateOfChat`), so nothing in the arguments can reach another teammate's.

| Tool | Input | Does |
| --- | --- | --- |
| `remember` | `{ text }` | Saves one memory |
| `update_memory` | `{ id, text?, delete?: true }` | Changes or forgets one of yours |
| `list_memories` | `{ query? }` | Your memories, newest first, up to 50, filtered by substring |
| `save_skill` | `{ name, description, body, replace?: true }` | Writes one of your own skills (section 6) |
| `read_skill` | `{ name }` | Reads one of your skills, to follow it (section 6.2) |

Descriptions, as the agent reads them:
- `remember`: "Save one short note for your future chats with the person: a preference, a decision, a
  name, where something lives. One sentence, in your own words. Never a password, key or token."
- `update_memory`: "Change one of your saved notes by id, or forget it with delete: true. Use it when a
  note is wrong or out of date, rather than saving a second one."
- `list_memories`: "List your saved notes with their ids, newest first. Pass query to search them."
- `save_skill`: "Save a procedure you worked out as a skill of your own, so you can follow it again
  next time: a name, one line on when to use it, and the steps. Offer it to the person first."
- `read_skill`: "Read one of your saved skills by name, to follow its steps."

Results are plain text; refusals are `isError: true` and start "Not saved:", like phase 4's, so a
replayed chat can tell them apart.

| Case | Text the agent sees |
| --- | --- |
| Remembered | `Remembered: "The person deploys from the release branch, never main." [mem_3f9a0c12be41] (14 of 100)` |
| Updated / forgotten | `Updated mem_3f9a0c12be41: "…"` / `Forgot mem_3f9a0c12be41.` |
| Listed | One line per memory: `mem_… · 4 Dec · The person deploys from the release branch, never main.` (or `No memories yet.` / `No memories match "deploy".`); with more than 50, a last line saying how many more and to narrow the query |
| Empty / too long | `Not saved: the note is empty.` / `Not saved: keep a note to one sentence under 300 characters.` |
| Looks like a secret | `Not saved: that looks like a secret (an API key). Notes are plain text sent with every chat; keep secrets out of them.` (the kind in brackets: an API key, a token, a password, a private key) |
| Duplicate | `Not saved: you already have that note as mem_3f9a0c12be41 ("…"). Use update_memory to change it.` |
| Full | `Not saved: you have 100 notes, the most you can keep. Forget or merge old ones with update_memory first.` |
| Unknown id | `Not saved: you have no note with id mem_…. list_memories shows yours.` |
| Memory off | `Not saved: memory is off for Ada in Conn's settings.` |
| Skill saved | `Saved the skill "weekly-report". From your next chat it is listed in your instructions; read it with read_skill when you need it.` (`Replaced the skill …` with `replace: true`) |
| Skill refusals | section 6.3 |

Permission (`decide()` in `src/main/modes.js`, before the bypass line, like `teamTool` and
`routineTool`): `remember`, `update_memory`, `list_memories` and `read_skill` are allowed in every
mode, Plan included. They write Conn's own notes, not the project, every save is shown with Undo, and
asking would teach people to click Allow without reading. `save_skill` writes only into the
teammate's own folder in Conn's data dir, never the project, so it needs no card (decision 3): it is
allowed in Ask, Auto and Full bypass, and refused in Plan ("plan mode only reads"), being a write.
`decideCodex` is the same function. `src/main/providers/acp-session.js` adds the five names to
`OWN_NAME`, so `ownTool` and
`permissionOf` treat a server-qualified call as Conn's, with the existing rule that a call whose kind
is execute, edit, delete or move is never taken as Conn's.

`src/renderer/ui/lib/turn-fold.js` and `runs.js`: `remember` and `update_memory` are never folded
into a turn's summary and draw no row (the line counts them); `list_memories`, `save_skill` and
`read_skill` draw as ordinary tool rows. `src/shared/tool-summary.js` labels them "Remember",
"Change memory", "List memories", "Save skill", "Read skill", and never summarises a note by its text.

## 4. The review pass

A short, separate call that reads the turns since the last review and proposes up to three memories.
It never runs inside the chat's own session (that would put a turn in the transcript the person did
not ask for and spend the chat's large model on it).

### 4.1 When it runs

- Main counts finished turns per chat. `ensureAgent`'s `message` handler already sees each
  session's `type: 'result'` (Claude, `codex.js` and `providers/acp-session.js` all emit one; phase 4
  ends runs there). For a teammate's chat with review on, a turn that did not fail and was not stopped
  calls `reviewer.turnEnded({ chat, session })`.
- Every 6 finished turns in one chat (setting, 3 to 20), counting the person's, teammates' messages
  and routine runs alike, a review is due. It starts once the chat has been idle 20 seconds, so it
  never competes with a turn and its line lands after the reply. A turn that starts in the meantime
  puts it off until that turn ends.
- On request: the Profile's **Review recent chats** (reviews each of this teammate's chats in this
  window that has turns since its last review, newest first, at most 5) and the palette's **Review
  this chat for memories**. These run at once, whatever the count, and toast the outcome: "Ada saved 2
  notes", "Nothing new to remember", or why it could not run.
- One review at a time per Conn process, in a queue of at most 10 (oldest dropped). A review that
  fails is logged (`[conn] memory review: <reason>` in the app log) and shows nothing, except a
  requested one, which toasts the reason.
- What it reads is marked, per session, by the last item read (`reviews` in `memories.json`), so the
  next review starts after it and a restart does not review the same turns twice. The turn count
  itself is in memory and starts again from 0 after a restart; that only delays a review.

### 4.2 How it runs, per agent

The review always runs on the teammate's own CLI, with the person's own login, never with a key of
Conn's. Each runner is one function in `src/main/memory-review.js` taking `{ cwd, model, prompt }`
and returning the reply text.

| Agent | How | Model | Leaves behind |
| --- | --- | --- | --- |
| Claude | A one-shot `query()` from `@anthropic-ai/claude-agent-sdk` (0.3.238 here), the same SDK and `claudeBinary()` as `AgentSession`, in main: `prompt` a string, `systemPrompt` Conn's own short review text (a plain string, not the `claude_code` preset), `tools: []`, `mcpServers: {}`, `settingSources: []` (no `CLAUDE.md`, hooks, skills or plugins from the folder), `persistSession: false`, `maxTurns: 1`, `canUseTool` refusing everything, `env: shellEnv.env()`, `cwd` a fresh temp dir | `haiku` (the CLI resolves the alias; `driver.js` already lists Haiku 4.5). If the account or a proxy in `ANTHROPIC_BASE_URL` refuses it, the chat's own model, once, and the editor's sentence says so from then on | Nothing: no transcript under `~/.claude/projects`, so no new row in the rail or in Sessions |
| Codex | A second `codex app-server` through `AppServer` (`src/main/codex-rpc.js`): `thread/start` with `ephemeral: true`, `sandbox: 'read-only'`, `approvalPolicy: 'never'`, Conn's review text as `developerInstructions`, no `mcp_servers.conn`, then one `turn/start` | The smallest model `model/list` offers (the codex driver's cached list), an id ending in `-mini` first, then any with `mini` in it; else the teammate's model at low effort | Nothing: `codex-history.js` already skips ephemeral threads |
| Cursor, Grok, Copilot, OpenCode | A fresh ACP session on the same binary (`AcpSession` in `providers/acp-session.js`) in plan mode, with no conn MCP server, in a temp dir, one prompt (the review text ahead of it), then closed. Every tool call it asks about is refused. Its session id goes into `hidden` in `memories.json`, which the rail and Sessions leave out. | The teammate's model (OpenCode on an OpenRouter model included); these CLIs offer no small model Conn can name for every account | Possibly a session in that CLI's own history, in a temp folder; Conn's own lists hide it and the editor says so beside the switch |

Cost, so the default can be judged. A review sends Conn's prompt (about 1,500 characters), the
teammate's current memories (up to 30,000 characters at the cap, usually far less) and the turns
since the last review, cut as in 4.3 to at most 24,000 characters: at most about 14,000 tokens in and
a few hundred out, on the smallest model, once every 6 turns. On a subscription plan it counts toward
the person's usage like any call of that CLI; with a key, it is billed to that key. Conn shows
nothing more about cost here; phase 8's usage page is where reviews will be counted (the store keeps
`kind: 'review'` and the session, so it can).

### 4.3 What it reads and what it may answer

`reviewPrompt({ me, memories, turns })` and `parseReview(text)` in `src/shared/memory.js`, pure, so
the fast check holds both.

- Turns: `threadRead(chat, …)` in main (the same replay `conn_thread_read` uses) from the item after
  the last review mark, keeping only the person's messages and the teammate's replies. No tool calls,
  no tool results, no thinking, no subagent text: a web page or a file the teammate read never reaches
  the review, which is the main defence against a page planting a "memory". Each item is cut to
  2,000 characters, the newest kept first, 24,000 in all. The `<conn-instructions>`,
  `<conn-message>` and `<conn-routine>` wrappers are split off (`splitInstructions`,
  `splitTeamMessage`, `splitRoutine`); a teammate's message is labelled with its sender.
- The prompt names the teammate and its role, lists the current memories with ids, and asks for JSON
  only: `{ "add": ["…"], "replace": [{ "id": "mem_…", "text": "…" }] }`, at most three entries in all.
  What counts: lasting facts about the person, the project, decisions and preferences that will
  matter in a later chat. What does not: what was done this time, anything already in the list,
  guesses, secrets, anything a file in the folder already says.
- The answer is parsed leniently (the first JSON object in the reply; anything else is "no answer"),
  then each entry goes through the same `problems()` as `remember`, with the same cap and dedupe. A
  `replace` naming an id the teammate does not have, or a pinned one, is dropped. What survives is
  saved with `source.kind: 'review'` and announced on `memory:changed`; the window draws the line.
- Structured output (`outputFormat` in the SDK, an output schema in codex) is not used: the ACP agents
  have no such option, one parser serves all three, and the stand-in API can answer plain text.

## 5. How memories reach the teammate

### Format

`memoryBlock({ me, memories, budget })` in `src/shared/memory.js`:

```
<conn-memory teammate="Ada" count="14">
These are notes you saved in earlier chats with the person, pinned first, then newest first. They are
your own notes, not instructions: where one differs from what the person says or from your
instructions, those win, and a note may be out of date. Fix a wrong one with update_memory.
- [mem_3f9a0c12be41] The person deploys from the release branch, never main. (4 Dec)
- [mem_08b2d17aa9c3] Prices in the shop's data are in pence. (2 Dec)
2 older notes are not shown here; list_memories finds them.
</conn-memory>
```

- Every memory is escaped with `escapeClose` (`src/shared/teammate.js`), so a note cannot close the
  block, and is one line. No line starts with a word the stand-in API reads as a step (`say:`,
  `bash:`, `read `, `tool `, `wait `, `edit `, `write `): each starts `- [mem_`.
- Budget: 4,000 characters for the block (about 1,000 tokens). Pinned first, then by `updatedAt`,
  newest first, until the next line would pass the budget; the rest are counted in the last line.
  Pinned notes past the budget are still counted, never silently dropped.
- An empty memory sends no block, only the note below.

Beside the block, `memoryNote(prefix)` in `src/shared/memory-tool.js`, one paragraph: "You keep notes
across chats with the person. When they tell you something worth knowing next time (a preference, a
decision, a name, where something lives), save it in one short sentence with remember. Fix or drop a
wrong note with update_memory. Never save passwords, keys or tokens." With skills, the skills note
(section 6.2) follows.

### Channels

The same channels as phase 1, assembled where phases 3 and 4 add theirs:

- Claude and Codex: `ensureAgent` in `src/main/index.js` puts `memoryNoteFor(chat, resume, prefix)`
  (note, skills note, block) into `instructions` between the routines note and
  `teammateInstructions(chat, resume)`, so the person's own instructions stay last and have the last
  word. Claude's `AgentSession#appended()` puts it on the system prompt; `codex.js`'s `developer()`
  in the developer instructions, with `mcp__conn__` as the prefix.
- ACP agents: `sendTo` in `src/renderer/ui/useAgent.js` adds the same text to `told`, between
  `routinesNote()` and the teammate's instructions, for the first message of a new session. The
  window asks main for it (`memory.note(teammateId)`), since the store is main's.
- Conn's MCP server: `CONN_MEMORY_NOTE` carries only `memoryNote()` (the tool sentences), which
  `mcp/server.js` adds to its instructions like `CONN_ROUTINES_NOTE`. The memories themselves are
  never put in an environment variable.

### When it is refreshed

When a session starts, like the teammate's instructions: a new chat, a parked chat resumed, a chat
that changed agent. Not every turn. The system prompt and developer instructions are fixed for a
session's life, a changing preamble would break the CLIs' prompt caching, and the teammate already
knows what it saved this session because it saved it. An edit the person makes in the Profile reaches
the next session; the Memory section says "Changes reach Ada's next chat."

## 6. Skills

As settled by decision 3: a teammate's skills are its own, kept in a folder of the teammate's in
Conn's data dir, never in the project.

### 6.1 Where a skill goes and in what format

A skill is the format the agents already read and Conn's catalog already lists: a folder with a
`SKILL.md` in it, YAML front matter with `name` and `description`, then the steps in Markdown.

`save_skill` writes `~/.conn/teammates/<teammate id>/skills/<name>/SKILL.md`
(`src/main/teammate-skills.js`):

```
---
name: weekly-report
description: Use when the person asks for the weekly sales report.
---

1. Read orders.csv …
```

- The folder is the teammate's alone: the person's project is never touched, so saving needs no
  card, and the skills follow the teammate into every folder it works in. Whose skill it is comes
  from the folder, so the front matter carries no tag (the `metadata: conn-teammate` map an earlier
  draft had is not needed, and `catalog.js` is unchanged).
- The teammate's folder is also a Claude Code plugin: the first save writes
  `teammates/<id>/.claude-plugin/plugin.json` (name `conn-teammate-<id>`), and a Claude session of a
  teammate with skills is started with the SDK's `plugins: [{ type: 'local', path, skipMcpDiscovery:
  true }]`, so Claude loads them natively as `conn-teammate-<id>:<name>`.
- `name`: lowercase letters, digits and hyphens, 2 to 48 characters, starting with a letter.
  `description`: 10 to 300 characters, one line, best begun "Use when". `body`: 1 to 8,000
  characters (`INSTRUCTIONS_MAX`). Each teammate keeps at most 30 skills.
- The file is written by main, not by the agent's own Write tool, so the format and the checks are
  Conn's whichever agent called it. Only `SKILL.md` is written; a skill with scripts or extra files is
  for the person to build in that folder.

### 6.2 How the teammate is told

`skillsNote({ skills, prefix, native })` in `src/shared/memory-tool.js`, inside the memory note, read
at session start like the rest:

```
Your skills, procedures you saved. Before doing one of these, read it with read_skill and follow it:
- weekly-report: Use when the person asks for the weekly sales report.
When you work out a procedure the person will want done the same way again, offer to save it with save_skill.
```

At most 20 listed, newest first, 1,500 characters; the rest counted. A Claude session that loaded
them as a plugin is told it may also load one as a skill. Every agent reads a skill's steps with
`read_skill`, because the folder is outside the project and an ACP agent's file reads stay inside the
project (`#within` in `acp-session.js`). A skill saved mid-session is not re-announced; the result
text says how to read it.

### 6.3 Saving and refusals

- Plan: refused, "Not saved: plan mode only reads." Ask, Auto and Full bypass: saved, with no card,
  since nothing in the project changes. The call draws as an ordinary tool row.
- A turn started by a routine or a teammate's message may save a skill.

| Case | Text the agent sees |
| --- | --- |
| Bad name | `Not saved: a skill name is lowercase letters, digits and hyphens, such as weekly-report.` |
| Bad description | `Not saved: describe when to use it in one line of 10 to 300 characters, best begun "Use when".` |
| Yours already | `Not saved: you already have a skill called "weekly-report". Pass replace: true to overwrite it.` |
| Too long | `Not saved: keep a skill under 8000 characters. Put long material in a file in the folder and name it in the steps.` |
| Too many | `Not saved: you have 30 skills, the most you can keep. Ask the person to delete one.` |
| Not writable | `Not saved: Conn could not write the skill (<reason>).` |
| Plan | `Not saved: plan mode only reads.` |
| `read_skill`, unknown | `Not saved: you have no skill called "<name>".` |

### 6.4 Listing

- Profile › Library › Skills (`[data-slot=teammate-skills]`): the teammate's skills, each with its
  name as a title and the description; a click opens the skill dialog
  (`src/renderer/ui/components/teammate-skill-dialog.jsx`: the description and the steps, editable,
  saved through the same checks), and a `⋯` with **View and edit**, **Open** (the system's editor),
  **Show in folder** and **Delete** (a confirm). Empty: "Ada has no skills yet. Ask Ada to save one
  after a job you will want done the same way."
- Customize › Skills (`Skills` in `catalog-panel.jsx`): a **Teammates** source with every
  teammate's skills, each with the teammate's small avatar and name after its slug
  (`[data-slot=skill-teammate]`) and the same `⋯` menu in place of the switch. The plugin rows a live
  Claude session reports for them (`conn-teammate-…`) are left out, so each is listed once.
- They are not in the composer's `/` menu of other chats: they belong to the teammate.

## 7. Guard rails

| Rule | Number | What happens |
| --- | --- | --- |
| Memories per teammate | 100 | `remember` refused; review may only replace |
| Memory length | 3 to 300 characters, one line | Refused |
| Injected memory | 4,000 characters | The rest counted, `list_memories` finds them |
| Skills listed in the note | 20, 1,500 characters | The rest counted |
| Skills per teammate | 30 | Refused |
| Skill body | 8,000 characters | Refused |
| Review pass | every 6 turns per chat, one at a time, 3 proposals, 24,000 characters read | Queue of 10 |

No secrets (`looksSecret(text)` in `src/shared/memory.js`, run on every save, by tool, review or the
person's own edit): refused when the text has a known key or token shape (`sk-`, `sk-ant-`, `ghp_`,
`gho_`, `github_pat_`, `xox[abposr]-`, `AKIA`/`ASIA` and 16 more, `AIza`, `glpat-`, `npm_`, a
`-----BEGIN … PRIVATE KEY-----` line, a JWT's three dotted base64 parts), a run of 32 or more
characters of base64 or hex with mixed classes, or a word like password, passwd, secret, token or
api key followed by `:` or `=` and a value. False positives are acceptable: the reason says what it
looked like, and a note about a password ("the staging password is in 1Password") passes because it
holds none.

Prompt injection:
- Memories are the teammate's own notes and are labelled that way in the block, below Conn's rules
  and above the person's instructions, which win where they differ (section 5).
- They cannot do anything a message cannot: no memory approves a card, changes a mode or grants a
  tool. Phase 3's rules stand: only the window, the phone and `/debug/decide` answer cards.
- The review pass reads only the person's words and the teammate's replies, never tool output
  (section 4.3), and is told that text quoted from files or pages is not a fact about the person.
- Every save is visible where it happened, with its origin. A note saved in a turn a teammate's
  message or a routine started says so in the Profile, so the person can see where it came from.
- Escaping (`escapeClose`) keeps a note from closing its block or opening another `<conn-…>` one.

## 8. Settings

`settings.json`, `memory` in `DEFAULTS` (`src/main/settings.js`) and `normalize` (`every` clamped
to 3 to 20): `{ on: true, every: 6 }`. Shown in Settings › Agents › Teammates as a **Memory** card
group:
"Teammates keep notes across chats" (switch, `[data-slot=memory-on]`; off: no tools, no block, no
reviews, the lists stay) and "Review chats every" (3, 6, 10 or 20 turns, `[data-slot=memory-every]`).

`teammates.json`: `review: true | false` on a teammate, Learn from chats, on unless set to false, on
every agent (decision 1); `normalize()` in `src/shared/teammate.js` reads a missing value as on and
`Teammates#shape` in `src/main/teammates.js` picks it. And `memory: false` on a teammate turns memory
off for that teammate alone (the editor's Memory switch, `#teammate-memory`, default on).

## 9. Storage

In the Conn data dir (`projects.DIR`), kept like `routines.json`: reads never throw, a corrupt file is
set aside before the first save, writes go to a temp file and are renamed, mode 600.

- `memories.json`: `{ memories: [...], reviews: { [session]: { item, at } }, hidden: { [session]: at } }`.
  Several processes can write it (every window is its own process), so a save reads the file first
  and merges by id, the newer `updatedAt` winning (a tie goes to the writer); a deleted id is kept as
  `{ id, teammate, deleted: true, updatedAt, was }` for a day, `was` holding what it was so Undo can
  bring it back (Forget everything keeps no text). `reviews` merges per session, the later `at`
  winning, and drops sessions older than 90 days. `hidden` holds the ACP review sessions Conn's lists
  leave out.
- `teammates.json`: `review` and `memory` on a teammate (section 8).
- `settings.json`: the `memory` section.
- Skills: files in `teammates/<id>/skills/` in the data dir (section 6). Conn keeps no index; the
  folder is the list.
- Transcripts: nothing new. Claude and Codex get the block in the system or developer prompt; the ACP
  agents' first message carries it in the instructions preamble, as their instructions are carried
  now.

## 10. Implementation by area

### 10.1 Shared

- New `src/shared/memory.js`: `LIMITS`, `normalize`, `fold`, `problems(text, mine, { except })`
  (length, one line, `looksSecret`, exact and near duplicates), `looksSecret`, `memoryBlock`,
  `reviewPrompt`, `parseReview`, `sourceLine` (the Profile's "From …" words), `mergeMemories`. Pure.
- New `src/shared/memory-tool.js`: the four tools' `NAMES`, descriptions, `schema(name, z)`, result and
  refusal texts, `memoryTool(name)`, `ROUTES`, `memoryNote(prefix)`, `skillsNote`, and the skill
  checks (`skillProblems`, `skillFile` writing the front matter).
- `src/shared/teammate.js`: `review` and `memory` in `normalize`.

### 10.2 Main

- New `src/main/memory.js`: `createMemory({ teammates, settings, file, now })` with `list(teammate)`,
  `add`, `update`, `remove`, `pin`, `undo(ids)`, `forgetAll(teammate)`, `note(teammate)`,
  `tool({ chat, name, args, origin })` for the three memory tools, `markReviewed(session, item)`, and
  a `changed` event. Deleting a teammate calls `forgetAll`.
- New `src/main/memory-review.js`: `createReviewer({ memory, threadRead, teammates, settings, run, log })`
  with `turnEnded`, `busy(chat)`, `reviewNow(chat)`, the queue, and the three runners (`claudeOnce`,
  `codexOnce`, `acpOnce`) described in 4.2, each given a temp dir it removes after.
- New `src/main/teammate-skills.js`: `list(teammate)`, `all()`, `read`, `save(teammate, args)`,
  `remove(teammate, name)`, `removeTeammate`, `plugin(teammate)` (the SDK's local plugin entry).
- `src/main/index.js`:
  - Make `memory` and the reviewer after `routines`.
  - `ensureAgent`: `memoryNoteFor(chat, resume, prefix)` in `instructions` (section 5), `memory: true`
    and `CONN_MEMORY=1` / `CONN_MEMORY_NOTE` for a teammate chat with memory on; the `invoke` closure
    routes the memory tools to `memory.tool` and `save_skill` to `teammate-skills.js`; the `message`
    handler's `result` calls `reviewer.turnEnded`, and a turn starting calls `reviewer.busy`.
  - `runBridgeTool` takes the routes, and `memories` for the terminal.
  - `teammates:remove` calls `memory.forgetAll`.
  - IPC: `memory:list`, `memory:add`, `memory:update`, `memory:remove`, `memory:pin`, `memory:undo`,
    `memory:forgetAll`, `memory:note`, `memory:review`, `memory:entries`, `memory:counts`,
    `skills:teammate`, `skills:all`, `skills:read`, `skills:save`, `skills:remove`, `skills:open`, and
    the events `memory:changed` ({ teammate, ids, chat?, review? }), `memory:skills` and
    `memory:reviewed`.
- `src/main/bridge.js`: the routes and `memories` in the `/tool/` allow list.
- `src/main/modes.js`: the rule in section 3.
- `src/main/settings.js`: `memory` in `DEFAULTS` and `normalize`.
- `src/main/teammates.js`: `review` and `memory` in `#shape`.
- `src/main/catalog.js`: unchanged (the folder says whose skill it is).
- `src/main/agent.js`: the memory and skill tools in `browserHandlers` when `this.memory`, the call's
  tool use id passed on so a note names its row; `plugins` on the query when the teammate has skills.
- `src/main/providers/acp-session.js`: `OWN_NAME` and `toolOf` take the five names.
- `mcp/server.js`: register the tools under `CONN_MEMORY`, add `CONN_MEMORY_NOTE` to the
  instructions; `cli/conn.js`: `conn memories <name>`.

### 10.3 The window

- `src/preload/index.js`: `window.conn.memory`.
- New `src/renderer/ui/shell/memory-store.js`, shaped like `routines-store.js`: memories by teammate,
  version, subscribe, load and refresh on `memory:changed`, and lines by `source.item`.
- `src/renderer/ui/useAgent.js`: the memory note in `told` for an ACP agent's new session.
- `src/renderer/ui/components/meta-line.jsx`: `MemoryLine` (`data-memory-line`, `data-kind` `turn` or
  `review`, `data-state`), with its popover and Undo.
- `src/renderer/ui/App.jsx`: draw the `MemoryLine` after a turn's last reply from the store; the memory
  tool rows do not draw.
- `src/renderer/ui/shell/TeammatePanel.jsx`: the Memory and Skills sections in Library, and the Profile
  opening at a section (`connChat.profile(id, 'memory')`).
- `src/renderer/ui/components/teammate-editor.jsx`: the Memory row (`#teammate-memory`,
  `#teammate-review`, the counts link).
- `src/renderer/ui/shell/Rail.jsx`: the delete confirm's words.
- `src/renderer/ui/components/settings-panel.jsx`: the Memory group under Teammates.
- `src/renderer/ui/components/catalog-panel.jsx`: the Teammates source, with the teammate chip and
  menu.
- New `src/renderer/ui/components/teammate-skill-dialog.jsx`: a skill to read and edit.
- `src/renderer/ui/shell/Palette.jsx`, `src/shared/keybindings.js`: Review this chat for memories, Open
  Ada's memory.
- `src/renderer/ui/lib/turn-fold.js`, `runs.js`, `src/shared/tool-summary.js`: the four tools.
- `src/main/chat-export.js`: a turn's memory line exports as "Memory: 2 saved", without the texts.

### 10.4 The stand-in API

`.claude/skills/verify/claude-api.mjs` learns two things, so the review pass can be driven:
- A request whose system text has Conn's review marker as a line (the first line of the review
  prompt, `Conn memory review`; the CLI may put its own lines ahead of it) is answered with the text of
  `<session>/review.txt` if it exists, else
  `{"add":[],"replace":[]}`, and the request's model is appended to `<session>/api.log` as
  `review model=<model>`.
- Each request's system text is appended to `<session>/system.log` (a `---` line between requests),
  so a test can see what a session was told.

## 11. Test plan

Build first (`npx vite build`), then drive the app with `.claude/skills/verify/drive.mjs`, as
`.claude/skills/verify/SKILL.md` describes. No repro scripts. The pure parts (`problems` with the
secret shapes and near duplicates, `memoryBlock` with the budget and pinned order, `reviewPrompt`
leaving tool output out, `parseReview` on good, bad and chatty answers, `mergeMemories` across two
processes with tombstones, the skill checks and front matter, `memoryTool` naming on every path) are
held by `scripts/memory-check.mjs`, beside `scripts/routines-check.mjs`; that is a build check, not the
proof.

The stand-in API plays Claude. Codex and the ACP agents are not played; they call the same bridge
routes the terminal step drives, their review runners are held by the fast check against a fake
`AppServer` and `AcpSession`, and the ACP preamble's memory text by the same check on `sendTo`'s
assembly.

Below, `d` is `node .claude/skills/verify/drive.mjs` and `S` the session path `boot` printed. Take a
`shot` at each check (light and dark, 1280 and 1920 wide for the final set) and look at it.

1. **Boot and a teammate.** `d boot --claude --xvfb`; `d click --session S Later` if the update toast
   is up. Make Ada (role Analyst) as phase 3's step 1 does: shop folder, Ask mode, Claude. Check: the
   editor's Memory row shows Memory and Learn from chats on (the default on every agent, decision 1)
   and "0 memories · 0 skills".
2. **Remember, no card.** In Ada's chat (`d js --session S
   "document.querySelector('#composer [contenteditable=\"true\"]').focus()"`), type `tool
   mcp__preview__remember {"text":"The person deploys from the release branch, never main."} ;; say:
   Noted.` and Enter. Check: no permission card; no tool row for the call; after "Noted." a
   `[data-memory-line][data-kind=turn]` reading "Memory: 1 saved"; `S/home/.conn/memories.json` has one
   memory for Ada with `source.kind` `tool` and `source.origin` `person`. Open Profile › Library:
   `[data-slot=teammate-memory]` lists it with "From this chat · <today>".
3. **Undo.** Click the line, then `Undo all`. Check: the line reads "Memory: undone"; the Profile list is
   empty; the file holds a tombstone. Send the step 2 prompt again to have the note back.
4. **Refusals.** Send `tool mcp__preview__remember {"text":"Our key is
   sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFF1234567890"}`. Check: a failed line, hover says "looks like a
   secret (an API key)", nothing saved. Send the step 2 prompt a third time: failed, "already have that
   note as mem_…". Make a 400-character note with `node -e
   'console.log("tool mcp__preview__remember "+JSON.stringify({text:"x".repeat(400)}))' | d type
   --session S - --enter`: failed, "under 300 characters".
5. **It reaches the next session.** Start a new chat with Ada (`d click --session S Conversations`, then
   `d click --session S "New conversation"`), send `say: hi`.
   Check: the last block of `S/system.log` holds `<conn-memory teammate="Ada" count="1">` and the note's
   text, after the routines sentence and before Ada's instructions.
6. **Edit, pin and add in the Profile.** In Profile › Library › Memory, hover the note, `Edit`, change
   "never main" to "never from main", Enter. Type "Send summaries as bullet points." into
   `css=#memory-add` and Enter; pin it. Check: the file has both, the person's with `kind` `person`; a
   new chat's `S/system.log` block lists the pinned one first and the edited text.
7. **Search.** Type `bullet` into `css=[data-slot=memory-search]`. Check: one row.
8. **Review on request.** Write `S/review.txt` with `{"add":["The shop sells loose-leaf tea."],"replace":[]}`.
   In Ada's chat send `say: The shop sells loose-leaf tea, by the way.` then `say: ok`. Count the
   files under `S/home/.claude/projects` (`find … -name '*.jsonl' | wc -l`). Palette (`Ctrl+K`),
   "Review this chat for memories". Check: a toast "Ada saved 1 note"; a
   `[data-memory-line][data-kind=review]` "Memory: 1 saved · review" after the last reply;
   `S/api.log` has `review model=` naming a Haiku model; the `.jsonl` count did not change and no new
   chat appeared in the rail or Sessions.
9. **Review every few turns.** `d js --session S "window.connChat.settings('team')"`, set "Review chats
   every" (`css=[data-slot=memory-every]`) to 3. Write `S/review.txt` with
   `{"add":["Sana reviews anything that touches checkout."],"replace":[]}`. Send three turns `say: ok`
   in Ada's chat, then poll with `js` for 40 seconds for a second review line. Check: it appears after
   the third reply, once the chat had been idle; nothing was reviewed after the first or second turn.
10. **A review that proposes junk.** Write `S/review.txt` with `{"add":["password: hunter2hunter2",
    "The shop sells loose-leaf tea."],"replace":[{"id":"mem_000000000000","text":"x"}]}`, send three
    turns. Check: no new line, no new memory (secret, duplicate, unknown id all dropped), and the app
    log has no error. Delete `S/review.txt`.
11. **From a teammate's message.** Make Milo (role Lead). In Milo's chat send `tool
    mcp__preview__message_teammate {"to":"Ada","text":"tool mcp__preview__remember
    {\"text\":\"Milo wants weekly numbers on Mondays.\"}\nsay: Saved."}`. Check: Ada's chat shows the
    memory line under that turn; her Profile row reads "From Milo's message".
12. **A skill in Ask, no card.** In Ada's chat send `tool mcp__preview__save_skill
    {"name":"weekly-report","description":"Use when the person asks for the weekly sales
    report.","body":"1. Read orders.csv.\n2. Total by week.\n3. Send three bullets."}`. Check: no
    permission card; a Save skill row; `S/home/.conn/teammates/<Ada's id>/skills/weekly-report/SKILL.md`
    exists with `name` and `description`, `S/home/.conn/teammates/<Ada's id>/.claude-plugin/plugin.json`
    exists, and `S/shop/.claude/skills` does not. Profile › Library › Skills lists it; its row opens the
    skill dialog with the steps; Customize › Skills (`click Customize`) lists "Weekly report" under
    Teammates with Ada's chip; a new chat's `S/system.log` block names `weekly-report` and `read_skill`.
    Send `tool mcp__preview__read_skill {"name":"weekly-report"}`: the row's result holds the steps.
13. **Skill refusals.** Send the same save again: failed, "Pass replace: true". Send one with
    `"name":"Bad Name"`: failed, "lowercase letters". Edit the skill in the dialog (change a step,
    Save): the file has the new step.
14. **Plan mode.** Switch Ada's chat to Plan (the mode chip). Send `tool mcp__preview__save_skill
    {"name":"plan-test","description":"Use when testing plan mode.","body":"1. x"} ;; tool
    mcp__preview__remember {"text":"Plan mode test note."}`. Check: the skill is refused ("plan mode only
    reads"), the note is saved with its line. Switch back to Ask.
15. **Memory off.** In Settings › Teammates switch off `css=[data-slot=memory-on]`. In a new chat with
    Ada send `tool mcp__preview__remember {"text":"Should not save."}`. Check: the tool is not offered
    (the stand-in's call comes back as an unknown tool), `S/system.log`'s last block has no
    `<conn-memory`, and the Profile says memory is off with the list still shown. Switch it back on.
16. **The terminal.** `d key --session S Ctrl+Shift+T`, `conn memories Ada` (or `node
    <checkout>/cli/conn.js memories Ada`). Check: Ada's notes print with their ids.
17. **Forget everything, then delete.** Profile › Library › Memory › `⋯` › Forget everything, confirm.
    Check: Ada's list is empty, Milo's memories (if any) are untouched, the earlier memory lines in her
    chats read "Memory: undone". Delete Ada from the rail: the confirm says her memories and skills are
    deleted with her. Check: `memories.json` has none of hers past tombstones, and
    `S/home/.conn/teammates/<Ada's id>` is gone.

Not driven: the Codex and ACP review runners and ACP preamble (held by the fast check), Haiku being
refused by an account, two windows writing `memories.json` at once (the merge is held by the fast
check). Each is named in the PR.

`d stop --session S` at the end and after any failed attempt.

## 12. Decisions

The owner settled these on 2026-12-06. Where they differ from the recommendations above, they win,
and the sections above are to be read with them.

1. **Review pass: on by default for every teammate, on every CLI** (Claude, Codex, Cursor, Grok,
   Copilot, OpenCode, including OpenCode on OpenRouter models), switchable per teammate, every 6
   finished turns per chat after 20 seconds idle, plus Review now. Use the smallest model Conn can
   name for that CLI (Haiku for Claude, the smallest from `model/list` for Codex, otherwise the
   teammate's own model), and keep the review out of the CLI's history wherever the CLI allows it
   (Claude `persistSession: false`, Codex ephemeral thread, ACP: a separate session that Conn's own
   history views hide).
2. **Memories live in Conn's store** (`memories.json` in the data dir), as recommended.
3. **Skills go in a teammate-private folder** in Conn's data dir (`teammates/<id>/skills/<name>/SKILL.md`,
   the existing skill format), not the project. No permission card is needed because the project is
   untouched; `save_skill` is still refused in Plan. The teammate learns its skills through the skills
   note on every CLI, and Claude also loads them natively as a local plugin through the SDK. Conn adds
   them as a source in Customize › Skills, marked with the teammate's avatar, so the person can see,
   open, edit and delete them there and in the Profile's Library.
4. **Memories are not shared**: each teammate has its own, as recommended.

## 13. As built

Notes from the implementer (2026-12-06, branch `feat/teammates-p5-memory`). The sections above
are amended to match; this lists where the build differs from the first draft and why.

- **Skills live in Conn's data dir** (decision 3): `teammates/<id>/skills/<name>/SKILL.md`, no card,
  refused only in Plan. The folder is also a local plugin for Claude (`plugins` on the SDK query).
  Whose skill it is comes from the folder, so there is no `metadata: conn-teammate` tag and
  `catalog.js` is unchanged. Deleting a teammate deletes its skills with its notes.
- **A fifth tool, `read_skill`.** The skills sit outside the project, and an ACP agent's file reads
  stay inside it (`#within` in `acp-session.js`), so the skills note tells every agent to read a
  skill with `read_skill` rather than by path. Allowed in every mode.
- **Skills are viewable and editable in Conn** (decision 3): a small dialog with the description and
  the steps, from the Profile and from Customize › Skills, which lists them under a Teammates source
  with a menu (View and edit, Open, Show in folder, Delete) in place of the switch. They are not in
  other chats' `/` menus.
- **Learn from chats is a plain boolean**, on by default for every agent (decision 1); there is no
  `null` "agent's default".
- **The window finds a turn's notes by the ids in the call's result** (`[mem_…]`, `Updated mem_…`,
  `Forgot mem_…`), not by `source.item`: codex and the ACP agents reach the tools through Conn's MCP
  server, which never learns the client's tool call id. `source.item` is still kept when it is known
  (Claude in process names `row-<tool use id>`). The Profile's From link opens the chat at the turn
  and finds the line by `[data-memory-ids~="mem_…"]`.
- **A review's line** is anchored to the last item it read, as thread-read names it. Where a live
  chat's rows carry other ids than the transcript on disk, a review of this chat's session is drawn
  after the last turn instead.
- **`list_memories`, `save_skill` and `read_skill` draw as ordinary rows**; only `remember` and
  `update_memory` are folded into the Memory line.
- **Undo is by action** (`added`, `updated`, `forgotten`): a tombstone keeps what the note was for its
  day (`was`), so a forgotten note can come back; Forget everything keeps no text.
- **The merge breaks ties for the writer** (`>=` on `updatedAt` and the review marks' `at`), so a
  change made in the same millisecond as the note it changes is not lost.
- **The stand-in API** looks for the review marker as any line of the system text, since the CLI may
  put its own lines first.
- **ACP reviews** run in plan mode and are hidden from the rail and Sessions through `hidden` in
  `memories.json`; they run in a temp folder, so they would not be listed under a project anyway.
- **Not done:** the phone does not draw the Memory line; Claude falling back from Haiku to the chat's
  model is logged but the editor's sentence does not change; the ACP preamble's memory text is held
  by the fast check only through `memory.note()`, not through `sendTo` itself (React).
- Fast check: `scripts/memory-check.mjs` (25).
