# Conn messenger UI and teammates: spec (PR 1)

Goal: Conn reads like a messenger of persistent AI teammates (in the spirit of Rakazo, Apache-2.0),
not an IDE chat log. Original look and copy, Conn's own tokens and palette. Do not copy OpenBot code
(PolyForm Noncommercial). This PR is UI plus a small teammate model. No Docker computer, no memory,
no routines: those are later PRs.

## 1. Teammate model (main process)

- New `src/main/teammates.js`, stored as `teammates.json` in the same data dir as `settings.json`
  (`require('./projects').DIR`). Same robustness rules as settings.js: reads never throw, a corrupt
  file falls back to an empty list, writes are atomic (write temp + rename).
- A teammate: `{ id, name, color, provider, model, mode, effort, dir, instructions, createdAt }`.
  - `color`: one of 8 fixed avatar hues; avatar shows initials (1 to 2 letters) on that hue. Check
    contrast in light and dark.
  - `provider`/`model`/`mode`/`effort`: the same values the composer pickers already use.
  - `dir`: the folder its chats run in (a project folder). Required.
  - `instructions`: free text, may be empty.
- IPC + preload: `window.conn.teammates.{list, create, update, remove, onChange}`. Removing a
  teammate never deletes its chats; they fall back to the plain Projects list.
- Chats are tagged with a teammate id. Persist the tag wherever per-chat metadata already lives
  (look at chat-prefs.js / session-store.js / pinned.js and pick the one that fits; say which).
- Instructions: use a native system-prompt channel where the driver has one (check driver.js for
  Claude `--append-system-prompt` or equivalent, codex-driver.js for developer instructions). Where a
  provider has none (ACP agents), prepend the instructions once to the first user message of a new
  chat, and render that preamble collapsed in the transcript as "Instructions", not as user text.
  Report which providers got which path.

## 2. Left rail (Rail.jsx, rail-store.js)

- Top row of icon buttons: Search, Board, Pipelines, New teammate (+). Keep existing shortcuts.
- "Teammates" section first. One row per teammate, messenger style:
  - 32px round avatar (initials on hue). Working = small spinner ring or dot on the avatar;
    waiting for you = amber dot; finished unread = the existing finished dot.
  - Line 1: name, relative time of its latest chat on the right.
  - Line 2: preview of its latest reply (plain text, one line, truncated), or the existing activity
    line while working/waiting, or "Claude · Opus 5.5"-style subtitle when it has no chats.
  - Click opens its most recent chat (or a fresh one in its dir if none).
  - Context menu: New conversation, Edit, Delete (confirm; chats kept).
- Group chats are NOT in this PR (no row).
- "Projects" section below keeps today's folder/chat tree for chats without a teammate, unchanged in
  behaviour (pins, Completed fold, rename, delete, worktrees label).
- Empty teammates state: one quiet line plus a "New teammate" button. No apologetic copy.
- Footer unchanged.

## 3. Teammate editor

- Dialog (shadcn Dialog, existing components) for create and edit: Name, Avatar colour (8 swatches),
  Agent (provider list as the composer offers, only installed ones selectable), Model, Permission
  mode, Folder (pick via the existing folder picker), Instructions (textarea).
- Validation: name required and unique (case-insensitive), folder required. Inline errors.
- Saving a new teammate opens a new chat with it.

## 4. Chat pane (App.jsx and components)

- Header: centred pill with the teammate's avatar and name (for teammate chats); click opens the
  editor. Non-teammate chats keep the current header.
- A teammate chat's conversation list: a small "Conversations" menu in the header to switch between
  that teammate's chats and start a new one.
- Messages, for ALL chats (teammate or not):
  - User messages: right-aligned rounded bubble (keep current behaviour if already so, tune radius
    and padding to messenger feel).
  - Agent replies: left-aligned, with the avatar (teammate's, or the provider logo for plain chats)
    and the name above the first reply block of each turn. Reply text in a soft rounded surface.
  - Tool activity: by default each turn's tool rows collapse into one quiet summary line ("Read 2
    files · 3 browser steps · ran 1 command", reuse lib/runs and tool labels) that expands to the
    existing detailed rows on click. Permission cards, questions, plans, errors and anything waiting
    on the person are NEVER folded away.
  - Day separators ("Today 9:40") between turns more than an hour apart, centred, muted.
- Composer: rounded pill look; placeholder "Message <teammate name>" for teammate chats; keep every
  existing control (attach, mode, model, mic, send) and every shortcut. No behaviour change.

## 5. Right column

- When the active chat belongs to a teammate, the right column's tab strip gets a leading label
  "<name>'s computer" and keeps all existing tabs and the plus. A close button collapses the column
  (same as the existing toggle). Nothing else changes; the native preview bounds must still be
  measured correctly (the strip must not change height when the label appears).

## Non-goals and constraints

- No regressions: Board, Pipelines, phone companion, worktrees, handoff between providers, pins,
  Completed, undo edits, permission cards, subagents, canvas, recording, palette, keyboard page.
- Light and dark themes and every `appearance.scheme` must look right.
- Root font is 13px; sizes in the rail are pixels (see Rail.jsx comments).
- Keep the house comment style (prose comments explaining why), no new dependencies unless
  unavoidable.
- Sentence case, no "please", no "successfully", no exclamation marks in UI copy.
