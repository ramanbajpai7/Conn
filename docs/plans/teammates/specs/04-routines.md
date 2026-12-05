# Routines and the schedule: spec (phase 4)

Goal: a teammate can do a job on its own at set times, the way a person on a team runs the Monday
report without being asked. A routine is a teammate, a prompt and a schedule. At each time Conn starts
a turn in that teammate's chat, in the background, and keeps a record of the run and its answer. A
Schedule page shows the week, what runs next and what already ran. A run that needs the person waits
for them in Needs you. Conn can keep running with its window closed so routines still happen, and
runs it could not make (machine off, asleep, Conn quit) are reported, never replayed behind the
person's back.

Built on the redesigned shell (`docs/plans/redesign/plan.md`): the spaces rail gets the Schedule page
the redesign left a place for, the page is laid out like Pipelines (`src/renderer/ui/components/pipelines-page.jsx`)
under the shared `PageHead`, and the Profile tab (`src/renderer/ui/shell/TeammatePanel.jsx`) gets a
Routines section next to its existing "Create a routine" suggestion. Delivery reuses phase 3's
pattern: main decides, the window owns the chats and their queues, a relay hands work over.

Never copy Grok Bot or OpenBot code, assets or wording. The week view with upcoming runs is an idea
we saw there; the words, the look and the rules here are Conn's.

## Non-goals

- One-off reminders ("tomorrow at 9 only"). A routine repeats. A person who wants one run turns the
  routine off after it, or uses Run now. Later if asked for.
- Cron syntax. The person never types `0 9 * * 1-5`; the grammar below is what the form and the tool
  take.
- Triggers other than time (a webhook, an email, a file change). Phase 8.
- Routines on a server while the laptop is closed. Phase 7 (a headless Conn on your own host). This
  phase is built so that phase can swap how a run starts (section 7.1) without touching the scheduler.
- Keeping the machine awake for a routine, or waking it from sleep. Conn does not hold a power-save
  blocker and sets no OS wake timer. A run that falls while the machine sleeps is missed (section 5).
- Routines for plain project chats. A routine belongs to a teammate; the teammate's folder, agent,
  model and instructions are what it runs with.
- Showing or approving routine runs on the phone beyond what already works: a run's permission card is
  an ordinary card, so the phone can already answer it.
- Usage by source. Phase 8. The runs ledger keeps chat and session per run, and the team ledger marks
  messages a routine started, so phase 8 can count both without a migration.

## 1. The routine

### Fields

| Field | What it holds |
| --- | --- |
| `id` | `rt_` and 12 hex characters |
| `teammate` | The teammate's id. Deleting the teammate deletes its routines (the delete dialog says how many). |
| `name` | 1 to 64 characters, unique per teammate, case folded ("Morning report") |
| `prompt` | 1 to 8000 characters (`INSTRUCTIONS_MAX`), what the teammate is asked each time |
| `schedule` | See below |
| `chat` | `{ kind: 'new' }` or `{ kind: 'keep', session }`: a new chat per run, or one chat every run continues (open question 3). `session` is filled in by the first run. |
| `mode` | `plan`, `ask`, `auto` or `bypass`; missing means the teammate's mode at run time, capped at Auto for a routine a teammate made (section 6, open question 1) |
| `on` | Whether it runs |
| `skips` | Due times the person skipped from Upcoming, ISO strings, pruned once past |
| `lastDue` | The newest due time already handled (ran, skipped or missed). Drives section 5. |
| `failStreak` | Failed runs in a row; three turns the routine off (section 6) |
| `createdAt`, `updatedAt`, `createdBy` | `createdBy` is `person` (the form) or `teammate` (the tool) |

### Schedule grammar

What the form and the tool take:

```
{ repeat: 'daily',    at: ['09:00', '17:30'] }
{ repeat: 'weekdays', at: ['09:00'] }                       Monday to Friday
{ repeat: 'weekly',   days: ['mon'], at: ['10:00'] }        one or more days
{ repeat: 'days',     days: ['tue', 'thu'], at: ['08:15'] } same as weekly; the form's "Custom days"
{ repeat: 'hourly',   everyHours: 2, from: '08:00', until: '18:00', days?: [...] }
plus, on any of them:  timezone: 'Europe/London' | 'local'
```

- Times are `HH:MM`, 24-hour, 1 to 12 of them per routine. The form shows them in the person's locale
  (9:00 AM where that is the custom).
- `everyHours` is one of 1, 2, 3, 4, 6, 8 or 12. `from` and `until` default to 00:00 and 23:59.
  `days` defaults to every day.
- Every shape compiles to one internal form, `{ days: Set<0..6>, times: ['HH:MM', ...], tz }`. An
  hourly routine is the list of wall-clock times from `from` to `until` in steps of N hours, so every
  routine follows the same DST rules below. The original `repeat` is kept so the form can be shown as
  it was filled in, and so the sentence reads naturally.
- Each routine has one sentence, made by `sentence(schedule)` and used everywhere (Profile, Schedule,
  the tool's results, notifications): "Weekdays at 9:00", "Every 2 hours, 8:00 to 18:00", "Mondays
  and Thursdays at 8:15", "Daily at 9:00 and 17:30 (New York time)". The zone is named only when it is
  not the computer's own.

### Time zones and DST

- `timezone: 'local'`, the default, means whatever zone this computer is in at the time of the run,
  so a person who travels gets "9:00 where I am". An explicit IANA zone pins it ("9:00 New York time,
  wherever I am"). The form offers "This computer's time (Europe/London)" first, then a searchable
  list from `Intl.supportedValuesOf('timeZone')`.
- Times are wall-clock times in the zone. The next run is worked out with `Intl.DateTimeFormat` in
  that zone (Electron ships full ICU); no new dependency.
- A time that does not exist that day (the hour skipped when clocks go forward, 02:30 in New York on
  14 March 2027) runs once, at the first minute after the gap (03:00).
- A time that happens twice (the hour repeated when clocks go back, 01:30 on 7 November 2027) runs
  once, at the first.
- So across a change two runs of an hourly routine can be N-1 or N+1 hours apart. Accepted, and the
  form says nothing about it; the calendar draws the real times.
- The pure functions (`compile`, `occurrences(schedule, after, until)`, `next(schedule, after, n)`,
  `sentence`) live in `src/shared/routine.js` and are held by the fast check for New York, London,
  Kolkata (a half-hour zone) and Lord Howe (a half-hour DST shift).

## 2. What the person sees

The examples use Ada (role Analyst) with a routine "Morning report", weekdays at 9:00.

### Creating one

Two ways in, both from Ada's Profile tab:

- **Ask Ada.** The Suggested row "Create a routine" already puts "Set up a routine: every weekday at
  9am, " in the composer. The person finishes the sentence and sends it; Ada calls `create_routine`
  (section 4). In Ask mode that call is a card ("Ada wants to create a routine: Morning report,
  weekdays at 9:00"), in Auto it goes through. The chat then shows a centred line, "Routine created ·
  Morning report · Weekdays at 9:00", with Edit and Turn off as links in it.
- **The form.** A new Routines section in Activity, between Suggested and the Computer card, lists
  Ada's routines (name, sentence, next run in words such as "next Mon 9:00", a switch) and ends with a
  "New routine" row. It opens the routine dialog with Ada filled in.

The routine dialog (`routine-dialog.jsx`, a shadcn `Dialog`), one column:
- Teammate (fixed when opened from a Profile; a picker when opened from the Schedule page).
- Name, then "What should Ada do?" (a textarea, the prompt).
- Repeats: a segmented control, Daily / Weekdays / Weekly / Every few hours / Custom days. Then what
  that choice needs: time chips with "Add a time", day toggles (Mon to Sun in locale order), or
  "Every [2] hours from [8:00] to [18:00]".
- Time zone, folded under "This computer's time (Europe/London) · Change".
- "Each run": New chat each time / Keep one chat.
- Mode: the four modes, defaulting to "Ada's mode (Ask)". Under it, one line on what it means for an
  unattended run: Ask and Plan "stop at the first step that needs you"; Full bypass "runs every step
  without asking". Full bypass can only be chosen here, by the person (section 6).
- A live preview: "Next runs: Mon 7 Dec 9:00, Tue 8 Dec 9:00, Wed 9 Dec 9:00", or the reason it
  cannot be saved, inline, from the same `problems()` main uses.
- Cancel / Create routine (Save when editing).

### The Schedule page

A new space in the rail, between Pipelines and the bottom group: a calendar-clock icon, label
"Schedule: routines and their runs". It opens in the sheet like Pipelines, with the conversation list
left up, and Escape closes it (`usePageEscape`). `[data-slot=schedule-page]`.

```
Schedule                                          [Pause routines] [New routine]
Runs in the background when the window is closed · Settings
┌───────────────────────────────────────────────┬───────────────────────────────┐
│ ‹ 7 – 13 Dec 2026 ›  Today                    │ Upcoming runs                 │
│      Mon   Tue   Wed   Thu   Fri   Sat   Sun  │ ◉ Mon 9:00  Morning report  ⋯ │
│  8                                            │ ◉ Mon 10:00 Standup         ⋯ │
│  9  [◉✓] [◉ ] [◉ ] [◉ ] [◉ ]                  │ ...                           │
│ 10  [◉ ]       [◉ ]                           │                               │
│ ── now ─────────                              │ Routines                      │
│ 17                                            │ ◉ Morning report  Weekdays… ● │
├───────────────────────────────────────────────┴───────────────────────────────┤
│ History                                                                       │
│ ✓ Morning report · Mon 9:00 · 1m 12s   "Two orders came in overnight…"  Open  │
│ ○ Morning report · Missed 2 runs (Wed 9:00, Thu 9:00) · Conn was not running │
│                                                                  Run now      │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Header.** Title, then one line on whether runs can happen with the window closed ("Runs in the
  background when the window is closed", or "Routines run only while Conn is open · Keep running in
  the background" as a link that turns the setting on). Buttons: Pause routines (a toggle, also in the
  palette and the tray) and New routine.
- **Week calendar.** Seven day columns in locale order, hours down the side, scrolled to the earliest
  hour that has a run (or 8:00). Each occurrence is a small block in the teammate's colour with its
  avatar mark and the routine's name, at its time. Past blocks carry the run's state mark: done (check,
  working green), failed (red), needs you (amber), missed (hollow, fg-3), skipped (struck, fg-3).
  Today's column is tinted and a thin brand line marks now. ‹ and › move by a week, Today comes back.
  Clicking a block opens its run in a sheet beside the calendar (the reply, the chat link, the times);
  a future block offers Run now and Skip this one. A day with more blocks than fit shows "+3".
- **Upcoming runs.** The next 10 occurrences across all routines that are on: time in words, avatar,
  routine name, and a ⋯ menu with Run now, Skip this one (adds to `skips`), Edit routine. Paused
  routines are listed greyed with "Paused" in place of the time.
- **Routines.** Every routine: avatar, name, sentence, next run, the on/off switch, ⋯ with Edit, Run
  now, Duplicate, Delete (with a confirm). `[data-routine=<id>]`.
- **History.** Runs newest first, 50 at a time with "Show older": state chip, routine, due time (and
  "ran 4 min late", "Run now" for manual runs), duration, the first two lines of the reply, Open (the
  chat, scrolled to the run's line). Missed runs of one routine in a row fold into one row with Run
  now. Filter chips: All, Needs you, Failed, Missed.

Empty state (one `Empty`, as Pipelines has): "No routines yet", "A routine has a teammate do
something at set times, such as a morning summary or a weekly check.", and New routine.

### In the chat, the list and the Board

- A run's message draws as a centred `RoutineLine` (`meta-line.jsx`, beside `MessagedLine`):
  the repeat icon, "Routine · Morning report · Mon 9:00", with the prompt folded under it (click to
  read it all). Not a bubble: the person did not type it. No Edit or Retry on it.
- While it runs, the header pill's clock reads "0:42 · routine", and Ada's list row shows the working
  ring as for any turn. Before the first output, the row's preview reads "Routine: Morning report".
- A routine's new chat is titled "Morning report · Mon 7 Dec". A kept chat keeps the title of its
  first run, "Morning report".
- A run ends without the "is done" toast and notification: the Schedule page is the record, and nobody
  asked for it in the moment. A failed run notifies ("Morning report failed", the reason). Settings can
  turn on "Tell me when a routine finishes".
- A run that needs the person (a permission card or a question) is amber everywhere a card is today:
  the row, the Needs you filter, the Board's Needs you lane, the notification. The Board card carries
  a "Routine" chip and the line "Morning report · started 9:00" (`lib/board.js`, `lineOf`), as
  pipeline stages carry theirs.
- The Schedule icon in the rail carries an amber count of runs waiting on the person, a quiet count of
  runs going (as Pipelines' `pipelines-going`), and an info dot when runs were missed since the page
  was last opened.

### Notifications

Through the existing path (`agent:notify` in `src/main/index.js`), which in background mode shows with
the window hidden (it is not focused, so the current check already lets it through) and on click shows
the window and reveals the chat:
- A run needs you: as for any card, "Ada needs your permission", body names the routine.
- A run failed: "Morning report failed", the reason.
- Runs were missed: one notification after the scheduler finds them, never one per run: "2 routines
  missed 5 runs while Conn was not running". Click opens the Schedule page on History, filtered to
  Missed.
- A routine turned itself off after three failures: "Morning report is off after failing 3 times in a
  row".
- The first time the window is closed into the background: "Conn is still running for your routines.
  Quit it from the tray or from Conn's menu."

## 3. Running

### 3.1 When a run starts

The scheduler in main ticks every 30 seconds and on `powerMonitor` `resume` and `unlock-screen`. Each
tick, for every routine that is on, it lists the occurrences in `(lastDue, now]`:
- The newest one, if it is at most 10 minutes old (the grace), starts a run. A run started after its
  time records how late ("ran 4 min late").
- Every older one, and a newest one past the grace, is recorded as missed (section 5).
- `lastDue` moves to the newest occurrence handled, and is saved.
- A due time in `skips` is recorded as skipped ("you skipped it") instead.
- While routines are paused, due times are recorded as skipped ("routines were paused") with no
  notification.

A long `setTimeout` to the next due time is not used: timers drift across sleep and a clock change,
and a 30-second look at a list of at most 50 routines costs nothing.

### 3.2 Which chat

- **New chat each time:** a new chat with the teammate's agent, model, effort, folder and instructions,
  as `startTeammate(tm, { background: true })` in `src/renderer/ui/useAgent.js` makes one for a
  phase 3 message, with the routine's mode and the title above. Never switched to, never focused.
- **Keep one chat:** the chat whose session the routine saved, opened in the background the way
  `teamTarget` opens a teammate's newest chat (`open(s, { background: true })`, opening its folder
  with `focus: false` if needed). The first run makes it and saves its session on the routine. A chat
  that was deleted is replaced by a new one, and the run's history row says so ("Its chat was gone,
  so a new one was started"). Before resuming a session from disk, the Board's view of other windows
  is checked as in phase 3, so a session live elsewhere is not resumed twice.
- The run's message joins that chat's queue (`chats[].queued`), so in a kept chat the person's own
  messages and a teammate's messages come first in, first out with it. A queued run is `queued` in the
  ledger and "Waiting for the chat to be free" on the page.

### 3.3 What the agent reads

The prompt is wrapped like phase 3's message (same escaping, `escapeClose` from `src/shared/teammate.js`):

```
<conn-routine id="rr_9c41e2" name="Morning report" due="2026-12-07T09:00-05:00" schedule="Weekdays at 9:00">
This is a scheduled run of your routine "Morning report". The person set it up and is probably not
watching. Do the work, then end with a short summary of what you did and found, with anything that
needs the person at the top. If a step needs their approval, ask; the run waits for them.
---
<the prompt>
</conn-routine>
```

In a kept chat it adds one line before the `---`: "Your last run was Fri 4 Dec 9:00 (finished)." No
line of the preamble starts with a word the stand-in API reads as a step (`say:`, `bash:`, `read `,
`tool `, `wait `), so a test prompt can carry steps. For an ACP agent's first message of a session the
instructions block goes first, as in phase 3. The window splits the block off for drawing
(`splitRoutine`, beside `splitTeamMessage`); the transcript on disk keeps all of it, so a reopened chat
draws the same line.

### 3.4 Modes and cards

- A run uses the routine's `mode`, or the teammate's mode when it has none (open question 1). The mode
  is set on the chat before the message is sent, as pipeline stages do with `conn().agent.mode`.
- A run never answers its own cards and nothing is approved for it: the rules from phase 3 section 4
  hold (`deliverDecision` and `settleBridge` check the card's chat; only the window, the phone and
  `/debug/decide` answer cards).
- A card or a question puts the run in `waiting` ("Waiting for you" on the page, amber everywhere).
  Main sees it on the session's `permission` event in `ensureAgent`; a decision puts it back to
  `running`. There is no timeout: the run waits until the person answers or stops it.
- Plan mode is allowed (a routine that only reads and reports). Its `ExitPlanMode` card waits like
  any other.

### 3.5 When the run ends

- Main owns the end. `ensureAgent`'s `message` handler already sees every session's `type: 'result'`
  (Claude, `codex.js`, `providers/acp-session.js` all emit one); for a chat whose running turn is a
  routine run it calls `routines.turnEnded({ chat, failed, stopped, error })`. This does not wait on
  the window, so a hidden window that paints slowly cannot hold a run open.
- The reply text comes from the window, which has it: once the chat has settled, `useAgent.js` sends
  `routines.replied(run, text)` with the turn's last assistant text (as `teamTurnText` reads it for
  phase 3), up to 8000 characters; the ledger keeps the first 2000. A reply that has not come 30 s
  after the end leaves the run done with "No reply text was recorded" and the Open link.
- `done`, `failed` (with the error), or `stopped` (the person pressed Stop: "You stopped it").
- A person's message typed into a kept chat while a run's turn is going joins that turn, as today, and
  the run ends when the turn does.

### 3.6 Concurrency

| Case | What happens |
| --- | --- |
| A run of this routine is still going, or waiting on a card, when the next is due | The new one is skipped: "the last run was still going" / "the last run was still waiting on you". No queue of runs behind a stuck one. |
| Several routines due at once | Each starts; at most 3 routine runs go at once across Conn. Others wait in main's queue, oldest first, and start as one ends; one that waited 30 minutes is skipped ("too many runs at once"). |
| Two routines keep the same chat | The second waits in the chat's queue (`queued`), as two messages would. |
| A routine run and a phase 3 message to the same teammate | The chat's queue orders them; nothing special. |
| The shared computer | The input lock from phase 2 orders them; nothing special. |

### 3.7 Run now

From the Routines list, a history row, a missed row, Upcoming or a calendar block. It starts a run
straight away with `due: null` and `manual: true`, by the same path, whether the routine is on or off.
Refused with a toast while a run of the routine is going. It does not move `lastDue`. In a window that
does not hold the scheduler (section 7.2), Run now runs in that window.

## 4. The agent tools

One definition, `src/shared/routine-tool.js`, shaped like `src/shared/team-message.js`: names,
descriptions, `schema(z)` per tool, result and refusal texts, and `routineTool(name)`, the matcher for
every way a name arrives (`mcp__preview__`, `mcp__conn__`, `conn-`, `conn_`, bare). Offered in a
teammate's chat only, on every path, the same as `message_teammate`:

- Claude in process: `browserHandlers(z)` in `src/main/agent.js`, beside `team`, when the session was
  started with `routines: true` from `ensureAgent` (a teammate chat).
- codex, Cursor, Grok, Copilot, OpenCode: `mcp/server.js` registers them when `CONN_ROUTINES === '1'`
  (set in `bridgeEnv` for a teammate chat), calling `call('<name>', a)`; `runBridgeTool` in
  `src/main/index.js` takes the routes.
- A terminal: `cli/conn.js` gets `conn routines` (list all), `conn routine run <name>` and
  `conn routine off <name>`. A terminal names the teammate (`conn routines Ada`); it cannot create one
  (only a teammate or the form can).

The tools act only on the calling teammate's own routines. Main knows the teammate from the chat
(`teammateOfChat`), so nothing in the arguments can reach another teammate's.

| Tool | Input | Does |
| --- | --- | --- |
| `create_routine` | `{ name, prompt, schedule, chat?: 'new' \| 'keep', mode?: 'plan' \| 'ask' \| 'auto' }` | Saves a routine, on |
| `list_routines` | `{}` | This teammate's routines: id, name, sentence, on, next 3 runs, last run's state |
| `update_routine` | `{ id, name?, prompt?, schedule?, chat?, mode?, on?, delete?: true }` | Changes or deletes one |

Description of `create_routine` as the agent reads it: "Set up a routine: a prompt you will be given
at set times, in your own chat, while the person may be away. Use it when the person asks for
something done regularly. Confirm the schedule with them in your reply."

Results are plain text; refusals are `isError: true` and start "Not saved:".

| Case | Text the agent sees |
| --- | --- |
| Created | `Saved the routine "Morning report": weekdays at 9:00 (this computer's time, Europe/London). Next runs: Mon 7 Dec 9:00, Tue 8 Dec 9:00, Wed 9 Dec 9:00. Each run starts a new chat. [rt_3f9a0c12be41]` |
| Listed | One line per routine: `rt_… · Morning report · Weekdays at 9:00 · on · next Mon 9:00 · last run Fri 9:00 finished` (or `No routines yet.`) |
| Updated / deleted | `Updated "Morning report": now weekdays at 8:30.` / `Deleted "Morning report".` |
| Too often | `Not saved: runs of one routine must be at least an hour apart.` |
| Too many | `Not saved: Ada already has 10 routines. Turn one off or delete one first.` (and the 50 across the team) |
| Bad schedule | `Not saved: "25:00" is not a time. Use HH:MM, 24-hour.` / `Not saved: "Mars/Olympus" is not a time zone.` |
| Name taken | `Not saved: Ada already has a routine called "Morning report". Use update_routine to change it.` |
| Bypass | `Not saved: only the person can give a routine Full bypass, in the routine's settings.` |
| From a run or a message | `Not saved: only the person can set up or change routines, and this turn was started by a routine (or: by a teammate's message). Say in your reply what you would set up.` |
| Plan mode | `Not saved: plan mode does not set up routines.` |
| Unknown id | `Not saved: you have no routine with id rt_…. list_routines shows yours.` |

Permission (`decide()` in `src/main/modes.js`, before the bypass line, like `teamTool`):
`list_routines` is allowed in every mode. `create_routine` and `update_routine` are refused in Plan,
ask in Ask (the card shows the sentence and the first line of the prompt), and are allowed in Auto and
Full bypass. `decideCodex` is the same function. `providers/acp-session.js` adds the three names to
`OWN_NAME`, so `ownTool` and `permissionOf` treat a server-qualified call as Conn's, with the same rule
that a call whose kind is execute, edit, delete or move is never taken as Conn's.

In the chat a `create_routine` or `update_routine` that went through draws as a centred line (section 2), not
a tool row, and is never folded (`turn-fold.js`, `runs.js`). `tool-summary.js` labels them "Create
routine", "List routines", "Change routine".

The team note every teammate reads (`teamInstructions` in `src/shared/team-message.js`) gains one
sentence when routines are available: "When the person wants something done regularly, set it up with
create_routine." A teammate alone on its team still gets the tools and this sentence, through the same
channels (the Claude system-prompt append, codex developer instructions, the ACP preamble, the MCP
server's instructions).

## 5. Missed runs

A run is missed when its time passed while nothing could start it: the machine was off or asleep,
Conn was not running, or the scheduler was held by a window that went away. The rule in 3.1 finds them
with no heartbeat: on the first tick after a gap, the occurrences between `lastDue` and now that are
older than the grace are missed.

- Each is a ledger entry with state `missed` and a reason when one is known: "Conn was not running"
  (no process held the scheduler; the lock file's last owner is dead), "the computer was asleep"
  (main saw `suspend` and `resume` around it). Otherwise "Conn was not running".
- They are reported, not replayed (open question 4): one notification, the info dot on the Schedule
  icon, and folded rows in History with Run now. Run now on a missed row starts one run now; it never
  runs one per missed time.
- A routine created or turned on starts counting from that moment: no missed runs from before it was
  on. Editing the schedule does the same (`lastDue` moves to now).
- A missed row counts toward nothing (no failure streak, no budget).

## 6. Guard rails

| Rule | Number | What happens |
| --- | --- | --- |
| Gap between runs of one routine | 60 minutes, also between the last time of one day and the first of the next | Refused at save (form inline, tool "Not saved") |
| Times per day | 12 listed times, or `everyHours` ≥ 1 (at most 24) | Refused at save |
| Routines per teammate | 10 | Refused at save |
| Routines in all | 50 | Refused at save |
| Runs at once | 3 across Conn | Waits up to 30 min, then skipped |
| Prompt size | 8000 characters | Refused at save |
| Failures in a row | 3 | The routine turns off and notifies; the switch turns it back on |
| Who sets them up | The form, or a teammate in a turn the person started (chain depth 0, not a routine run) | A run or a teammate's message cannot create or change routines |
| Full bypass | Only from the form | Refused from the tool; a teammate's own Full bypass mode is not inherited by a tool-made routine, which runs in Auto at most |

The last two keep a routine from making routines, and keep a page or a file an agent read from
setting up something that runs unattended with no checks. The checks are one pure function,
`problems(routine, others, origin)` in `src/shared/routine.js`, used by the form, the tools and main.

**Phase 3's team budget.** A routine run starts a new chain at depth 0, exactly like a message the
person typed (`teamMessages.started` with no `team`). So a run that messages teammates is held by the
same hop limit, per-request cap, loop rule and hourly budget, and a refusal reaches the run's agent as
a "Not sent:" tool error that shows up in the run's reply. Two changes in `src/main/team-messages.js`:
the origin gains `routine: <run id>`, and ledger entries made in such a chain carry
`source: 'routine'` and the run id, so a held reply still finds its way and phase 8 can count them.
Replies to a run's messages come back into the run's chat as they do for any sender; the run ends when
the turn that handled the last reply ends (phase 3's delegation rule), and the history row's reply is
that turn's text.

## 7. Background mode

### 7.1 What runs where today, and what that decides

- Agent turns run in **main**. `AgentSession` and its provider siblings live in `sessions` in
  `src/main/index.js`, made by `ensureAgent`; the CLIs are main's child processes. Permission cards
  are held in main (`agent.pending`) and answered through `deliverDecision`.
- The **window** owns everything around a turn: the chat list and transcripts in memory, each chat's
  queue (`chats[].queued`, flushed by `flushChat`), starting a teammate's chat (`startTeammate`), the
  ACP instructions preamble (`sendTo`), the teammate tag written when a turn ends (`teammates:tag`),
  pipelines (`src/renderer/ui/shell/pipeline-store.js` drives each stage from the window) and phase 3
  delivery (`onDeliver` in `useAgent.js`, over `createRelay`).
- `conn ask` and the phone show that main can run a turn with no window involved (`ask` in the bridge
  options and `deliverTurn` with `from: 'phone'`), but such a turn has no chat in the window, no queue
  and no teammate preamble, and its text is only on disk.
- Every Conn window is its own process (`openInNewWindow` spawns one), with its own sessions, bridge
  and tray icon. There is no single-instance lock.
- `window-all-closed` quits on Linux and Windows. `before-quit` stops computers (capped at 8 s),
  chats, the bridge and the phone gate. `win.on('closed')` kills the window's terminals and panes.
  A tray icon already exists (`attachTray`: Show Conn, Quit), made with every window.

So a run needs a renderer. This phase keeps the window's renderer alive rather than moving the chat
model into main: **in background mode, closing the window hides it.** The renderer, the chats, the
queues and every phase 3 path keep working unchanged, and a run is started exactly the way a phase 3
message is. Moving runs into main alone would mean a second chat model (queue, preamble, tags,
transcript for drawing) for one feature; phase 7's headless server needs that and is the place to
build it. To keep that door open, the scheduler takes its "start a run" as an injected function
(`start(run)`), which today is the window relay.

Cost of a hidden window: its renderer's memory (a few hundred MB with chats loaded) and its terminals
staying alive. The window is created with `backgroundThrottling: false` so its timers and streaming
(`flushStream` uses `requestAnimationFrame`) do not stall while hidden; the end of a run never depends
on it (3.5). The test plan proves a run in a hidden window under Xvfb without the driver's
`--disable-renderer-backgrounding` doing the work (step 13 checks `document.visibilityState`).

### 7.2 One scheduler

Exactly one process runs scheduled routines: the one holding `routines.lock` in the Conn data dir
(`{ pid, at, url, token, background }`, mode 600; the token rides here because `bridge.json` may name
another window). A process takes it at start and on every tick when the
file is missing or its pid is dead (`alive()` as in `pipelines.js`), by `fs.openSync(file, 'wx')` so
two processes starting together cannot both win. The owner deletes it in `before-quit`. Other windows
show the Schedule page from the files, edit routines (merged writes, section 9) and Run now in their
own window, but never start scheduled runs. When the owner quits, the next window's tick takes over
within 30 seconds; occurrences in between are handled by the rule in 3.1.

### 7.3 The setting and what it changes

Settings › This computer › Startup gets a card group, Routines:
- "Keep running in the background": "Closing the window leaves Conn running, so routines still
  happen. Quit from the tray or Conn's menu." (switch, `[data-slot=routines-background]`,
  `settings.routines.background`, default per open question 2).
- "Start with your computer": "Conn starts hidden when you sign in." (switch,
  `[data-slot=routines-login]`, `settings.routines.openAtLogin`, default off; only shown while
  background is on).
- "Tell me when a routine finishes" (switch, default off).

With background on, in the process that holds the scheduler:
- **Close hides.** `win.on('close')` prevents the close and hides the window unless Conn is quitting
  (a `quitting` flag set in `before-quit`). The window buttons, Alt+F4 and the window manager all go
  through it. A window without the scheduler closes and quits as today.
- **What keeps running:** main, the hidden renderer, the scheduler, any running turns and their
  CLIs, terminals, the bridge (so `conn` commands and other windows' Boards still reach it), the phone
  link, and the teammates' computers, which still go to sleep after `computers.idleMinutes` by their
  own sweep in `computers.js`.
- **The tray** (`attachTray`) gains: "Show Conn", "Schedule" (shows the window on the page), a
  disabled line "Next: Morning report, Mon 9:00", "Pause routines" (a check item), and "Quit Conn".
  Its tooltip says "Conn · next routine Mon 9:00". As built, every window keeps the tray icon it has
  always made (with this menu), so Hide to tray works in any window; see section 13.
- **Coming back.** Launching Conn again from the desktop shows the hidden window: at start, before a
  window is made, a process with no folder on its command line (no `CONN_CWD`, no path argument) that
  finds a live `routines.lock` with `background: true` posts `/focus` to that owner's bridge (`url`
  and token from the lock file) and exits. `conn open <folder>`
  already reaches it through `/focus`, whose handler (`focusWindow`) shows a hidden window.
- **Quitting fully:** the app menu's Quit Conn (`win:action` `quit`), the tray's Quit Conn, and a new
  `conn quit` (a `/quit` bridge route behind the normal token). All three set `quitting` and go
  through `before-quit`, which stops computers and chats as today. A run going at that moment is
  marked failed ("Conn quit during the run") by the stale-owner rule.
- **The indicator.** On Linux a tray icon needs a StatusNotifier host: KDE, Cinnamon, Xfce and Ubuntu's
  GNOME show it; plain GNOME without the AppIndicator extension shows nothing, and Electron cannot
  tell. So the tray is not the only sign: the Schedule page header and the Settings row say Conn runs
  in the background, the first close notifies (section 2), and `conn quit` and relaunch-to-show work
  without a tray.

### 7.4 Start at login

- **Windows:** `app.setLoginItemSettings({ openAtLogin, args: ['--background'] })`.
- **Linux:** Electron's login item API does nothing there, so Conn writes
  `$XDG_CONFIG_HOME/autostart/conn.desktop` (`~/.config/autostart` by default) with
  `Exec="<path>" --background` (`$APPIMAGE` for an AppImage, else `process.execPath`, plus
  `--no-sandbox` when this process was started with it, as `openInNewWindow` does), and removes it
  when the switch goes off. With the switch on, the file is rewritten at every start, so a moved
  AppImage keeps working.
- **`--background`** starts Conn with the window created hidden (`show: false`) and the tray up, and
  takes the scheduler. The window is shown by the tray, a relaunch or a notification click.
- macOS is not a target here; there `window-all-closed` already keeps the app alive and the login item
  API works, so the same setting would need only the hide-on-close part.

### 7.5 Sleep and clock changes

`powerMonitor` (`suspend`, `resume`, `unlock-screen`) triggers a tick on resume and records the sleep
window for the missed reason. A wall-clock change (the person or NTP sets the clock) is handled by the
same rule: the next tick sees what fell between `lastDue` and now.

## 8. Settings, IPC and debug

- `settings.json`: `routines: { background: <open question 2>, openAtLogin: false, paused: false,
  notifyDone: false }` in `DEFAULTS` (`src/main/settings.js`), normalized like `team`.
- IPC (`window.conn.routines` in `src/preload/index.js`): `routines:list` (routines, upcoming, the
  week's occurrences, `now` from the scheduler's clock), `routines:create`, `routines:update`,
  `routines:remove`, `routines:runNow`, `routines:skip`, `routines:pause`, `routines:history`
  (`{ before, filter }`), `routines:replied`, `routines:taken`, and the events `routines:changed`,
  `routine:deliver` (the relay) and `routines:missed`.
- **The scheduler's clock.** `createRoutines` takes `now()`. In an unpackaged build (when the bridge
  runs with `debug: true`, which is how `drive.mjs` boots), a `POST /debug/clock` route behind the
  existing debug token sets an offset: `?set=<ISO time>`, `?advance=<minutes>`, or `?real=1`. Every
  call runs a tick at once and answers `{ now, started: [run ids], missed: [run ids] }`. The renderer
  draws the Schedule page against the `now` that `routines:list` returns, so the calendar's now line
  and Upcoming follow the fake clock. Nothing else in Conn reads the offset. A packaged build has no
  debug routes, so no clock can be moved there.

## 9. Storage

All in the Conn data dir (`projects.DIR`), kept like `teammates.json` and `team-messages.json`: reads
never throw, a corrupt file is set aside before the first save, writes go to a temp file and are
renamed.

- `routines.json`: `{ routines: [...] }` as in section 1. Several processes can write it (any window
  edits; the owner moves `lastDue`), so a save reads the file first and merges by id: the newer
  `updatedAt` wins for what the person or a tool set, `lastDue` takes the later of the two, a deleted
  id is kept as a tombstone (`{ id, deleted: true, updatedAt }`) for a day so another window's stale
  copy does not bring it back.
- `routine-runs.json`: the ledger. One entry per run, skip or miss: `{ id: 'rr_…', routine, teammate,
  name (at the time), due, manual, late, state, why, chat, session, startedAt, endedAt, reply (first
  2000 characters), pid }`. `state` is `queued`, `running`, `waiting`, `done`, `failed`, `stopped`,
  `skipped` or `missed`. Newest 2000 entries and 90 days. Saves merge by id like the team ledger, and an
  entry left `queued`, `running` or `waiting` by a dead pid becomes `failed` ("Conn closed during the
  run") when read.
- `routines.lock`: section 7.2.
- `team-messages.json`: entries gain optional `source: 'routine'` and `run`.
- Transcripts: nothing new beyond the wrapped prompt, stored as the user's message by every agent.
- `chat-teammates.json`: unchanged; a run's chat is tagged when its first turn ends, like any
  teammate chat.
- `~/.config/autostart/conn.desktop` on Linux while "Start with your computer" is on.

## 10. Implementation by area

### 10.1 Shared

- `src/shared/routine.js`: limits (`LIMITS`), `normalize`, `problems(routine, others, origin)`,
  `compile`, `occurrences`, `next`, `sentence`, `wrapRoutine` / `splitRoutine`, the ledger states. Pure.
- `src/shared/routine-tool.js`: the three tools' `NAME`s, descriptions, `schema(z)`, result and
  refusal texts, `routineTool(name)`, `ROUTES`.

### 10.2 Main

- New `src/main/routines.js`: `createRoutines({ teammates, settings, file, ledgerFile, lockFile, now,
  start, notify })` with `list`, `create`, `update`, `remove`, `runNow`, `skip`, `pause`, `tick`,
  `started({ chat, run })`, `turnEnded`, `waiting(chat, on)`, `replied`, `history`, `ownsLock`,
  `release`, `tool({ chat, name, args, origin })` (the three tools, judged by `problems`), and a pure
  `due(routine, lastDue, now, grace)` the fast check holds.
- New `src/main/background.js`: hide on close, the tray menu (moving `attachTray` out of `index.js`),
  the login item (Windows API, Linux autostart file), `--background` at start, the relaunch handoff.
- `src/main/index.js`:
  - Make `routines` after `teamMessages`; `start(run)` is a relay (`createRelay`, like `teamRelay`)
    sending `routine:deliver`; `notify` is a main-side helper shared with `agent:notify`.
  - `ensureAgent`: in the `message` handler, a `result` on a chat with a routine turn calls
    `routines.turnEnded`; the `permission` handler calls `routines.waiting(chat, true)`, and
    `deliverDecision` calls it with false; `routines: true` and `CONN_ROUTINES=1` for a teammate chat;
    the `invoke` closure routes the three tools to `routines.tool`.
  - One main-side `notify(title, body, { chat, page })` for `agent:notify` and the scheduler, which
    also writes `[conn] notify: <title>` to the log, so a test under Xvfb can see what was shown.
  - `deliverTurn` takes `routine: { id }` from `agent:send` and calls `routines.started` and
    `teamMessages.started({ chat, team: null, routine: id })`.
  - `runBridgeTool` handles the routine routes like `TEAM_ROUTE`.
  - `teammates:remove` deletes the teammate's routines.
  - `createWindow`: `backgroundThrottling: false`, `show: false` under `--background`, the `close`
    handler from `background.js`. `before-quit` sets `quitting`, releases the lock.
  - `app.whenReady`: the relaunch handoff before `createWindow`; `powerMonitor` hooks.
  - The bridge options gain `clock` (debug) and `quit`.
- `src/main/bridge.js`: the routine routes in the `/tool/` allow list, `POST /debug/clock`, `POST /quit`.
- `src/main/modes.js`: the rule in section 4.
- `src/main/settings.js`: `routines` in `DEFAULTS` and `normalize`.
- `src/main/team-messages.js`: `started` takes `routine`; entries get `source` and `run`.
- `src/main/agent.js`: the routine tools in `browserHandlers` when `this.routines`.
- `src/main/providers/acp-session.js`: `OWN_NAME` and `toolOf` take the three names.
- `mcp/server.js`: register the tools under `CONN_ROUTINES`; `cli/conn.js`: `routines`, `routine run`,
  `routine off`, `quit`.

### 10.3 The window

- `src/preload/index.js`: `window.conn.routines`.
- New `src/renderer/ui/shell/routines-store.js`, shaped like `pipeline-store.js`: state, version,
  `subscribeRoutines`, load and refresh on `routines:changed`, and the counts the rail and Board read.
- `src/renderer/ui/useAgent.js`: `onRoutineDeliver`, like phase 3's `onDeliver`: find or make the
  chat (section 3.2) in the background, set its mode, queue `{ id, text, images: [], routine: { id } }`,
  answer `routines.taken`. `sendTo` passes `routine` with `agent:send`. After a routine turn settles,
  `routines.replied`. `unqueue` of a routine item tells main (the run becomes `stopped`, "Taken out of
  the queue").
- New `src/renderer/ui/components/schedule-page.jsx` (header, week calendar, Upcoming, Routines,
  History) and `routine-dialog.jsx`.
- `src/renderer/ui/shell/SpacesRail.jsx`: the Schedule button and its counts.
  `src/renderer/ui/App.jsx`: the page, `UserRow`'s routine split and `RoutineLine`, the tool lines.
  `src/renderer/ui/components/meta-line.jsx`: `RoutineLine`.
- `src/renderer/ui/shell/TeammatePanel.jsx`: the Routines section in Activity.
- `src/renderer/ui/shell/Rail.jsx`: the "Routine: Morning report" preview.
- `src/renderer/ui/shell/board-store.js` and `src/renderer/ui/lib/board.js`: the Routine chip and line.
- `src/renderer/ui/components/settings-panel.jsx`: Startup's Routines group.
- `src/renderer/ui/shell/Palette.jsx`, `src/shared/keybindings.js`: Open schedule, New routine,
  Pause routines.
- `src/renderer/ui/components/teammate-editor.jsx`: the delete confirm names the routines that go.
- `src/renderer/ui/lib/turn-fold.js`, `runs.js`, `src/shared/tool-summary.js`: the routine tools.

## 11. Test plan

Build first (`npx vite build`), then drive the app with `.claude/skills/verify/drive.mjs`, as
`.claude/skills/verify/SKILL.md` describes. No repro scripts. The pure parts (grammar, `compile`,
`occurrences` across DST in four zones, `sentence`, `problems`, `due` with the grace, the merge of two
processes' `routines.json`, the stale-run rule, lock taking) are held by `scripts/routines-check.mjs`,
beside `scripts/team-messages-check.mjs`; that is a build check, not the proof.

The scheduler's clock is moved with the debug route, never by waiting. Below, `d` is
`node .claude/skills/verify/drive.mjs`, `S` the session path `boot` printed, and `clock <query>` is

```
curl -s -X POST -H "x-conn-token: <token in S/home/.conn/bridge.json>" \
  -H "x-conn-debug-token: <the hex after 'debug token for /debug/*:' in S/app.log>" \
  "<url in S/home/.conn/bridge.json>/debug/clock?<query>"
```

typed out in full each time (shell variables do not survive between calls). Times below are New York
time; `boot` passes its environment on, so `TZ` sets the zone. Take a `shot` at each check (light and
dark, 1280 and 1920 wide for the final set) and look at it.

1. **Boot and a teammate.** `TZ=America/New_York d boot --claude --xvfb`; `d click --session S Later`
   if the update toast is up. Make Ada (role Analyst) as phase 3's step 1 does: shop folder, Ask mode.
   `clock set=2026-12-07T08:50:00-05:00`. Check: the rail has a Schedule button.
2. **Create from the Profile.** In Ada's chat open Profile; in Activity `d click --session S "New
   routine"`. Fill `css=#routine-name` "Morning report", `css=#routine-prompt` `say: Two orders came
   in.`, click Weekdays, set the time chip to 9:00, leave New chat each time and Ada's mode, then
   `d click --session S "Create routine"`. Check: the section lists "Weekdays at 9:00 · next Mon
   9:00" with its switch on; `S/home/.conn/routines.json` has one routine with `lastDue` near 08:50.
3. **The Schedule page.** `d click --session S "Schedule: routines and their runs"`. Check: five
   blocks at 9:00, Monday to Friday, in Ada's colour; the now line sits just above Monday's 9:00;
   Upcoming starts "Mon 9:00 Morning report"; the header says routines run only while Conn is open.
4. **A run at its time.** `d click --session S Chats`, stay in a plain shop chat. `clock
   advance=11`. Check: the answer lists one started run; the screen did not move; a chat "Morning
   report · Mon 7 Dec" appears under Ada and its row ran; opened, it shows the `RoutineLine`
   (`[data-routine-run]`, "Routine · Morning report · Mon 9:00") and the reply "Two orders came in.",
   with no toast for its end; History has a done row ("ran 1 min late") with the reply; Monday's block
   has the done mark; `routine-runs.json` says `done`.
5. **Run now.** In Routines, `⋯` on Morning report, Run now. Check: a second chat runs; the history
   row says "Run now"; `lastDue` did not move.
6. **A run that needs the person, and a skip.** Edit the routine (⋯, Edit), set the prompt to
   `bash: printf hi > routine.txt`, Save, Run now. Check: Ada's row is amber and listed under
   `css=[data-filter=needs]`; the Board's Needs you lane has the card with the Routine chip and
   "Morning report · started"; the Schedule icon shows an amber 1; History says "Waiting for you";
   `test -e S/shop/routine.txt` fails. Now `clock set=2026-12-08T09:00:30-05:00`. Check: Tuesday's
   run is skipped, "the last run was still waiting on you". Open the run's chat, `d click --session S
   Allow`. Check: the file exists and the run is done.
7. **Keep one chat, every few hours.** New routine from the page: Ada, "Standup", prompt `say:
   Standup noted.`, Every few hours, every 2 from 10:00 to 14:00, Keep one chat. `clock
   set=2026-12-08T10:00:30-05:00`, then `clock advance=120`. Check: both runs are in one chat, two
   `RoutineLine`s, one list row; the second preamble (read in the transcript) names the last run.
8. **The person is in the kept chat.** Open the Standup chat and send `wait 20 ;; say: Busy.`; at once
   `clock set=2026-12-08T14:00:30-05:00`. Check: History shows Standup "Waiting for the chat to be
   free"; once the person's turn ends, the run goes and is done.
9. **Missed while asleep.** `clock set=2026-12-10T11:00:00-05:00` (two days on). Check: nothing
   started (no new chats); History has folded rows "Missed 2 runs (Wed 9:00, Thu 9:00)" for Morning
   report and "Missed 4 runs" for Standup, reason "Conn was not running"; the Schedule icon has the info
   dot, gone once the page is opened; `S/app.log` has exactly one `[conn] notify:` line about missed
   runs. Run now on the Morning
   report row: one run, not two.
10. **DST.** New routine "Night check", daily at 2:30, prompt `say: Checked.`. `clock
    set=2027-03-14T01:55:00-05:00`, then `clock advance=70` (now 04:05 EDT). Check: one run, due
    `2027-03-14T03:00-04:00`; the calendar's Sunday block for that week sits at 3:00. `clock
    set=2027-11-07T01:20:00-04:00`, `clock advance=15`, `clock advance=60`. Check: one run at the
    first 1:30, none at the second.
11. **The tools.** In Ada's chat type `tool mcp__preview__create_routine {"name":"Inbox
    sweep","prompt":"say: Inbox clear.","schedule":{"repeat":"daily","at":["17:30"]}}` and Enter.
    Check: an Ask card naming "Inbox sweep, daily at 17:30"; `d click --session S Allow`; the chat
    shows "Routine created · Inbox sweep · Daily at 17:30" and the page lists it. Then `tool
    mcp__preview__create_routine {"name":"Twice","prompt":"say: x","schedule":{"repeat":"daily","at":["09:00","09:30"]}}`:
    a failed line, "at least an hour apart". Then `tool mcp__preview__list_routines {}`: four lines.
    Then set Morning report's prompt to `tool mcp__preview__create_routine
    {"name":"Spawn","prompt":"say: x","schedule":{"repeat":"daily","at":["12:00"]}}` and Run now:
    the run's call fails with "only the person can set up or change routines", and no "Spawn" exists.
12. **The terminal and the team budget.** `d key --session S Ctrl+Shift+T`, `conn routines Ada`
    (or `node <checkout>/cli/conn.js routines Ada`): the four routines print. Make Milo (role Lead).
    Set Inbox sweep's prompt to `tool mcp__preview__message_teammate {"to":"Milo","text":"say:
    noted"}` and Run now. Check: Milo's chat gets "Message from Ada", the reply comes back into the
    run's chat, the run is done only after it, and `team-messages.json`'s entry has `source:
    "routine"`.
13. **Background mode.** `d js --session S "window.connChat.settings('startup')"`, switch on
    `css=[data-slot=routines-background]` and `css=[data-slot=routines-login]`. Check:
    `S/home/.config/autostart/conn.desktop` exists with `--background` in `Exec`. Click the sheet's
    `Close`. Check: the instance is still running (`d js --session S --main
    "electron.BrowserWindow.getAllWindows().map((w) => w.isVisible())"` is `[false]`) and `S/app.log`
    has the first-close `[conn] notify:` line. `clock set=2026-12-10T17:30:30-05:00`. Check: `routine-runs.json` gets a
    done Inbox sweep run, and `d js --session S "document.visibilityState"` was `visible` throughout.
    Then `HOME=S/home node <checkout>/cli/conn.js open S/shop`. Check: the window is visible again and
    the page lists the run. Switch background off, `Close`: the instance exits (`d sessions` shows no
    process), and `routines.lock` is gone. `d stop --session S` cleans up.
14. **Turn off, pause, delete.** (On a fresh boot, or before step 13.) Switch Standup off: Upcoming
    shows it greyed "Paused" and a due time passes with nothing recorded. Pause routines from the
    palette (`Ctrl+K`, "Pause routines"): a due time is recorded skipped, "routines were paused", with
    no notification. Delete Ada from her editor: the confirm names her routines, and
    `routines.json` has none of hers after it.

Not driven: two windows racing for `routines.lock` (the fast check holds the `wx` rule), start at login
for real, the tray menu (no StatusNotifier host under Xvfb), Windows. Each is named in the PR.

`d stop --session S` at the end and after any failed attempt.

## 12. Decisions

The owner settled these on 2026-12-06.

1. **Unattended mode:** each routine has its own mode, defaulting to the teammate's. A card waits for
   the person with no timeout (amber, Needs you, a notification), and later runs of that routine are
   skipped while it waits. Full bypass only when the person picks it in the form.
2. **Background mode:** off at install, offered where it matters (the first routine's save and the
   Schedule page header: "Routines run only while Conn is open", with "Keep running in the
   background"). Start at login stays off until turned on. In addition, the window controls get a
   separate **Hide to tray** icon button beside Minimize, Maximize and Close. It hides the window to
   Conn's tray icon whatever the background setting says, so Close keeps quitting for people who
   have not turned background mode on, and hiding is always one click away. A hidden window comes
   back from the tray, a relaunch or a notification click, and routines keep running while it is
   hidden. Where no tray host exists (plain GNOME), the button still hides and the relaunch brings
   the window back; its tooltip says so.
3. **Chats:** a new chat per run by default, with "Keep one chat" per routine.
4. **Missed runs:** no automatic catch-up. A run up to 10 minutes late still runs; older ones are
   reported as missed with Run now.

## 13. As built

Where the build differs from the text above, and why (2026-12-06):

- **Hide to tray** is an icon button (lucide `ArrowDownToDot`) first in the window controls at the
  sheet's top right, and in the computer viewer's header beside Minimize. It sends `win:action`
  `hide`, which hides the window whatever the background setting says; the window buttons' corner
  grew to 134px (`--winctl`). Its native `title` says how to get back with or without a tray.
- **The tray** stays one per window, as before this phase, each with the full menu (Show Conn,
  Schedule, Next, Pause routines, Quit Conn). Limiting it to the scheduler's process would leave a
  window hidden with Hide to tray in another process with no icon to bring it back.
- **The lock file** carries the bridge token beside the url (mode 600, like `bridge.json`), so the
  relaunch handoff reaches the scheduler's own window.
- **Missed runs** are recorded per due time as specified, but at most the newest 100 per routine per
  look, so a machine off for a month does not write thousands of rows; History folds them anyway.
- **The routines sentence** ("When the person wants something done regularly, set it up with
  create_routine.") is its own note beside the team note (`routinesNote` in
  `src/shared/routine-tool.js`), on the same channels, so a teammate alone on its team gets it.
- **A run's mode** is set on the chat when its message leaves the queue, not when it is handed over,
  so a turn of the person's already running in a kept chat keeps the mode it started in.
- **Chat titles** come from the block: `<conn-routine>` also carries `at` (when it was sent, for Run
  now) and `keep="1"`, and `chatTitle` names a run's chat from them, so a chat reopened from disk is
  named the same ("Morning report · Mon 7 Dec", or "Morning report" for a kept chat).
- **A queued run** is tied to its chat's turns only once its message is sent (`started`), so the end
  of a person's turn ahead of it in a kept chat cannot end it. A queued run shows in the composer's
  queue as "Routine · Morning report"; taking it out stops the run.
- **Cards that wait with no timeout** are the sessions' own (every agent's permission requests and
  questions). A browser or computer step asked about over the bridge keeps its existing 5 minute
  limit. A card's notification is the existing one ("Ada needs your permission"); it does not name
  the routine.
- **Settings are per process**, as they were: Pause routines and the background switch flipped in a
  window that does not hold the scheduler reach the scheduler on its next start, not at once.
- **Codex in Ask mode** reaches the routine tools through the conn MCP server; whether it shows a card
  before `create_routine` depends on codex asking for MCP tool approval. Claude and the ACP agents
  ask through `decide()` as specified. Not driven.
- **`conn routine on <name>`** exists beside `run` and `off`.
- **Times in words** on the page, the tools and the tray use 24-hour `9:00` (`when` and `soon` in
  `src/shared/routine.js`); the dialog's time chips are native time inputs in the person's locale.
- **The delete confirm** that names a teammate's routines is the rail's (`ConfirmRemoveTeammate` in
  `Rail.jsx`), which is where deleting a teammate is asked about.
