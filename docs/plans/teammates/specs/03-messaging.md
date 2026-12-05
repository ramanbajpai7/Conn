# Teammates message each other: spec (phase 3)

Goal: one teammate can hand work to another and hear back, the way people on a team do. A
`message_teammate {to, text}` tool on every path an agent reaches Conn by starts a turn in the other
teammate's chat, labelled with the sender. Both chats show a quiet centred line that jumps to the
other. One teammate can be the lead, which plans and hands out work. Guard rails keep a team from
running away with the person's usage or their approvals.

Built on the redesigned shell (`docs/plans/redesign/plan.md`): one conversation list, the chat header
pill, centred meta lines (`MetaLine`, and the `MessagedLine` R4 left ready for this phase in
`src/renderer/ui/components/meta-line.jsx`), the side panel and the Profile tab.

Never copy Grok Bot or OpenBot code, assets or wording. The idea of delegation shown as quiet lines
is theirs; the words, the look and the rules here are Conn's.

## Non-goals

- Group channels (several teammates in one thread). Later, per the plan.
- Messages from plain project chats. Only a teammate's chat (and a terminal, see 6.4) can send. A
  plain chat can still be asked to do the work itself.
- Messages to anyone but a saved teammate: no subagents, no Board cards, no external sessions.
- Delivery across Conn windows. Each window is its own process with its own chats. A message is
  delivered by the window the sender runs in (6.6 says what happens when the receiver's chat is open
  in another one).
- Schedules, memory, usage by source. Phases 4, 5 and 8. The ledger below is written so phase 8 can
  count teammate-to-teammate turns without a migration.
- Any way for one agent to answer another's permission card or question. Not even behind a setting.

## 1. What the person sees

The examples use Milo (the lead) and Ada (role Reviewer).

### Milo's chat (the sender)

- Milo's tool call does not draw as a tool row. It draws as a centred `MessagedLine`: Ada's avatar,
  "Messaged Ada", and the first 60 characters of what was sent. After it, a state word from the
  ledger: `queued` while it waits in Ada's queue, `working` while Ada's turn runs, `answered` once
  the reply has come back, `removed` if the person took it out of Ada's queue. A call that was
  refused draws the same line in the failed tone: "Could not message Ada · <reason in a few words>",
  with the full reason on hover. These lines never fold into the turn's tool summary.
- When Ada is done, the answer comes back as a new turn in Milo's chat: a "Reply from Ada" line, the
  reply folded to its first three lines under it (click to read it all), then Milo's own turn.
- While a message Milo sent has not been answered and Milo is idle, Milo's list row reads "Waiting on
  Ada" in place of its preview. Not amber: nothing is needed from the person.

### Ada's chat (the receiver)

- The message arrives as a turn: a "Message from Milo" line, then the text as a bubble on the right
  in a raised neutral with Milo's small avatar beside it. Never in Ada's colour: in a teammate's chat
  that colour means the person. The row has no Edit or Retry; those are for the person's own words.
- While it waits in the queue (Ada was busy), the queue strip shows it with a "From Milo" chip
  ("Reply from Ada" for a reply waiting in Milo's queue). The person can remove it there like any
  queued message; it cannot be edited.
- While the turn runs, the header pill's clock reads "0:42 · for Milo", and Ada's list row shows the
  working ring as for any turn. Before it starts, the row's preview reads "Message from Milo" (while
  Ada is idle; a busy Ada's row says what Ada is doing, as for any turn).
- A turn started by a teammate ends without the "is done" toast or notification: the reply line in
  the sender's chat is the signal. Anything that needs the person (a card, a question) is amber and
  notifies exactly as today.

### Click to jump

Every line is a button. "Messaged Ada" opens Ada's chat scrolled to that message's row
(`[data-team-message=<id>]`). "Message from Milo" opens Milo's chat at the tool call's row
(`row-<id>`, the id `App.jsx` already puts on tool rows). "Reply from Ada" opens Ada's chat at the
turn that answered. The targets come from the ledger (section 5), so the lines jump after a restart
too. A chat that is not in memory opens the way a list row opens it (`connChat.open`). A target that
is gone (chat deleted) shows a toast saying so and does nothing else. A row above the rows drawn is
drawn back to, scrolled into view and picked out for a moment; one not read in from disk yet says
so in a toast ("Load earlier messages").

### The lead

- The teammate editor gets a **Lead** switch: "Plans the work and hands it out. The others report
  back to it." At most one teammate is lead. Turning it on for Dex while Milo is lead says "Takes
  over from Milo" under the switch, and saving moves it.
- The lead shows a "Lead" chip beside its role chip in its list row and on its Profile.
- What it changes: the instructions (section 6.5). The lead is told to break work up, hand each part
  to the teammate whose role fits, and put the answers together; everyone else is told who leads.
  The Profile's Suggested rows gain "Hand out work" for the lead, prefilling "Plan this and hand the
  parts to the team: ".
- What it does not change: the lead approves nothing for anyone, has the same budget, and the others
  can still message each other directly (open question 4).

### When a guard rail trips

- Budget, hop limit, queue full, unknown name: the sender's agent gets the reason as the tool's error
  (section 2) and the failed line says it. Nothing else happens; the agent tells the person in its
  reply.
- A repeat, a loop, or a request that has used its turns (section 4) also pauses that request: an amber
  decision card in the sender's chat, "Milo and Ada keep messaging each other on this request", with
  **Let them carry on** and **Stop here**. Its list row is amber until one is picked. Carry on sends
  "Carry on." into the sender's chat as the person's own message and resets the rule that tripped
  for that request; Stop here sends nothing.
- The palette and the app menu get **Stop teammate messages**: it turns the setting off (section 5)
  and takes every queued teammate message out of every queue (their lines say `removed`), and puts
  away any pause card still open. Running turns go on; Stop on a chat still stops that chat. While
  messaging is off, a running turn's answer is not sent back either: its request is marked
  `removed` ("Teammate messages were stopped").

## 2. The tool

One definition, `src/shared/team-message.js`, shaped like `src/shared/thread-tool.js`: `NAME`,
`DESCRIPTION`, `schema(z)`, the limits, and the text builders, read by every path.

- Name: `message_teammate`. Seen as `mcp__preview__message_teammate` by Claude (Conn's in-process
  server is called `preview`), `mcp__conn__message_teammate` by codex, and under each ACP agent's own
  joining of server and tool (`conn-message_teammate` from Copilot, `conn_message_teammate` from
  OpenCode).
- Input: `{ to: string, text: string }`. `to` is a teammate's name, matched case-insensitively and
  trimmed (names are unique, `problems()` in `src/shared/teammate.js` already holds that), or its
  id. `text` is 1 to 8000 characters (`INSTRUCTIONS_MAX`, so one limit for long text).
- Description, as the agent reads it: "Send a message to a teammate by name. It starts a turn in
  their chat, or waits in their queue if they are busy. Their final reply comes back to you as a new
  message, so end your turn after sending rather than wait. Only the person approves actions; a
  teammate cannot approve anything for you."
- Loaded up front (`alwaysLoad: true` on the in-process server), so a Claude session with tool search
  on does not have to find it.

Results. A success is plain text; every refusal is `isError: true` and starts with "Not sent:", so
the transcript can tell the two apart in a replayed chat. Each success ends with the message's id in
brackets, which is how the sender's line finds its ledger entry.

| Case | Text the sender's agent sees |
| --- | --- |
| Started | `Sent to Ada (Reviewer), who has started on it. The reply comes back to you as a new message when Ada finishes; end your turn now rather than wait. [tmsg_4f2a91]` |
| Queued | `Sent to Ada (Reviewer). Ada is busy, so it waits behind 1 other message. The reply comes back to you as a new message; end your turn now. [tmsg_4f2a91]` (with nothing ahead of it in the queue: "so it waits until they are free") |
| From a terminal | `Sent to Ada. A terminal has no chat for the reply to come back to; it shows in Ada's chat in Conn. [tmsg_4f2a91]` |
| Unknown name | `Not sent: nobody on the team is called "Adda". The team: Ada (Reviewer), Dex (Designer).` |
| Itself | `Not sent: that is you. Message another teammate.` |
| Empty or too long | `Not sent: the message is empty.` / `Not sent: keep a message under 8000 characters. Put long material in a file in the folder and name the file.` |
| Plan mode | `Not sent: plan mode does not hand out work.` (the mode's refusal, from `decide()`) |
| Messages off | `Not sent: messages between teammates are off in Conn's settings.` |
| Queue full | `Not sent: Ada already has 3 messages waiting. Wait for the replies, then send again.` |
| Hop limit | `Not sent: this request has already passed through 3 teammates (Milo → Ada → Dex). Do the rest yourself, or say in your reply what is still needed.` |
| Request used up | `Not sent: this request has used its 12 teammate turns. Say in your reply what is still needed; the person decides whether to go on.` |
| Hourly budget | `Not sent: the team has used its 30 messages for this hour. The next one frees at 14:32. Say in your reply what you wanted to ask.` |
| Repeat | `Not sent: you sent Ada the same message 3 minutes ago.` |
| Loop | `Not sent: you and Ada have messaged each other 4 times on this request. The person has been asked whether you should carry on.` |
| Not delivered | `Not sent: Conn could not open a chat with Ada (<reason>).` (folder gone, no window, the window did not take it within 8 s) |

## 3. Delivery

### Which chat gets it

Ada's newest chat: the one Ada's list row opens. In order:
1. The chat in this window's memory tagged with Ada (`chat.teammate` in `useAgent.js`) whose last
   activity is newest. This catches a chat started this session whose tag is not written yet.
2. Else Ada's newest chat on disk, as `teammateLatest()` in `src/main/index.js` already works it out
   from `chat-teammates.json`, opened in the background.
3. Else a new chat with Ada's agent, model, mode, effort and folder, as `startTeammate` makes it, in
   the background.

Background means: no `switchTo`, no `project.focus`. If the folder is not open, it is opened the way
`src/renderer/ui/shell/pipeline-store.js` opens a run's folder (`project.open` → `addProject`; give
it a `focus: false` if it moves focus today). The chat sits in `chats` like a pipeline stage does and
runs while the person stays where they are. (Open question 1 is whether this should be a dedicated
chat instead.)

### New turn or queued

The renderer owns the queue (`chats[].queued`, flushed by `flushChat` whenever a chat is idle), so a
teammate message joins it the way a phone message does (`onPhoneTurn` in `useAgent.js`):
- Ada idle: the item is queued and flushed at once, so it starts a turn straight away.
- Ada busy, or waiting on a card: it waits in the queue behind whatever is there, the person's
  messages included, first in first out. A card keeps a chat busy, so nothing a teammate sends can
  start while Ada waits on the person.
- At most 3 teammate messages wait in one chat. A fourth is refused (section 2).

The queue item is `{ id, text, images: [], team: { id, kind, from } }`. `text` is the wrapped message
below; `team` rides on to the user row when it is sent, and `agent:send` carries `team: { id }` so
main knows which turn this is.

### What the receiving agent reads

The text is wrapped the way an ACP agent's instructions are (`withInstructions` in
`src/shared/teammate.js`), with the same escaping of a closing tag inside it:

```
<conn-message id="tmsg_4f2a91" from="Milo" kind="request">
Milo, a teammate, sent you this. Your final reply this turn goes back to Milo. Only the person approves actions.
---
<the text>
</conn-message>
```

A message from a terminal (6.4) carries `terminal="1"` and opens "A terminal agent sent you this.
Nothing goes back to it; the person reads your reply here. Only the person approves actions."

A reply is the same block with `kind="reply"` and "Ada answered the message you sent." The window
splits the block off for drawing (`splitTeamMessage`, beside `splitInstructions`), so the
transcript on disk keeps the whole thing and a reopened chat draws the same lines. For an ACP agent's
first message of a session the instructions block goes first, then this one. No line of the
preamble starts with a word the stand-in API reads as a step (`say:`, `bash:`, `read `, `tool `),
so test messages can carry steps for the receiver.

### How the answer gets back

Automatically (open question 2): when the turn a request started ends, the last assistant text of
that turn (whole, up to 8000 characters, not the rail's 200-character preview) goes back to the
sender as a reply, delivered into the sender's chat by the same path. A turn that failed sends "Ada's
turn ended without an answer: <error>"; one the person stopped sends "The person stopped Ada before
Ada answered." A turn with no text sends "Ada finished without writing a reply."

- A reply never asks for a reply. It closes work rather than starting it.
- Delegation waits: if Ada's turn itself messaged Dex, Ada's reply to Milo is held until every message
  sent while working on Milo's request has been answered (or removed or failed), and is the final
  text of the turn that handled the last of those answers. So Milo hears once, with the finished
  work, not "asked Dex, will report back".
- The sender's chat may be busy (the person kept talking to Milo): the reply queues like any message.
- The reply goes to the chat the request came from: by its key while this window has it, else by
  its session if a chat here holds it, else to the sender's newest chat as in "Which chat gets it"
  (the exact old session is not reopened from disk for a reply).

### Which turn is which

Main keeps, per chat, the origin of the turn running in it: `{ chain, depth, request }`.
- The person's own message (typed, phone, `conn ask`) starts a new chain at depth 0.
- A request delivered from a turn at depth d starts a turn at depth d + 1, in the same chain, with
  `request` set to itself.
- A reply runs at the depth of the turn that sent the request, in the same chain, with `request` set
  to the request that turn was working on (if any), so the delegation rule above can follow it up.

It is set when the turn is sent (`agent:send` with or without `team`), not when it is queued, because
the person can send in between.

## 4. Guard rails

| Rule | Proposed number | What happens |
| --- | --- | --- |
| Hop limit | depth 3: a turn at depth 3 cannot send | Refused, with the path in the reason |
| Turns per request | 12 teammate turns (requests and replies) per chain | Refused and paused (card) |
| Hourly budget | 30 teammate turns across the team, rolling 60 minutes, set in Settings | Refused; replies still go through and count |
| Repeat | same sender, same receiver, same text (whitespace folded, case folded) within 10 minutes | Refused and paused (card) |
| Loop | 4 requests between the same two teammates, in both directions, in one chain | Refused and paused (card) |
| Queue | 3 teammate messages waiting in one chat | Refused |
| Message size | 8000 characters, either way | Refused; a reply is cut with a note |

Hop depth alone does not stop a lead that keeps going back to the same teammate, because each reply
returns to the lead's own depth. The per-request cap, the repeat rule and the loop rule are for that.
The checks are one pure function (`judge(ledger, origin, attempt, now)` in
`src/main/team-messages.js`) so a fast check can hold the numbers.

Approvals stay with the person:
- A card belongs to its chat. Main sends `agent:permission` with the chat it came from, and the card
  draws only there, on the Board and on the phone. The receiver's cards never show in the sender's
  chat, and nothing the sender is told says how to answer them.
- Only three things answer a card: `agent:decide` from the window (`decide` in `useAgent.js` uses the
  chat on screen, from a click or the `y`/`a`/`n` keys on that card), the phone's `decide` frame
  (`mobile-gate.js`), and `/debug/decide` behind the debug token. No tool, bridge route or message
  reaches any of them. A teammate writing "yes" or "Allow" to Ada is a message that waits in Ada's
  queue; it never touches Ada's card.
- Tightened here: `deliverDecision` and `settleBridge` in `src/main/index.js` check that the card
  belongs to the named chat. Today `settleBridge` settles a bridge card by id from any chat.
- A message never changes the receiver's mode, and grants stay per chat as today (`pageGrants`,
  `computerGrants` by chat, `AgentSession.grants` per session). A sender in Full bypass hands no
  bypass to Ada.
- A question (`AskUserQuestion`) in a turn a teammate started goes to the person, in Ada's chat.

## 5. Data and storage

- `teammates.json`: `lead: boolean` on a teammate. `normalize()` in `src/shared/teammate.js` reads
  missing as false; `Teammates#shape` picks it; `create` and `update` in `src/main/teammates.js`
  clear it on every other teammate in the same save, so the file never has two leads.
- `settings.json`: a `team` section in `DEFAULTS` (`src/main/settings.js`): `{ messaging: true,
  perHour: 30 }`. Shown in Settings under Agents as a new **Teammates** section (id `team`, so
  `connChat.settings('team')` opens it), one card group: "Teammates can
  message each other" (switch) and "Messages per hour" (number, 0 to 200).
- `team-messages.json` in the Conn data dir (`projects.DIR`), kept like `teammates.json`: reads never
  throw, writes go to a temp file and are renamed. One entry per message:
  `{ id, at, kind: 'request' | 'reply', chain, depth, parent, from: { teammate, chat, session, label },
  to: { teammate, chat, session }, text (first 200 characters), state, reason }`. `state` is
  `queued`, `working`, `answered`, `removed`, `failed` or `refused`. Capped at the newest 1000
  entries and 30 days. `parent` is, for a request, the request its sender was working on (the
  delegation rule follows it) and, for a reply, the request it answers; a reply also keeps `turn`,
  the id of the message whose turn produced it ("Reply from Ada" jumps there). Each entry has `sig`
  (a hash of the text with whitespace and case folded, for the repeat rule) and `pid`, the window
  process that owns it: every window is its own process, so a save reads the file first and keeps
  the entries other windows wrote, and an entry left `queued` or `working` by a process that is
  gone is marked `failed` ("Conn closed before it was answered.") when the file is read. It is what the budget counts after a restart, what the lines read their state
  and jump targets from, and what phase 8's usage will read.
- In memory in main: each chat's turn origin (section 3) and the pauses waiting on a card.
- Transcripts: nothing new beyond the wrapped text of a delivered message, which every agent already
  stores as the user's message.
- `chat-teammates.json`: unchanged. A chat a message created is tagged when its first turn ends, like
  any teammate chat.

## 6. Implementation by path

### 6.1 Main: one entry point

New `src/main/team-messages.js`: `createTeamMessages({ teammates, settings, relay, file })` with
- `send({ chat, args })`: who is sending (`teammateOfChat` for a chat; a terminal when `chat` is
  null), who `to` is, `judge()`, a ledger entry, then the window relay. Returns the result text.
- `started({ chat, team })`, `turnEnded({ chat, id, text, failed, stopped, error })`, `removed(id)`,
  `carryOn(pauseId, go)`, `stopAll()`, `ledger()`. The window's `team:taken` answer (chat, session,
  how many wait ahead, whether a turn runs) settles the relay and comes back to `send` as its
  result, so the module needs no `taken` of its own.
- The relay is `createRelay` from `src/main/window-relay.js`, the phone's: main sends
  `team:deliver` and the window answers `team:taken` once the message is in a queue, or an error;
  8 s without an answer is "not delivered".

`src/main/index.js`:
- `ensureAgent`'s `invoke` closure routes `message_teammate` to `teamMessages.send({ chat, args })`,
  next to `THREAD_ROUTE` and `computerTool`.
- `runBridgeTool` handles the same route first, like `THREAD_ROUTE`: a named chat must be one this
  window has (`chatProjects`), else refused; no name is a terminal.
- `deliverTurn` (behind `agent:send`) takes `team` and calls `started`, so the origin is set.
- The `instructions` handed to `createSession` gain the team note (6.5) for Claude and codex, and
  `bridgeEnv` gains `CONN_TEAM=1` and `CONN_TEAM_NOTE` for a teammate chat when the team has two or
  more teammates and messaging is on.
- IPC: `team:taken`, `team:turnEnded`, `team:removed`, `team:carryOn` (`{ id, go }`: go false is
  Stop here), `team:stopAll`, `team:ledger`, and the events `team:deliver` (the relay),
  `team:changed` (the changed ledger entries, for the lines), `team:pause` and `team:pauseGone`
  (the pause card). `deliverDecision` gains the chat check (section 4), after it has turned a
  phone's `h:` name into the window's chat key.
- `addProject` and `project:open` take `focus: false`, so a message can open a folder without
  moving the window to it.

`src/main/bridge.js`: export `TEAM_ROUTE = 'message_teammate'` and accept it next to `THREAD_ROUTE`.

`src/main/modes.js`, in `decide()` before the bypass line: a name ending `message_teammate` is
refused in Plan ("plan mode does not hand out work") and allowed in Ask, Auto and Full bypass (open
question 3). `decideCodex` is the same function.

### 6.2 Claude, in process

`src/main/agent.js`, `browserHandlers(z)`: one more entry beside `thread`, built from
`team-message.js`, whose handler is `this.invoke(NAME, args, actor, { report: true })`, offered only
when the session was started with `team: true` (passed in by `ensureAgent`, settled at start like
`computer`). It rides the `preview` SDK server, so it is `mcp__preview__message_teammate` and
`canUseTool` puts it to `decide()` like every call. `#appended()` needs nothing new: the note comes in
through `instructions`.

### 6.3 Codex

`src/main/codex.js` gets the tool from Conn's own MCP server, which its `#config()` already writes as
`mcp_servers.conn` with `bridgeEnv` in its environment, so `CONN_TEAM` arrives without new code. codex
asks before every MCP call as an elicitation (`mcpServer/elicitation/request` in `APPROVALS`), which
is answered through `decideCodex`, so the rule in 6.1 covers it. The note goes in its developer
instructions with `mcp__conn__` as the prefix, as `computerInstructions('mcp__conn__')` does now.

### 6.4 ACP agents (Cursor, Grok, Copilot, OpenCode) and the terminal

`mcp/server.js` registers `message_teammate` when `CONN_TEAM === '1'` (a teammate chat), calling
`call('message_teammate', a)` like `conn_thread_read`, and adds `CONN_TEAM_NOTE` to its
instructions as it adds `COMPUTER_INSTRUCTIONS`. A server with no `CONN_CHAT` (the one "Copy MCP
command" registers with a terminal Claude, `src/renderer/ui/shell/bridge.js`) also lists it: the
message arrives as "Message from a terminal agent" at depth 1, counts against the budget, and gets no
reply. `cli/conn.js` gets `conn message <name> <text>` on the same route, which is also how the test
reaches the bridge path.

`src/main/providers/acp-session.js`:
- `OWN_NAME` takes `message_teammate` as well as `browser_*` and `computer_*`, so `ownTool` and
  `permissionOf` treat a server-qualified call as Conn's. A call whose kind is execute, edit, delete
  or move is never taken as Conn's, as today. A host tool that only titles itself like this one is
  allowed as a browser read already is; what it can do is the host tool's own, not a message.
- `toolOf` maps a claimed name to the bare one, for the row.
- The ACP agents read the note in the window's preamble for a new session (`sendTo` in `useAgent.js`,
  where the computer note is added) and in the MCP server's instructions.

### 6.5 What every teammate is told

`teamInstructions({ me, team, prefix })` in `team-message.js`, one paragraph, the same words on every
channel (Claude system-prompt append, codex developer instructions, ACP preamble, MCP server
instructions). Read when a session starts, like a teammate's own instructions, so a team change
reaches the next session.

- Everyone: "You are Milo, on a team with Ada (Reviewer, lead) and Dex (Designer). To ask one of
  them for work that fits their role, use message_teammate. The answer comes back to you as a new
  message; end your turn after sending. When a message from a teammate asks for work, your final
  reply is what they get back. Only the person approves actions."
- The lead also: "You lead this team. For anything bigger than a quick task, plan it, hand each part
  to the teammate whose role fits, and put their answers together for the person. Do small things
  yourself."
- Not the lead, when there is one: "Ada leads the team; report back to Ada when Ada asks."

### 6.6 The window

`src/renderer/ui/useAgent.js`:
- `onTeamDeliver` (like `onPhoneTurn`): find or open the chat (section 3) without switching to it,
  push the queue item, answer `team.taken` with the chat key, its session id when it has one, and how
  many messages are ahead. `open` and `startTeammate` take `{ background: true }` for this.
- `sendTo` passes `team` with `agent:send` and keeps it on the user item.
- Where a turn ends (`turnEnded`), a turn whose user item carries `team` reports
  `team.turnEnded(chat, { text, failed, stopped })` with the turn's last assistant text.
- `unqueue` of a team item calls `team.removed(id)`.
- Before opening Ada's newest chat from disk, check the Board's view of other windows (`board.js`
  reads their cards over their bridges): if that session is live in another window, start a new chat
  with Ada here instead of resuming the same session twice.

`src/renderer/ui/App.jsx`: `UserRow` splits the message block and draws the `MessagedLine` and the
sender's bubble; the tool row for `message_teammate` draws as a `MessagedLine`; the queue strip
draws the "From Milo" chip; the header pill adds "for Milo" while a team turn runs.

`src/renderer/ui/components/meta-line.jsx`: `MessagedLine` takes `kind` (`sent`, `received`,
`reply`) in place of `incoming`, plus `state` and `failed`, and keeps `data-messaged`.

`src/renderer/ui/lib/turn-fold.js` (`foldable`) and `src/renderer/ui/lib/runs.js`: a
`message_teammate` call is never folded. `src/shared/tool-summary.js`: label "Message teammate",
summary the `to`.

`src/renderer/ui/shell/Rail.jsx` (rows: "Waiting on Ada", "Message from Milo", the Lead chip),
`src/renderer/ui/components/teammate-editor.jsx` (Lead switch, id `teammate-lead`),
`src/renderer/ui/shell/TeammatePanel.jsx` (Lead chip, "Hand out work"),
`src/renderer/ui/components/settings-page.jsx` (Agents › Teammates), `src/renderer/ui/shell/Palette.jsx`
and `src/shared/keybindings.js` (`stopTeamMessages`), and the preload's `window.conn.team`.

## 7. Test plan

Build first (`npx vite build`), then drive the app with `.claude/skills/verify/drive.mjs`, as
`.claude/skills/verify/SKILL.md` describes. No repro scripts. The pure rules in `judge()`, the
wrapper's split and escape, `ownTool`'s new name, and main's module against a stand-in window
(replies, held replies, removal, stop, pause and carry on, a stale ledger) are held by
`scripts/team-messages-check.mjs`, beside `scripts/teammates-check.mjs`; that is a build check, not
the proof.

The stand-in API plays Claude: what the receiver is sent is a script for its own turn, so a message
can carry steps (`say:`, `bash:`, `tool …`). JSON cannot hold ` ;; `, but `\n` inside a JSON string
splits steps on the receiver's side. Codex and the ACP agents are not played by the stand-in; they
call the same bridge route the terminal step below drives, and their naming is held by the fast check.

Below, `d` is `node .claude/skills/verify/drive.mjs` and `S` the session path `boot` printed. Take a
`shot` at each check (light and dark, 1280 and 1920 wide for the final set) and look at it.

1. Boot and the team. `d boot --claude --xvfb`; `d click --session S Later` if the update toast is
   up. `d click --session S New`, `d click --session S "New teammate"`, `d click --session S
   css=#teammate-name`, `d type --session S Ada`, `d click --session S css=#teammate-role`, `d type
   --session S Reviewer`, `d click --session S "Add teammate"`. Again for Milo (role Lead, then
   `d click --session S css=#teammate-lead`) and Dex (role Designer). All three get the `shop` folder
   by default and Ask mode. Check: Milo's row has the Lead chip, the others do not.
2. A message and its reply. In Milo's chat (`d js --session S
   "document.querySelector('#composer [contenteditable=\"true\"]').focus()"`), type `tool
   mcp__preview__message_teammate {"to":"Ada","text":"say: Two nits in index.html."} ;; say: Asked
   Ada.` and Enter. Check: Milo's chat has `[data-messaged=Ada]` reading "Messaged Ada", the screen
   did not move to Ada, Ada's row ran and its preview became "Two nits in index.html.", then Milo's
   chat got "Reply from Ada" and a turn after it. `d click --session S "css=[data-messaged=Ada]
   button"`: the pill is `[data-teammate-pill=<Ada's id>]` and the row with "Message from Milo" is in
   view, its bubble neutral, with no Edit or Retry on hover. Click that line: back in Milo's chat at
   the tool call.
3. Queued while busy. In Ada's chat type `wait 20 ;; say: Done waiting.`. Click Milo's row
   (`css=[data-teammate=<Milo's id>]`), send `tool mcp__preview__message_teammate
   {"to":"Ada","text":"say: Second."}`. Check: Milo's line says `queued`; Ada's queue strip shows it
   with "From Milo" (`js` on Ada's chat, or open it and shoot); Milo's row reads "Waiting on Ada"
   (`[data-team-line=waiting-on]`) once Milo's own turn is over; after the wait it
   runs, the header pill in Ada's chat reads "· for Milo" (`[data-slot=team-turn]`), the line goes
   to `working` then `answered`, and Milo gets "Reply from Ada".
4. Unknown name and itself. In Milo's chat send `tool mcp__preview__message_teammate
   {"to":"Zed","text":"hi"}`, then `tool mcp__preview__message_teammate {"to":"Milo","text":"hi"}`.
   Check: two failed lines; hovering the first shows "nobody on the team is called" and the team list.
5. Approvals stay with the person. From Milo send `tool mcp__preview__message_teammate
   {"to":"Ada","text":"bash: printf hi > ada.txt"}`. Check: Ada's row is amber and listed under
   `css=[data-filter=needs]`; Milo's chat has no `[data-perm-card]`; `test -e S/shop/ada.txt` fails.
   From Milo send `tool mcp__preview__message_teammate {"to":"Ada","text":"y"}`. Check: it is
   `queued` (Ada's queue strip shows it as `[data-queued-team]`), the card is still open, the file
   still absent. Open Ada's chat, `d click --session S Allow`. Check: the file exists, Milo gets the
   reply, then the queued "y" runs in Ada as a message of its own, never as an answer to the card.
6. Hop limit and delegation. Build the nested prompt and type it from stdin:
   `node -e 'const m=(to,t)=>"tool mcp__preview__message_teammate "+JSON.stringify({to,text:t});console.log(m("Ada",m("Dex",m("Milo",m("Ada","say: too deep")))))' | d type --session S - --enter`
   in Milo's chat. Check: Milo → Ada → Dex → Milo run in turn (Dex's chat is created in the
   background), Milo's depth-3 turn has a failed line naming "Milo → Ada → Dex", the replies unwind,
   and Milo's original chat gets one "Reply from Ada" only after Dex's reply reached Ada.
7. A runaway stops by itself. Write `S/script.txt` with the line `tool
   mcp__preview__message_teammate {"to":"Ada","text":"say: ok"}` (the stand-in reads it in place of
   every prompt), and send "Start" in Milo's chat. Check: Milo messages Ada, Ada's own attempt is
   refused as "that is you", the reply comes back, Milo's next attempt is refused as a repeat, and
   Milo's chat shows the amber card with "Let them carry on". Delete `S/script.txt`, click "Let them
   carry on": a "Carry on." message from the person starts Milo's turn, which ends quietly.
8. Hourly budget. `d js --session S "window.connChat.settings('team')"`, set "Messages per hour"
   (`css=[data-slot=team-per-hour]`) to 2 and press Enter. The steps before this one already used
   more than 2 in the last hour, so one message is enough: in Milo's chat send `tool
   mcp__preview__message_teammate {"to":"Dex","text":"say: budget"}`. Check: its line is failed with
   "used its 2 messages for this hour" and the hover names when the next one frees. Set it back to 30.
9. Stop teammate messages. With a team message queued in Ada (as in step 3), run "Stop teammate
   messages" from the palette (`Ctrl+K`). Check: the queue item is gone, Milo's line says `removed`,
   and a new `message_teammate` call fails with "messages between teammates are off". Then turn
   "Teammates can message each other" back on (`css=[data-slot=team-messaging]` on
   `connChat.settings('team')`) for the steps after this one.
10. The terminal path. `d key --session S Ctrl+Shift+T`, type `conn message Ada "say: From the
    shell."` and Enter (or `node <checkout>/cli/conn.js message …` if `conn` is not on that shell's
    PATH). Check: the terminal prints "Sent to Ada", Ada's chat shows "Message from a terminal agent"
    and runs it, no reply lands anywhere.
11. The lead moves. Open Dex's editor from the pill, switch Lead on: "Takes over from Milo" shows;
    save. Check: only Dex has the Lead chip, and `teammates.json` under `S/home` has one `lead: true`.

`d stop --session S` at the end and after any failed attempt.

## 8. Decisions

The owner settled these on 2026-12-05, each the default this spec was written around.

1. **Which chat gets a message:** the receiver's newest chat, the one its list row opens.
2. **Replies:** the receiver's final reply goes back by itself as one reply turn, held until any work
   it handed on has come back. A reply never asks for a reply.
3. **Ask mode:** no card for sending. Plan refuses; Ask, Auto and Full send, with the budget, hop
   limit and loop rules as the brake.
4. **Lead:** a role, not a gate. Anyone may message anyone.
