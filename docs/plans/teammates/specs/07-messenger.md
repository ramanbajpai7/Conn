# Teammate messenger and delegation: spec

Goal: a teammate's chat is a messenger. The person sends a message, the bot answers in plain
messages, and the chat shows nothing else: no tool rows, steps, folds, diffs or "done in 6.5s".
When the bot needs a decision it sends an **action message**: a card with a title, a line of
description and buttons (confirm), a single choice or a multi-select. Behind the scenes the bot
still works. It reads, plans, remembers and sets routines itself, and it hands real engineering
work to a **project session**: a plain project chat that Conn starts in the background, in a
folder the person gave the bot. That session works in the developer view the person already knows.
The bot's chat shows one small linked line for it ("Rename the heading · shop ›"), and the bot
reports back in plain words when the work comes back. A bot shows two live states and no others:
**typing…** while it writes and **working…** while something runs behind the scenes.

Owner's request of 2026-12-06. Decisions 1 to 4 in section 14 are the owner's and bind this spec.

Read first: `docs/plans/teammates/plan.md` (the Direction of 2026-12-06: teammates are bots, the CLIs
are only the model), `specs/03-messaging.md` (the delivery relay, origins, the reply-back
machinery and the ledger this reuses), `specs/04-routines.md` section 3 (runs that start in the
background and end in main), `specs/05b-recall.md` section 6 (stable notes first, deltas on the
next message), and `specs/06-conn-skills.md` section 5.2 (why a tool must not hold a turn for the
person). Built on the redesigned shell (`docs/plans/redesign/plan.md`: R4's chat rules, the
decision-card style, centred meta lines) and on the UI pass (`docs/plans/ui-pass/audit.md`: Home,
the teammate card, `teammate-status.js`). Home is being built on `feat/ui-pass-home` right now
(`src/renderer/ui/lib/home.js`, `src/renderer/ui/shell/teammate-status.js`,
`src/renderer/ui/components/teammate-card.jsx`). This phase starts after that branch merges and
changes those files only where section 12.3 says.

Never copy Grok Bot or OpenBot code, assets or wording. The idea of a bot that answers in plain
messages and hands work to a machine behind it is theirs; the words, the look and the rules here
are Conn's.

## Non-goals

- **Changing project chats.** Decision 4: a plain project chat keeps today's developer view, its
  tool rows, folds, diffs, timings and footers. A project session a bot started is a plain project
  chat too.
- **Bot mode.** A teammate's own session still has its CLI's tools (Read, Bash, Edit). This phase
  steers it with its notes and hides the working; taking tools away is phase 8 (open question 4).
- **Group threads.** One bot, one person, per chat. Phase 3's teammate-to-teammate messages are
  unchanged and draw as they do now.
- **Answering an action card on the phone.** The card's data is shaped so the phone can answer it
  later (section 5.6). In this phase the phone shows the card as a text line.
- **Delegating to anything but a project folder the person listed.** No worktrees made on the fly,
  no remote machines, no other teammates through this tool (that is `message_teammate`).
- **A bot approving anything.** A project session's cards are the person's to answer. A bot is
  never told how to answer one and cannot reach one.
- **Budgets in money.** Limits here are counts (sessions at once, starts per hour). Usage by source
  is phase 8; the ledger keeps what it needs.

## 1. What the person sees

The examples use Ada (Claude, Ask mode) with two projects in her list: `shop` and `api`.

### 1.1 Ada's chat

From top to bottom, a turn reads like a messenger:

- **The person's message**: a bubble on the right in Ada's colour, as today (`TypedRow` in
  `src/renderer/ui/App.jsx`), with Edit and Retry on hover.
- **Ada's messages**: a bubble on the left in a raised neutral, under her avatar and name once per
  run of messages (`TurnHead`), 85% of the column at most, Markdown kept. Each assistant text item
  of the turn is one message (open question 5). A message that is still streaming grows in place,
  with the caret it has today.
- **Small system lines**, centred and quiet (`MetaLine`): "Rename the heading · shop ›" for project
  work (section 1.3), "Messaged Dex" and "Reply from Dex" (phase 3), "Routine · Morning report ·
  Mon 9:00" (phase 4), "Remembered 1 thing · Undo" (phase 5), "Skill saved: Weekly report · v2 ·
  Undo" (phase 6), and day separators. These were lines before; they stay lines.
- **Action cards**, inline where the bot sent them (section 1.2), and the cards Conn raises itself
  for the bot's own permission requests and for a project session that needs the person
  (section 7).
- **A typing bubble** at the foot of the transcript while Ada is busy and no message of hers is
  streaming: her small avatar and three dots, with "working…" beside the dots (section 2). It
  replaces `ThinkingLine` in a teammate's chat.

What is no longer drawn in a teammate's chat (all of it still in the transcript on disk, in the
mirror, and in the Steps sheet below):

| Drawn today | In the messenger |
| --- | --- |
| Tool rows, `ToolStrip` runs, `FoldLine` ("Read 2 files · edited 1 file") | Hidden |
| Edit diffs, `TurnEdits` footer (`shop/index.html +1 -1`), `Sources` footer | Hidden |
| `note` items ("done in 0.3s", "turn ended: …") | Hidden. A failed turn draws as a system line (1.5) |
| `ReasoningRow`, `PlanRow` (the agent's to-do list), `AgentRow` (subagents) | Hidden; they count as working |
| `SeamLine` (Conn shrank the session, phase 5b) | Hidden: Conn's housekeeping, not the conversation |
| `TurnClock` in the header pill, `ThinkingLine` | The presence word in the pill, the typing bubble |
| Next-step chips (`NextSteps`: "Review the changes for bugs") | Hidden (audit item 25 gives a teammate its own later) |
| Composer footer (`0% · <$0.01 · compacts at 70%`) | Moved to the chat's overflow menu as "Session size" |
| Permission card in the developer style | An action card in plain words (section 7.1) |
| `ExitPlanMode` row with the plan | An action card: "Ada has a plan" (section 7.1) |

**Steps (the details affordance).** Decision 1 says project work is linked, not shown, and that is
where the real detail lives. Ada's own small work (reads, a search, a memory call) has no project
to link to. Each of Ada's messages gets one more hover action beside Copy: **Steps**, shown only
when the turn did something besides write. It opens the turn's rows, as the developer view draws
them, in the sheet subagents already use (`SubagentSheet` with `Items` unfolded). It is read-only.
It is what a person reaches for when Ada says something odd, and it never puts rows back into the
stream. Open question 1 asks whether to offer more than this.

### 1.2 An action message

Ada calls `ask_person` (section 4). The card draws where the call sits in the turn, in the
decision-card style (`DECISION_CARD`), in Ada's colour for the selected state and the primary
button (audit item 1: the teammate's colour inside its context):

```
╭─────────────────────────────────────────────────────╮
│ ● Ada asks                                          │
│ Rename the heading to "Your basket"?                │
│ It appears on the cart and checkout pages.          │
│                                                     │
│ ( Approve  1 )  ( Reject  2 )              Dismiss  │
╰─────────────────────────────────────────────────────╯
```

- **confirm**: two buttons, Approve and Reject unless the bot named its own two.
- **choice**: one row per option (label, optional one-line detail), radio style; a click answers.
- **multi**: checkboxes and a **Send** button, disabled until one is ticked.
- **Something else…**: when the bot allows it (`other: true`), a one-line field under the options;
  Enter sends what was typed.
- **Dismiss**: always there, quiet, on the right. It closes the card and tells the bot "The person
  dismissed the card".
- Keys while the card has focus: `1` to `6` pick an option, Enter sends a multi, Escape leaves the
  card. Shown as key hints, larger than today's (audit item 28).

The turn that sent the card does not wait for the answer. The answer arrives as the person's own
small bubble on the right, in Ada's colour, quoting the card above the words: "↩ Rename the
heading…" over "Approve". It has no Edit or Retry, since the card was the place to choose. It starts
Ada's next turn the way a typed message would, or waits in her queue if she is busy.

An answered card shrinks in place: title, the choice ticked, the other options and the buttons gone.
A card answered elsewhere (Home, after a reload, in another window) reads the same, since its state
comes from the store (section 5.3). An expired card reads "Expired" (section 5.4).

While a card is open, Ada needs the person: her list row is amber, the chat is under Needs you, Home's
Needs you strip lists the card and can answer it in place, and a notification goes out when the
window is not focused ("Ada asks: Rename the heading…").

### 1.3 Project work

Ada calls `start_project_work` (section 6). In her chat the call draws as one centred line with
the project's folder icon:

```
              ◌  Rename the heading · shop  ›
```

- The ring spins in the working colour while the session's turn runs or waits in the queue. It is
  amber while that session waits on the person, and the relayed card sits below (section 7.2).
  Otherwise there is no ring and no state word. Decision 1 and the owner's "no done states": the
  line is a link, not a status.
- The whole line is a button. It opens the project chat in the main view, scrolled to the turn Ada
  started there, where every tool row, diff and timing is drawn as in any project chat (decision 4).
  A project chat that is not in memory opens the way a rail row does (`connChat.open`). One that was
  deleted shows a toast saying so.
- On hover: the task's first 120 characters and how long ago it started. Right-click, or a `⋯` on
  hover, gives **Open**, **Stop** (stops that session's turn, as Stop in its chat does) and **Copy
  task**.
- A refused call is the same line in the failed tone: "Could not start work in web · not one of
  Ada's projects".

When the work comes back, Ada gets a turn of her own (section 6.5) and says so in a message: "Done:
the heading says Your basket now. Nothing else changed. Want me to open a PR?" Ada writes that
message, not Conn.

### 1.4 The project chat a bot started

It is a project chat in the project's group in the list, with three marks that say whose it is:

- Its list row carries Ada's 14px avatar after the title, with the tooltip "Started by Ada".
- Its header pill adds "· for Ada" while a turn Ada started runs, the way phase 3 adds "for Milo"
  (`data-slot="team-turn"` becomes `data-slot="work-turn"` here). A **Back to Ada ›** link sits at
  the left of the header, beside Conversations, and opens Ada's chat at the work line.
- Its first message, the task, draws as a `RoutineRow`-like line, "From Ada · Rename the heading",
  with the task folded under it (the task is not something the person typed, so no bubble, no Edit,
  no Retry).

Everything else is today's project chat. The person can type in it (section 9.6).

### 1.5 When something goes wrong

- Ada's own turn fails: a system line in the failed tone, "Ada could not reply · <reason in a few
  words>", with **Retry** for the latest turn (`TurnErrorRow`'s rule) and the full reason on hover.
- A project session's turn fails or is stopped: the work line loses its ring, and Ada gets a turn
  with the failure (section 6.5), so she tells the person. Conn does not draw a failure badge on the
  line. The bot is the one who explains.
- A tool call of Ada's that failed is not shown (it is in Steps). If her turn's text says nothing
  about it, nothing does. That is the price of a pure stream, and Steps is the way to check.

## 2. Presence: typing… and working…

One pure function, `presenceOf(chat, work)` in a new `src/renderer/ui/lib/messenger.js`, read by
every surface so they never disagree:

| Word | When |
| --- | --- |
| `typing` | The chat is busy and its newest top-level item in the current turn is an assistant text still streaming, and no tool call is in flight after it. |
| `working` | The chat is busy otherwise (a tool in flight, thinking, a subagent, the gap between steps), **or** any project work of this teammate is `queued`, `working` or `waiting` (section 6.3), **or** a phase 3 message it sent is unanswered. |
| `idle` | Neither. |

`needs you` is not a third live state. It is the attention mark the rail, Home and the Board
already use: amber, from an open card. It shows alongside `working` (a project session waiting on a
card is still working).

There is no `finished` or `done`. For a teammate, `chatActivity`'s `finished` state
(`src/renderer/ui/lib/activity.js`) turns into an unread dot. The row's line is the start of Ada's
newest message, as a messenger's preview is.

Where it shows:

- **Chat header pill** (`ChatPill` in `App.jsx`): under the name, or after it at narrow widths, the
  word "typing…" or "working…" in the second grey with the working colour's dot
  (`data-presence=typing|working`). No clock: `TurnClock` stays for project chats only. "· for Milo"
  (phase 3) and "· routine" (phase 4) stay after the word.
- **List row** (`Rail.jsx`, through `teammateStatus` in `teammate-status.js`): the second line reads
  "typing…" or "working…" in the working colour while live. Waiting on the person keeps today's
  amber "Ada asks: …" or "Wants to …" line. The avatar keeps its ring (green arc while live).
- **Home card** (`teammate-card.jsx`): the same word, and a second quiet line when project work is
  out: "2 tasks · shop, api".
- **In the chat**: the typing bubble (1.1) while `working` and Ada's own turn runs. While only
  project work runs and Ada is idle, there is no bubble: the work line's ring says it.

Notifications follow the messenger: a teammate's turn that ends while the window is not focused
notifies "Ada: <first line of her last message>" in place of "Done in 6.5s" (`notify` in
`useAgent.js`, around the `LONG_TURN_MS` line). It never notifies for a turn whose only output is an
action card, since the card's own notification already went out.

## 3. Rendering, by component

`Items` in `App.jsx` takes `view`: `'messenger'` when `fold && who?.teammate` (a teammate's own
transcript), else `'developer'`. The developer path is unchanged. The messenger path does not go
through `runs()`, `turnFolds`, `TurnEdits` or `Sources`. It draws from one pure plan:

`messengerRows(items, { busy })` in `src/renderer/ui/lib/messenger.js` (no JSX, held by
`scripts/messenger-check.mjs`) returns rows in order:

- `{ kind: 'person', item }`: a top-level `user` item. `UserRow` keeps its split order: a phase 3
  block draws `TeamMessageRow`, a routine block draws `RoutineRow`, an answer block (section 4.4)
  draws `AnswerRow`, else `TypedRow`.
- `{ kind: 'bot', item, steps }`: an `assistant` item with text. `steps` holds the hidden items of
  its turn (for the Steps sheet), on the turn's last message only.
- `{ kind: 'line', item }`: a call that draws as a line: `message_teammate` (`TeamSentRow`),
  `create_routine`/`update_routine` (`RoutineToolRow`), `save_skill` (`SkillToolRow`),
  `start_project_work` (`WorkLine`, new), `stop_project_work` (a line, "Stopped work in shop"), and a
  handoff (`HandoffRow`, a model or agent switch the person made).
- `{ kind: 'card', item }`: `ask_person` (`ActionCard`), an undecided `perm` (section 7.1), a
  `teampause` (phase 3), an open skill proposal (phase 6), a relayed project ask (`workask`,
  section 7.2).
- `{ kind: 'memory', turn }`: the turn's Memory line (`TurnMemory`, unchanged logic).
- `{ kind: 'error', item }`: a `note` with `turnError` or `error`.
- `{ kind: 'day', label }`: `daySeparators`, unchanged.

Everything else is hidden: tool items not named above, `reasoning`, `plan`, `agent`, `seam`,
`note` without an error, decided `perm` items for calls that are themselves hidden. A decided perm
for a line or card call keeps its quiet "Allowed …" line only in the developer view. The memory
calls are already taken out by `memoryTurns`, and `project_work_status` is hidden like any read.

New components:

- `src/renderer/ui/components/action-card.jsx`: `ActionCard({ title, text, kind, options, other,
  state, choice, by, onAnswer, onDismiss, details })`, the one card style for 1.2 and section 7.
  `details` is an optional fold ("Details") holding a `PermPreview`, a plan's Markdown or a
  question's text. The existing `QuestionCard` and `SkillProposalCard` keep their logic and are
  restyled to sit in the same frame.
- `src/renderer/ui/components/work-line.jsx`: `WorkLine` (1.3), reading the work store.
- `src/renderer/ui/components/typing-bubble.jsx`: the three dots (CSS only, still under
  `prefers-reduced-motion`, where the dots are static and the word does the work).
- In `meta-line.jsx`: `MetaLine` gains a `ring` slot for `WorkLine`. `MemoryLine`'s turn copy
  becomes "Remembered N things" in a teammate's chat; the review copy is unchanged.

`Transcript` keeps the TAIL windowing. In messenger view it counts `messengerRows` instead of
`runs(drawnRows(items))`, so `SHOW_TURN` and `SHOW_ROW` (the jumps phase 3's lines use) look up
the row in the same list they draw. A jump to a hidden row (an old "Message from Milo" pointing at
the tool call `row-<id>` in the sender's chat) lands on the bot message of that turn instead:
`messengerRows` maps each hidden item id to the row that stands for it.

## 4. Action messages: `ask_person`

One definition, `src/shared/action-tool.js`, shaped like `team-message.js`: `NAME`, `DESCRIPTION`,
`schema(z)`, `LIMITS`, the text builders, the answer block, `actionsNote(prefix)`.

### 4.1 The tool

- Name `ask_person`. Seen as `mcp__preview__ask_person` (Claude in process),
  `mcp__conn__ask_person` (codex, a terminal Claude), `conn-ask_person` (Copilot) and
  `conn_ask_person` (OpenCode). Teammate chats only.
- Input:
  ```
  {
    title: string,           // 1–100 chars: the question
    text?: string,           // up to 600 chars: one or two lines of context
    kind: "confirm" | "choice" | "multi",
    options?: [{ label: string /* 1–40 */, detail?: string /* up to 120 */ }],
                             // confirm: none (Approve / Reject) or exactly 2; choice, multi: 2–6
    other?: boolean,         // add "Something else…" free text; default false
    work?: string            // a dlg_ id this card is about (shown as "about Rename the heading · shop")
  }
  ```
- Description, as the agent reads it: "Show the person a card with buttons and end your turn. Use it
  for a decision (confirm), a pick from a few options (choice) or several (multi). It returns at
  once; the person's answer comes back to you as a new message, maybe much later. Don't ask the same
  thing in prose as well."
- `alwaysLoad: true` on the in-process server, like `message_teammate`.

### 4.2 Non-blocking, and why

The call returns at once. The answer is a new message. Holding the tool call open would hit the
limits phase 6 already wrote down (section 5.2 there): codex and the MCP clients give a tool call
about a minute, and a routine run at 3 a.m. would freeze until morning. A returned call also lets
the bot send a card and keep talking ("Meanwhile I'll read the logs."), and lets one turn send a
card and also start project work.

Results (plain text; refusals are `isError: true` and start with "Not shown:"):

| Case | Text |
| --- | --- |
| Shown | `Shown to the person as a card [act_3f9a1c]. Their answer comes back as a new message, maybe much later; end your turn unless you have more to say now.` |
| Bad shape | `Not shown: a choice needs 2 to 6 options.` / `Not shown: keep the title under 100 characters.` and so on, one per limit |
| Too many open | `Not shown: you already have 5 cards waiting for the person. Wait for their answers.` |
| Not a teammate | `Not shown: only a teammate's chat can ask the person with a card.` |
| Terminal | `Not shown: a terminal has no chat for the card to show in.` |
| Duplicate | `Not shown: the same card is already waiting for the person (act_3f9a1c).` (same title and options, still open) |

### 4.3 Modes

`decide()` in `src/main/modes.js` allows `ask_person` in every mode, Plan included: it changes
nothing and only asks. ACP's `OWN_NAME` takes it, so a server-qualified call is Conn's.

### 4.4 The answer as a message

On an answer, Conn queues a message into the card's chat (the chat key the card was sent from,
else by session, else the teammate's newest chat, as phase 3's `teamTarget` finds one). The text the
agent reads:

```
<conn-answer id="act_3f9a1c" title="Rename the heading to &quot;Your basket&quot;?">
The person answered your card.
---
Approve
</conn-answer>
```

The body is `Approve` (the option's label), `Chose: Tea, Coffee` (multi), `Wrote: <text>` (other),
or `Dismissed without choosing.` Escaped like the phase 3 block (`escapeClose`), and no line of the
lead starts with a stand-in step word. The window splits it off (`splitAnswer` beside
`splitTeamMessage`) and draws `AnswerRow` (1.2). The queue item carries `action: { id }`, and
`agent:send` passes it, so main starts the turn as the person's: a new chain at depth 0 (phase 3's
origin rules), since it is the person's choice.

### 4.5 Claude's AskUserQuestion

In a teammate's chat Claude's own `AskUserQuestion` stays allowed. It blocks its turn, which the
in-process SDK tolerates with no timeout (phase 4 accepted that for routine runs). It draws in the
`ActionCard` frame: one question at a time, single or multi from `multiSelect`, the same keys. Its
answer goes back through `onDecide(id, 'allow', withAnswers(...))` as today, so no answer message is
made. The messenger note (section 8) tells the bot to prefer `ask_person`, which does not hold the
turn.

## 5. Action cards: storage and life

### 5.1 Who draws the card

The `ask_person` tool item in the transcript is the card's anchor: its input is the card, and its
result carries the id. `ActionCardRow` in `App.jsx` reads the store for state. Without a store entry
(a hand-copied transcript, a wiped data dir) it scans the chat's items for a `<conn-answer>` with
that id. Found means answered with that body; not found means open, and it can still be answered.

### 5.2 Main

New `src/main/actions.js`: `createActions({ file, relay, teammates, emit, now })` with `open({
chat, session, teammate, args, toolUseId, origin })` (the tool), `answer(id, { choice, other,
dismissed, by })`, `list({ teammate, state })`, `expire()`, `forgetChat(chat)`, and `changed`
events. Answering goes through main whatever surface it came from (the chat, Home, later the phone),
so there is one path. Main records the answer, then relays `action:deliver` to the window, which
queues the answer message as section 4.4 says, the same way `team:deliver` and `routine:deliver`
work (`createRelay` in `src/main/window-relay.js`, 8 s, "the window did not take it").

### 5.3 `actions.json`

In the Conn data dir, kept like `team-messages.json` (reads never throw, temp file and rename, a
save reads the file first and keeps other windows' entries):

```
{ id: "act_<6 hex>", at, teammate, chat, session, toolUseId, title, text, kind,
  options: [{ label, detail }], other, work, origin: "person" | "routine" | "teammate",
  state: "open" | "answered" | "dismissed" | "expired",
  answer: { labels: [], other: "" } | null, answeredAt, by: "chat" | "home" | "phone", pid }
```

The newest 500 entries, and nothing older than 30 days unless still open.

### 5.4 Expiry

A card has no timer of its own. An open card older than 7 days is marked `expired` when the store
is read. The bot is not woken for it. Its next message carries one line on the delta channel
(05b section 6.2, the way phase 6's skill notices ride it): "- card act_3f9a1c "Rename the
heading…" expired unanswered". A card in a chat the person deletes is marked `expired` too.

### 5.5 Reload, restart, other windows

Open cards are rebuilt from `actions.json` and the transcript. Home lists them from the store, so a
card in a chat this window has not loaded is still answerable there. An answer for a chat that is
gone goes to the teammate's newest chat, with the quote making clear which card it was. A card
answered in another window is seen on the next read (the store's `changed` event in this process,
a re-read on focus for the others, as the skills store does).

### 5.6 Ready for the phone

The phone shows the card as one text line ("Ada asks: Rename the heading…") until a later phase
adds an `act` frame to `mobile-gate.js`. That frame will call `actions.answer(id, …, { by: 'phone'
})`; nothing else changes.

## 6. Delegation: project work

### 6.1 The tools

One definition, `src/shared/work-tool.js`: three tools, their texts, the task block and
`workNote({ projects, prefix })`.

- `start_project_work { project: string, task: string, title?: string, work?: string }`.
  `project` is a name from the bot's list (case-insensitive, trimmed), or the folder's last path
  part. `task` (1–8000 chars) is everything the session needs. `title` (up to 60 chars) is the
  line's words, else the task's first words. `work` continues an earlier piece of work: the same
  project chat, the same session, a follow-up turn.
- `project_work_status { work?: string }`: one piece of work, or all of this bot's open and recent
  (24 h) work: id, title, project, state, when it started, turns, whether it waits on the person,
  and the start of its last text (600 chars).
- `stop_project_work { work: string }`: stops the running turn, as Stop in that chat does. Queued
  work is taken out of the queue.

`alwaysLoad` for `start_project_work`. Descriptions say it starts a separate session in that
project's folder, returns at once, and that the result comes back as a new message.

Results:

| Case | Text |
| --- | --- |
| Started | `Started in shop: "Rename the heading" [dlg_8c21f0a4]. A separate session is doing it; its result comes back to you as a new message. Tell the person briefly, then end your turn.` |
| Queued | `Queued in shop: "Rename the heading" [dlg_…]. You have 2 pieces of work running; it starts when one finishes.` |
| Continued | `Sent to the session working on "Rename the heading" in shop [dlg_…].` (or "It is busy, so this waits in its queue.") |
| Unknown project | `Not started: "web" is not one of your projects. Yours: shop, api. Ask the person with ask_person if it is unclear.` |
| No projects | `Not started: the person has not given you any projects. Do it yourself if it is small, or tell the person what you would need.` |
| Plan | `Not started: plan mode does not start work.` |
| Off | `Not started: project work is off in Conn's settings.` |
| Hourly limit | `Not started: you have started 10 pieces of work this hour. The next frees at 14:32.` |
| Follow-ups used | `Not sent: you have continued this work 5 times without the person. Tell them where it stands.` |
| Not delivered | `Not started: Conn could not open shop (<reason>).` (folder gone, too many folders open, no window) |

### 6.2 What the project session reads

The task is wrapped so the session knows where it came from and what is wanted back, and so the
project chat draws it as a line (1.4):

```
<conn-work-task id="dlg_8c21f0a4" from="Ada" title="Rename the heading">
Ada, a teammate, handed you this task. Work in this folder as you normally would. When you finish, end with a short summary of what changed and anything the person must do; it goes back to Ada.
---
<the task>
</conn-work-task>
```

The session is a plain project chat: no teammate instructions, no team, routine, memory or skill
tools, so it cannot hand the work on (no hops to count). It gets the project's own `CLAUDE.md` or
`AGENTS.md` as any chat in that folder does.

### 6.3 Main: `src/main/delegations.js`

`createDelegations({ teammates, settings, relay, file, now, emit, sessionOf, teamOrigin })` with
`start({ chat, args })`, `status({ chat, args })`, `stop({ chat, args })`, `started({ chat, work })`,
`message(chat, m)` (the turn's text, collected in main), `turnEnded({ chat, failed, stopped, error
})`, `waiting(chat, on)`, `forgetChat`, `list({ teammate })`, and the `changed` and `ask` events.

States: `queued` (in main's queue for this bot's limit), `starting` (handed to the window),
`working` (its turn runs), `waiting` (that turn waits on a card), `idle` (the turn ended and the
report went to the bot), `failed`, `stopped`, `removed` (taken out before it ran). `idle` is the
resting state of finished work. The UI never says "done" (decision: no done states); the work line
just loses its ring.

The ledger, `delegations.json` in the Conn data dir, kept like `team-messages.json` (pid per entry,
entries left `working` by a dead process are marked `failed`, "Conn closed before it finished",
read-merge-write):

```
{ id: "dlg_<8 hex>", at, teammate, from: { chat, session }, chain, origin: "person" | "routine" | "teammate",
  run?, project: { dir, name }, title, task (first 200 chars), provider, model, mode,
  chat, session, state, reason, turns: [{ at, by: "bot" | "person", ended, failed }],
  followUps, lastText (first 2000 chars), files: [], pid }
```

Main owns the end of a delegated turn, the way phase 4 owns a run's end (04 section 3.5): the
`message` handler in `ensureAgent` already sees every session's `result`. For a chat whose running
turn carries `work`, main collects the turn's assistant text as it streams (`message()`; text
blocks of `type: 'assistant'` messages, the last one kept whole up to 8000 characters) and, on
`result`, calls `turnEnded`. No window round trip, so a reload or a hidden window cannot lose the
report. That is phase 3's weak spot (its text comes from the window), not repeated here.

### 6.4 Starting the session

1. `start` checks the bot (`teammateOfChat`), the mode (`decide` already refused Plan), the
   setting, the project (in `teammate.projects`, folder still a directory), and the limits
   (section 10). Over the per-bot limit, the entry is `queued` and starts when one of the bot's
   work turns ends.
2. It relays `work:deliver { id, dir, provider, model, mode, effort, text, work: { id, teammate },
   chat? }` to the window (`createRelay`, 20 s like routines: opening a folder in a hidden window
   is slow). The window (`onWorkDeliver` in `useAgent.js`):
   - opens the folder without focus if it is not open (`project.open({ dir, focus: false })`, as
     `teamTarget` does). At `MAX_OPEN` (8 folders, `src/main/projects.js`) a background open must
     not push out a folder with a chat in it: `openFolder` gains `evict: false`, which refuses with
     "Conn already has 8 folders open" instead;
   - for new work, makes a chat with `blankChat(dir, provider, mode)` plus `delegatedBy: teammate`
     and `effort`, sets prefs on it as `startTeammate` does (`conn().agent.prefs` with `model`,
     `provider`, `mode`, but no `teammate`), never switches to it;
   - for `work` (a continuation), finds the chat by key, else by session (`headOf`), else opens it
     off disk in the background (`openRef.current(row, { background: true })`);
   - queues `{ id, text, images: [], work: { id, teammate } }` and answers `work:taken` with the
     key, session, how many wait ahead and whether it is busy.
3. `deliverTurn` takes `work` and calls `delegations.started`. The chat is tagged in a new
   `src/main/chat-delegations.js` (a `sessionStore` like `chat-teammates.js`: first session →
   `{ teammate, work, dir, at }`), so the rail's badge and "Back to Ada" survive a restart.

Which agent, model and mode (open questions 2 and 3): the project entry's own choice when the
editor set one, else the teammate's provider, model, mode and effort. A bot in Full bypass hands
bypass to its project session only when that is what it runs on. The project entry can lower it.
The person sees the mode in the project chat's composer as for any chat.

### 6.5 The report back

When a turn the work started ends, main delivers into the bot's chat, through the same relay
phase 3 uses for a reply (`team:deliver` with `kind: 'work'`, the target found by
`teamTarget`'s rules from `from.chat`/`from.session`), the block:

```
<conn-work id="dlg_8c21f0a4" project="shop" title="Rename the heading" state="done">
The work you started in shop finished. Its last message:
---
<the session's last text, up to 8000 characters>
Files changed: index.html
</conn-work>
```

`state` is `done`, `failed` (with "It ended with an error: …"), or `stopped` ("The person
stopped it." or "You stopped it."). `Files changed` comes from the session's own Edit/Write calls
in that turn, read in `message()`; it is left out when there were none. The bot's queue item
carries `team: { id, kind: 'work' }`, so the window draws it as a quiet line, "Work back from shop
· Rename the heading ›" (the `MessagedLine` frame with the folder icon), and never as a bubble.
Then the bot's own turn is its message to the person.

- A report runs at the depth and chain of the turn that started the work (phase 3's origin rule for
  replies), so a chain a routine started stays the routine's, and phase 3's per-request cap counts
  report turns.
- A report never starts more work by itself. The bot may continue the work (`work`), which counts
  as a follow-up (section 10).
- A bot busy when the report comes queues it like any message.
- Turns the person starts in the project chat are not reported (9.6).

### 6.6 What stays with the person

A project session's permission cards and questions are the person's (section 7.2). The bot is not
told that its work is waiting, so it cannot nag, guess or try to answer. Its `project_work_status`
says "waiting for the person", which is enough to answer "how is it going?".

## 7. Cards in a teammate's chat

### 7.1 The bot's own permission requests

A bot that asks to run something itself (Ask mode, its own Bash or Edit) gets an `ActionCard`, not
the developer card:

- Title from `wants()` in `activity.js`, in plain words: "Ada wants to run a command", "Ada wants to
  edit index.html", "Ada wants to fetch example.com".
- **Details** fold: the command, the diff or the URL (`PermPreview`), shut by default.
- Buttons: Allow (`y`), Always (`a`), Deny (`n`), as today, with `data-perm-card` and
  `data-perm-allow` kept so `drive.mjs` and the scripts still find them.
- Decided: the card goes. The call is hidden, so the "Allowed Bash …" line is hidden too; a Deny
  leaves "You said no to running a command" as a quiet line, since it changes what the bot can say.

`ExitPlanMode` draws as "Ada has a plan" with the plan in Details, open by default, and **Go
ahead** / **Keep planning** (allow / deny). A Claude `AskUserQuestion` draws as in 4.5.

### 7.2 A project session needs the person

When a session a bot started raises a card (main's `permission` event in `ensureAgent`),
`delegations.waiting(chat, true)` sets the work `waiting` and emits `work:ask { work, chat, id,
tool, input, title }`. Two places show it:

- **The project chat**: the developer card, exactly as today, with Allow / Always / Deny.
- **The bot's chat**: a relayed `ActionCard` pushed as a live item (`kind: 'workask'`, like
  `teampause`): "shop needs you · Rename the heading", then the ask in plain words ("Wants to edit
  index.html"), Details with the preview, and **Allow** / **Deny** / **Open in shop ›**. A question
  draws its options (4.5's frame). Always is left to the project chat, since it grants for that
  session and is worth seeing there.

Both are views of one card. A click in the bot's chat calls a new `agent.decideIn(chatKey, id,
verdict, input?)` in `useAgent.js` with the **project chat's** key. Main's `deliverDecision`
already checks that the card belongs to the named chat (phase 3 section 4), so this is the person
answering that chat's card from another place and nothing new is opened to agents. When the card is
answered anywhere, `work:askGone` removes the relayed one. On reload the relayed card is rebuilt
from the delegation store's `waiting` entries and the project chat's pending asks (`pendingAsks`),
or from main's list of open permission requests for that chat when the project chat is not loaded.

Home's Needs you strip (`needsNow` in `teammate-status.js`) lists a delegated chat's asks under the
bot that started it ("Ada · shop needs you"), so they are not lost in a project group the person
never looks at.

## 8. What the bot is told

Two short notes, the same words on every channel (Claude's system-prompt append, codex's developer
instructions, the ACP preamble, the MCP server's instructions). They sit in the stable part of
05b's order (section 6.1 there), after the skills note and before the teammate's instructions,
so the prompt cache holds. They change only when the feature is switched or the project list is
edited, which is read at the next session start like the rest.

`messengerNote(prefix)` (`action-tool.js`), about 90 words:

> You talk with the person in a messenger. Write short, plain messages: what you found, what you
> did, what you need from them. Don't narrate your steps or paste tool output, file contents or
> long code unless they ask; they can't see your tool calls. When you need a decision, use
> ask_person (confirm, choice or multi) rather than asking in prose; it returns at once and their
> answer comes back as a new message, so end your turn after asking.

`workNote({ projects, prefix })` (`work-tool.js`), about 110 words plus the list:

> Your projects: shop (~/code/shop), api (~/code/api). For engineering work in one of them
> (changing code, running builds or tests, a fix that spans files), use start_project_work with
> the project and a complete task; a separate session does it there and its result comes back to
> you as a new message. Do small things yourself: answer, read a file or two, plan, remember, set
> up routines. If you can't tell which project a request is for, ask with ask_person (choice).
> When work comes back, tell the person in a sentence or two what changed and what they need to
> do. You never approve anything; the person answers the session's own requests.

A bot with no projects gets the first note only, plus "You have no projects to hand work to; do
small things yourself and tell the person when something needs a project." Its `start_project_work`
is not offered (the tool list stays smaller).

## 9. Edge cases

1. **The bot's own small reads.** They still run, behind the same mode rules, and draw nothing.
   Presence says `working`. Steps shows them.
2. **Long-running work.** No timeout. The ring stays, the bot is idle, the person can ask "how's it
   going?" and the bot calls `project_work_status`. A notification is not sent for work in
   progress, only for a card or the bot's message.
3. **Several tasks.** Each is its own line, chat and ledger entry. Up to 2 run at once per bot (10.1)
   and others queue in main. The status tool lists them.
4. **Failures.** A project folder gone or unopenable: the tool's refusal (the bot tells the person).
   A session that cannot start (CLI missing): the window's `work:taken` error, entry `failed`, the
   tool's "Not started: Conn could not open shop (…)". A turn that errors: report with
   `state="failed"`.
5. **Reload or restart.** Main keeps running sessions through a window reload; the end is main's
   (6.3), and the report waits in the relay until the window is back (relay `failAll` on reload,
   then retried once the window has loaded, as `routineRelay` is). Conn quitting marks running work
   `failed` on the next read, and the bot's next message carries "- work dlg_… in shop stopped when
   Conn closed" on the delta channel.
6. **The person types in the project chat.** Allowed. It is their chat as much as the bot's. Turns
   the person starts are recorded in `turns` with `by: "person"` and are not reported back. A turn
   the bot starts later (a continuation) is. If the person's turn is running when a continuation
   comes, the continuation waits in that chat's queue.
7. **The person deletes the project chat.** The entry goes `removed`, the line opens a toast ("That
   chat was deleted"), a continuation is refused ("that work's chat is gone; start new work").
8. **The teammate is deleted.** Its work entries stay in the ledger (for usage) with the
   teammate's name; its project chats lose the badge and stay as plain project chats. Open cards go
   `expired`.
9. **A project removed from the bot's list** while work runs there: the running turn goes on and
   reports. New work and continuations there are refused.
10. **Routines.** A run whose turn starts work keeps the run open until the work's report has been
    handled. `routines.owed(chat)` checks `delegations.owed(chat)` as it checks
    `teamMessages.owed`. A card at 3 a.m. waits with no timeout, as phase 4 decided.
11. **Phase 3 and delegation together.** Milo messages Ada, Ada starts work, the work reports to
    Ada, then Ada's final reply goes to Milo. Phase 3's held-reply rule extends: `open(request)` in
    `team-messages.js` also counts work started from that request and not yet reported
    (`delegations.owedFor(request)`), so Milo hears once, with the finished work.
12. **Another window.** A delegation belongs to the window process that started it (pid), as phase
    3's messages do. A project chat live in another window is not resumed here; a continuation
    starts a new chat and says so in its result.
13. **Codex and ACP bots.** The same tools over the bridge. The project session's own provider
    is independent of the bot's (6.4).

## 10. Guard rails

| Rule | Number | What happens |
| --- | --- | --- |
| Running work per bot | 2 (setting, 1–4) | Further starts are `queued` in main, oldest first |
| Running work across Conn | 4 | Same queue; one that waited 30 minutes is refused back to the bot as a report with `state="failed"`, "waited too long to start" |
| Starts per bot per hour | 10 (setting, 0–50) | Refused, with when the next frees |
| Follow-ups without the person | 5 continuations per work since the person last wrote in the bot's chat | Refused; reset by any message from the person to the bot |
| Task size | 8000 characters | Refused, "put long material in a file in the project and name it" |
| Open action cards per bot | 5 | Refused |
| Projects per bot | 12 | The editor stops adding |
| Folders open | 8 (`MAX_OPEN`) | A background open never evicts; refused instead |

- Phase 3's hourly team budget does not count project work. Report turns of the bot do count in
  the chain's per-request cap, so a lead that loops over work is still paused.
- Approvals stay with the person (6.6, 7.2). `decideIn` is the window's, from a click or the card's
  keys; no tool, route or message reaches it.
- `start_project_work` is only offered in a teammate's chat with at least one project; the bridge
  route refuses a chat that is not a teammate's (`teammateOfChat`), and the terminal.
- A Stop on the bot's chat stops the bot's turn, not its project work; the work line's Stop and
  `stop_project_work` do that. **Stop teammate messages** (phase 3) also takes queued work out of
  main's queue and turns `work.on` off, since a runaway team is the case it is for.

## 11. Data and settings

- `teammates.json`: `projects: [{ dir, name, provider?, model?, mode?, effort? }]` on a teammate.
  `normalize()` in `src/shared/teammate.js` keeps up to 12, absolute dirs only, names unique
  within the list (default the folder's last part), provider from `AGENTS`, mode from `MODES`;
  missing means `[]`. `problems()` adds `projects` ("Two projects are called shop").
- `settings.json` (`DEFAULTS` in `src/main/settings.js`): `work: { on: true, perBot: 2, perHour: 10
  }` and `messenger: { on: true }` (the view and the notes, one switch, for anyone who wants the old
  view back on a teammate while this settles). Settings › Teammates gains **Project work** (switch,
  "Teammates can start work in the projects you give them"; then "Running at once" and "Starts per
  hour", `data-slot=work-per-bot` and `work-per-hour`) and **Messenger view** (`messenger-on`).
  `wants()` in `activity.js` is exported for 7.1.
- `actions.json`, `delegations.json`, `chat-delegations.json` in the Conn data dir (sections 5.3,
  6.3, 6.4).
- Transcripts: the wrapped task, answer and report blocks are stored as user messages, like phase
  3's. `shared/replay.js` keeps them (the window splits them for drawing); the mirror
  (`recall/mirror.js`) keeps the inner text, labelled, like phase 3's blocks.

### 11.1 The project list in the editor

`teammate-editor.jsx` gains a **Projects** section under Folder (id `teammate-projects`):

- One row per project: folder icon, name (editable inline), the path shortened (`shortDir`), and a
  "Runs on" select: "Same as Ada" (default), or an agent and model from the composer's list; a `⋯`
  with Mode and Remove.
- **Add project**: a menu of the recent folders (`projects.recents()`) and open folders not yet in
  the list, then "Choose a folder…" (`teammates.pickFolder`).
- One grey line under the heading: "Ada starts work in these when you ask for changes."
- Ada's own **Folder** (`dir`) keeps its meaning: where her own chats run and her small reads
  happen. It is not a project by default. When the list is empty, the Add menu lists it first as
  "shop (Ada's folder)", one click to add (open question 6).

The Profile's Activity gains **Work** (`TeammatePanel.jsx`): open and recent work rows (title,
project, the ring while live, how long ago, Open ›), then "Projects: shop, api · Edit".

## 12. Implementation by area

### 12.1 Shared

- New `src/shared/action-tool.js`: `NAME`, `DESCRIPTION`, `schema(z)`, `LIMITS`, `problems(args)`,
  `actionTool(name)` (the four spellings), `shownText`, `REFUSE`, `notShown`, `wrapAnswer`,
  `splitAnswer`, `answerBody`, `messengerNote(prefix)`, `ID` (`act_<6 hex>`).
- New `src/shared/work-tool.js`: `NAMES` (three), `DESCRIPTIONS`, `schema(name, z)`, `LIMITS`,
  `workTool(name)`, `startedText`, `queuedText`, `REFUSE`, `wrapTask`/`splitTask`,
  `wrapReport`/`splitReport`, `statusText(entries)`, `workNote({ projects, prefix })`,
  `matchProject(list, name)`.
- `src/shared/teammate.js`: `projects` in `normalize` and `problems`.
- `src/shared/tool-summary.js`: labels "Ask the person", "Start project work", "Project work
  status", "Stop project work".
- `src/shared/replay.js`: the three blocks recognised as Conn's own in `userRows`.

### 12.2 Main

- New `src/main/actions.js` (5.2), `src/main/delegations.js` (6.3), `src/main/chat-delegations.js`
  (6.4).
- `src/main/index.js`:
  - Make `actions` and `delegations` after `teamMessages`, with `actionRelay` (`action:deliver`)
    and `workRelay` (`work:deliver`, 20 s) from `createRelay`, and the report going through
    `teamRelay` with `kind: 'work'`.
  - `ensureAgent`: `messengerNote` and `workNote` in the stable notes after `skillsNote`;
    `actions: true` and `work: projects.length > 0` for a teammate's chat with the messenger on;
    `bridgeEnv` gains `CONN_ACTIONS=1`, `CONN_ACTIONS_NOTE`, `CONN_WORK=1`, `CONN_WORK_NOTE`. The
    `invoke` closure routes `ask_person` to `actions.open` and the work tools to `delegations`.
    The `message` handler calls `delegations.message(chat, m)` and, on `result`,
    `delegations.turnEnded(...)` next to `routines.turnEnded`. The `permission` handler calls
    `delegations.waiting(chat, true)`; `deliverDecision` calls `waiting(chat, false)` and emits
    `work:askGone`.
  - `runBridgeTool`: the four routes, a named chat required and a teammate's (`teammateOfChat`).
  - `deliverTurn` takes `work` and `action`: `delegations.started`, and a person-origin chain for
    an answer.
  - `routines.owed` also checks `delegations.owed`. `teamMessages`'s `open()` gains
    `owedFor(request)` (9.11). `stopAll` also calls `delegations.stopQueued()`.
  - `openFolder` takes `evict: false` (6.4).
  - IPC: `actions:list`, `actions:answer`, `work:taken`, `work:list`, `work:stop`, `work:status`,
    `action:taken`, and events `actions:changed`, `work:changed`, `work:ask`, `work:askGone`,
    `action:deliver`, `work:deliver`. The open permission requests of a chat for 7.2's reload case:
    `agent:pendingPerms`.
- `src/main/agent.js`: `ask_person` and the work tools in `browserHandlers` when `this.actions` /
  `this.work`, `alwaysLoad` for `ask_person` and `start_project_work`.
- `src/main/modes.js`: `ask_person` and `project_work_status` allowed in every mode;
  `start_project_work` and `stop_project_work` refused in Plan, allowed elsewhere. `decideCodex`
  shares it.
- `src/main/providers/acp-session.js`: `OWN_NAME` gains `ask_person|start_project_work|
  project_work_status|stop_project_work`; `toolOf` maps them.
- `src/main/bridge.js`: `ACTION_ROUTE`, `WORK_ROUTES`, in the `/tool/` allow list.
- `mcp/server.js`: register `ask_person` under `CONN_ACTIONS === '1'` and the work tools under
  `CONN_WORK === '1'`, both only with a `CONN_CHAT`; add the two notes to its instructions.
- `cli/conn.js`: `conn work [teammate]` lists work read-only (title, project, state, chat).
- `src/main/settings.js`: `work`, `messenger`. `src/main/chat-export.js`: Export to Markdown writes
  "Ada asked: …" / "You chose: …" / "Ada started work in shop: …" / "Work back from shop".
- `src/main/teammates.js`: `#shape` picks `projects`. `teammates:remove` marks the teammate's
  open cards expired.

### 12.3 The window

- `src/preload/index.js`: `window.conn.actions` and `window.conn.work`.
- New `src/renderer/ui/lib/messenger.js`: `messengerRows`, `presenceOf`, `hiddenTarget` (3), pure.
- New `src/renderer/ui/shell/actions-store.js` and `src/renderer/ui/shell/work-store.js`
  (subscribe, version, by teammate and by chat), in the shape of `team-store.js`.
- New components: `action-card.jsx`, `work-line.jsx`, `typing-bubble.jsx` (3).
- `App.jsx`: `Items` with `view`; the messenger branch; `ActionCardRow`, `AnswerRow`,
  `WorkReportRow`, `WorkAskCard`; `UserRow` splits the answer, task and report blocks; `ChatPill`'s
  presence word and "for Ada"; the Back to Ada link in the header; Steps on a bot message
  (`openSheet` with the turn's hidden items); `ThinkingLine` → typing bubble in a teammate's chat;
  `NextSteps` and the composer footer hidden there.
- `useAgent.js`: `onWorkDeliver` and `onActionDeliver` (6.4, 4.4), `sendTo` passes `work` and
  `action`, `decideIn`, the `workask` items (`work:ask`/`askGone`), the notification text (2),
  `delegatedBy` on the chat record, and `forWho` for a delegated turn.
- `turn-fold.js` and `runs.js`: `start_project_work`, `stop_project_work` and `ask_person` never
  fold in the developer view either (a teammate's chat shown in Steps, or the messenger switched off).
- `activity.js`: `pendingAsks` takes `workask` items; `chatActivity` reads `presenceOf` for a
  teammate's chat.
- `teammate-status.js` (after Home merges): `teammateStatus` uses `presenceOf` for its live line and
  adds `work` (open work count and projects); `needsNow` adds open action cards
  (`kind: 'action'`) and delegated chats' asks under their bot.
- `teammate-card.jsx`, Home's Needs you strip: answer an action card in place (`ActionCard` in a
  compact size) and a delegated ask (Allow / Deny through `decideIn`).
- `Rail.jsx`: the avatar badge on a delegated project chat's row; teammate rows read presence.
- `TeammatePanel.jsx`: the Work section. `teammate-editor.jsx`: the Projects section.
- `settings-panel.jsx`: Project work and Messenger view. `Palette.jsx` and `keybindings.js`: "Open
  Ada's work" (the Profile's Work section) and "Show steps of the last reply".

### 12.4 The stand-in API

No change is needed. A task, an answer and a report arrive as the session's prompt; their lead lines
start with no step word, so the steps inside run (phase 3's rule). `\n` in a JSON string splits
steps on the receiving side. `request.log`'s `user:` line shows which block a turn started with.

### 12.5 Fast checks

`scripts/messenger-check.mjs` holds the pure parts: `messengerRows` on the shapes in section 3
(hidden kinds, lines, cards, the Steps attachment, the jump map), `presenceOf` (typing vs working
vs idle with work out), `action-tool.js`'s `problems` on every limit, wrap and split of the three
blocks with escaping, `matchProject`, the notes' lengths, `normalize` of `projects`, and
`delegations.js` and `actions.js` against a stand-in relay: start, queue past the per-bot limit,
continue, report text, follow-up limit and its reset, stop, a stale pid, `owed`/`owedFor`,
expiry, answer from two surfaces. It is a build check, not the proof.

## 13. Test plan

Build first (`npx vite build`), then drive the app with `.claude/skills/verify/drive.mjs` as
`.claude/skills/verify/SKILL.md` describes, on a throwaway HOME with the stand-in Claude. No repro
scripts. Below, `d` is `node .claude/skills/verify/drive.mjs` and `S` the session path `boot`
printed. Focus the composer with `d js --session S "document.querySelector('#composer
[contenteditable=\"true\"]').focus()"` before each `type`. Take a `shot` at each check and look at
it. The final set is light and dark, at 1280 and 1920 wide.

1. **Boot, a second project, Ada.** `d boot --claude --xvfb`; `d click --session S Later` if the
   toast is up. In a terminal pane (`d key --session S Ctrl+Shift+T`) run `mkdir -p S/api && cd
   S/api && git init -q && printf 'api\n' > README.md && git add . && git commit -qm init`. Make Ada
   as phase 3's step 1 does (role Builder, the shop folder, Ask, Claude). Open her editor from the
   pill. In Projects, Add project › "shop (Ada's folder)". Stub the picker: `d js --session S --main
   "electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['S/api'] })"`, then
   Add project › Choose a folder…. Save. Check: `S/home/.conn/teammates.json` has Ada with
   `projects` [shop, api]; the editor lists both with "Same as Ada".
2. **What Ada is told.** Send `say: hi` in Ada's chat. Check: the last block of `S/system.log` holds
   the messenger note and "Your projects: shop (…), api (…)" before Ada's instructions;
   `S/request.log`'s last `tools:` line lists `mcp__preview__ask_person` and
   `mcp__preview__start_project_work`.
3. **A pure messenger.** Send `read index.html ;; bash: ls ;; wait 6 ;; say: The cart has two
   totals.`. While it waits, shoot. Check: the pill shows `[data-presence=working]` "working…" with
   no clock, the typing bubble is at the foot, no `[data-fold-line]`, no `[id^=row-]` tool rows,
   no `ThinkingLine`. After it ends: one left bubble `[data-bot-message]` reading "The cart has two
   totals.", no "done in", no file footer, no next-step chips, no composer footer; the row's line
   is the message's start with no "Finished". Hover the bubble and click **Steps**: the sheet shows
   the Read and Bash rows. Close it.
4. **The bot's own card.** Send `bash: printf hi > ada.txt ;; say: Wrote it.`. Check: an
   `ActionCard` (`[data-perm-card]`) titled "Ada wants to run a command", the command only under
   Details; press `y` with the card focused. Check: `S/shop/ada.txt` exists, the card is gone, no
   "Allowed Bash" line, the reply bubble follows.
5. **Confirm card, non-blocking.** Send `tool mcp__preview__ask_person {"title":"Rename the heading
   to Your basket?","text":"It shows on the cart page.","kind":"confirm"} ;; say: Asked you
   above.`. Check: `[data-action-card]` with Approve and Reject, and "Asked you above." after it
   (the turn did not wait); Ada's row is amber and under `css=[data-filter=needs]`;
   `S/home/.conn/actions.json` has the card `open`. Click **Approve**. Check: the person's small
   bubble quoting "Rename the heading…" over "Approve", with no Edit or Retry on hover; a new turn
   ran (`request.log`'s last `user:` starts `<conn-answer id="act_`); the card shrank to the ticked
   choice; `actions.json` says `answered`, `by: "chat"`.
6. **Choice, multi, other, dismiss.** Send a `choice` card with options Tea, Coffee, Juice; press
   `2`. Then a `multi` with the same and `"other":true`: tick Tea and Juice, type "Water" in
   Something else…, Send. Check the answers read "Coffee" and "Chose: Tea, Juice" with "Wrote:
   Water". Then any card and click **Dismiss**: "Dismissed without choosing."
7. **Survives a reload, answered from Home.** Send a confirm card. `d js --session S
   "location.reload()"`. Check: the card is still open in Ada's chat. Open Home (the rail's first
   space): the Needs you strip lists "Ada asks: …"; click Approve there. Check: Ada's chat gets the
   answer bubble and a turn; `actions.json` says `by: "home"`.
8. **Start project work, relayed card.** In Ada's chat send `tool
   mcp__preview__start_project_work {"project":"shop","title":"Rename the heading","task":"edit
   index.html: <h1>Your cart</h1> => <h1>Your basket</h1>\nsay: Renamed the heading."} ;; say: On
   it.`. Check: the line `[data-work-line]` "Rename the heading · shop" with a working ring; the
   screen stayed on Ada; the shop group in the list has a new chat with Ada's badge; Ada's row reads
   "working…" after her own turn ended. The project chat (Ask) asks for the Edit: Ada's chat shows
   `[data-work-ask]` "shop needs you · Rename the heading" with Allow, Deny and Open in shop; the
   ring is amber. Click **Allow** in Ada's chat. Check: `S/shop/index.html` says Your basket; the
   relayed card is gone; Ada gets the report (`request.log`'s `user:` starts `<conn-work id="dlg_`
   and holds "Files changed: index.html"); a "Work back from shop" line, then Ada's turn; the ring is
   gone; `delegations.json` says `idle`.
9. **The project chat is a developer chat.** Click the work line. Check: the project chat opens at
   the task's turn, with "From Ada · Rename the heading", the Edit row and its diff, the "done in"
   note and the file footer, and "· for Ada" was in its pill during the turn (shot from step 8).
   Click **Back to Ada ›**: back at the line.
10. **Continue, and the person in the project chat.** In Ada's chat send `tool
    mcp__preview__start_project_work {"project":"shop","work":"<the dlg id>","task":"say: Also
    checked checkout."}`. Check: the same project chat key got the turn (`js` on
    `connChat` state, or the chat's transcript), Ada got a second report. Now type `say: hello from
    me` in that project chat yourself. Check: no new `<conn-work` in `request.log` after it.
11. **Queue, stop, limits.** Settings › Teammates, set "Running at once" to 1. From Ada start two
    pieces of work in `api` with `wait 30 ;; say: slow`. Check: the second's result says "Queued";
    `project_work_status` (`tool mcp__preview__project_work_status {}`) lists one `working`, one
    `queued`. Send `tool mcp__preview__stop_project_work {"work":"<first id>"}`. Check: the first
    reports `state="stopped"`, the second starts. Set it back to 2.
12. **Refusals.** `{"project":"web",…}`: the failed line naming "shop, api". Switch Ada to Plan,
    start any work: "plan mode does not start work". Back to Ask.
13. **Reload mid-work.** Start work with `wait 20 ;; say: after reload`, then `d js --session S
    "location.reload()"`. Check: after the wait Ada still gets the report.
14. **Project chats unchanged.** In the shop project, New chat, send `read index.html ;; say: ok`.
    Check: the fold line, the Read row on opening it, "done in", the clock in the pill: today's
    developer view.
15. **The terminal.** `Ctrl+Shift+T`, `conn work Ada`: the work listed with project and state.
16. **Messenger off.** Settings › Teammates › Messenger view off. Ada's chat draws today's
    developer view; a new session's `system.log` has neither note. Turn it back on.

Not driven: codex and the ACP agents (same bridge routes as the terminal and the fast check), the
typing state on screen (the stand-in answers a `say:` at once, so text never streams long enough to
catch; `presenceOf` holds it in the fast check), a real model choosing a project or a card on its
own, the phone, and two windows. Each is named in the PR. Run `d stop --session S` at the end and
after any failed attempt.

## 14. Decisions

The owner settled these on 2026-12-06.

1. **Behind-the-scenes work is linked, not shown.** When the bot hands work to a project, a small
   line in its chat links to that project session, where all the detail lives.
2. **A bot sends work only to projects the person gave it**, a per-teammate list in its editor. It
   picks the project from the request and asks with a choice card when unsure.
3. **The bot does small things itself** (answering, reading, planning, memory, routines). Only real
   engineering work starts a project session.
4. **Plain project chats keep today's developer view** (tools, diffs, timings).

Settled in this spec, following from those and from earlier phases:

5. `ask_person` returns at once; the answer is a new message (phase 6's lesson on held calls).
6. Main owns the end of a delegated turn and its text (phase 4's lesson; phase 3's window-side text
   is the weak spot).
7. Approvals of a project session stay with the person, answerable from the bot's chat as a relayed
   card that acts on the project chat's own card.

## 15. Settled after the draft

On 2026-12-06 the owner chose:

1. **Steps on hover.** Each bot message has a Steps hover action opening that turn's rows in the
   read-only sheet; no chat-wide developer toggle beyond Settings' Messenger view switch.
2. **Project sessions run on the bot's provider, model and effort**, overridable per project in the
   editor ("Runs on").
3. **Mode:** the teammate's mode by default, overridable per project; a Plan teammate cannot start
   work. (Default kept.)
4. **The bot keeps Edit, Write and Bash in its own folder for now**; the notes steer real engineering
   to project sessions. Removing them is phase 8, bot mode.
5. **Only the turn's final message is shown.** The bot's in-between text in a turn ("Let me check
   the cart") is hidden from the messenger and reachable through Steps; the last assistant text of
   a turn is the message. This replaces the draft default in sections 1 and 3, which the build
   updates to match. While a turn runs, the typing bubble stands in for it.
6. **A teammate's own Folder** keeps its meaning (where its chats run); the editor offers it first as
   a one-click project. No migration. (Default kept.)
7. **Every finished piece of delegated work wakes the bot** for one report turn. (Default kept.)

The phase number in `plan.md` is **6c** (the file keeps the 07 name).
