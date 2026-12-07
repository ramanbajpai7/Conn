# Teammates: Conn as a local, self-hosted team of AI agents

This is the long-run plan. Read it first in any new chat about teammates, then the spec for the
phase in progress (`specs/`). Update the **Status** table and the phase notes at the end of every PR,
so the next chat starts from the truth.

## Where we are going

Conn should feel like a hosted "AI team" product: agents you keep as contacts, each with a computer
it works on, that talk to each other, run on a schedule and remember things. Unlike hosted products,
it runs on your own machine or your own server, and works with the agent CLIs you already have
(Claude, Codex, Copilot, Cursor, Grok, OpenCode).

What the reference products taught us (studied 2026-12; never copy their code, assets or copy):

| Idea | Seen in | Conn's take |
| --- | --- | --- |
| Agents as messenger contacts | Grok Bot, OpenBot, Rakazo | Teammates in the rail (phase 1) |
| A bot computer you watch and take over | Grok Bot (shared cloud VM, noVNC, "Watching / Take control"), Rakazo (Docker) | Local Docker desktop (phase 2), your own server later (phase 7) |
| Bots message each other, a chief of staff hands out work | Grok Bot | Phase 3 |
| Routines on a schedule with a calendar and upcoming runs | Grok Bot, OpenBot | Phase 4 |
| Memories saved after turns, skills learned | OpenBot | Phase 5 |
| Connected apps, vault, approval rules | Grok Bot, OpenBot | Phase 6 |
| Voice, phone, inbound triggers, usage by source | Grok Bot | Phase 8 |
| Run trace with replay, backup models | OpenBot | Phase 9 |

Licences: Rakazo is Apache-2.0 (borrowing with attribution is fine). OpenBot is PolyForm
Noncommercial: read for ideas only, never copy code. Grok Bot is proprietary: ideas only.

## Status

| Phase | What | State | Where |
| --- | --- | --- | --- |
| 1 | Messenger UI and saved teammates | Merged (PR #103, 2026-12-05) | `specs/01-messenger.md` |
| 2 | Each teammate's computer, with the hosted feel | Merged (PR #105, 2026-12-05) | `specs/02-computer.md`, `specs/02b-computer-feel.md`, `specs/02-review-findings.md` |
| 3 | Teammates message each other | Merged (PR #115, 2026-12-06) | `specs/03-messaging.md` |
| 4 | Routines and the schedule | Merged (PR #116, 2026-12-06) | `specs/04-routines.md` |
| 5 | Memory and skills | Merged (PR #117, 2026-12-06) | `specs/05-memory.md` |
| 5b | Recall: full history kept, searched locally, sessions kept small | Merged (PR #118, 2026-12-06) | `specs/05b-recall.md`, `research/` |
| 6 | Conn skills: Conn's own skill library, used by teammates instead of each CLI's | Merged (PR #120, 2026-12-06) | `specs/06-conn-skills.md` |
| 6b | UI pass: lessons from the Grok Bot and OpenBot tours | Pass 1 merged (PR #119); Pass 2 (Home) merged (PR #121); Pass 3 (Profile) merged (PR #123); teammate bots merged (PR #124); first-run setup merged (PR #125, #126, #127) | `docs/plans/ui-pass/` |
| 6c | Teammate messenger: plain messages, action cards, project work handed to project sessions | Merged (PR #122) | `specs/07-messenger.md` |
| 7 | Conn apps, vault and approval rules: GitHub and Gmail first, one app at a time | In progress: vault (PR #132), Marketplace UI (PR #133), GitHub read-only (PR #134), Gmail read-only (PR #189), browser sign-in code (PR #191); approval rules and shared connections open (#139, #140) | `specs/13-gmail.md` |
| 8 | Bot mode: teammates use only Conn's tools, apps and skills, not the CLI's own | Not started | |
| 9 | Marketplace: Conn apps, skills, plugins and bot templates | In progress: teammate marketplace with 19 templates by category, a bot designer that adds teammates, template routines (2026-12-07) | `src/shared/teammate-templates.js` |
| 10 | Watchers: Conn checks sources itself at no usage cost and wakes a teammate on change | Later | |
| 11 | Reach me beyond the desktop: phone push, then other channels | Later, to discuss | |
| 12 | API-key providers: OpenRouter and others | Later, plan only | |
| 13 | Self-hosted on a VPS: computers, routines and teammates running 24/7 | Later | |
| 14 | Voice, run trace, backup models | Later | |

Phase order is a recommendation.

**Released in Conn 0.25.0 (2026-12-07):** phases 1 to 6c, routines, first-run setup, the vault and the GitHub and Gmail apps, without packaged browser sign-in (#196). Release pass and decisions: #192.

**After 0.25.0 (2026-12-07):** the lead adds teammates itself with `create_teammate` (lead only, turns the person started only, Ask shows a card, Plan refuses, eight an hour). OpenCode's own `question` tool is denied, because over ACP it ended the turn as cancelled with the questions unseen. A turn an ACP agent ends early now names that agent, not Claude. Code: `src/shared/hire-tool.js`, `src/main/hire.js`.

**Teammates hand all project changes to project sessions (2026-12-07):** a teammate whose own folder is a git repo has that repo as a project (`projectsOf` in `src/main/index.js`). While project work is on, a teammate's chat may not write in its projects' folders: Claude's canUseTool, the ACP permission handler and codex's approvals refuse such writes (`src/shared/project-guard.js`). To make sure every edit reaches that check, Claude runs Auto and Full bypass as Ask, an ACP agent in Full bypass is started as Ask, and codex runs read-only inside a project. Shell commands are not parsed. The work line is now a live card (`work-line.jsx`, `lib/work-progress.js`) showing the current step and clock, the steps so far, and on finishing the files changed with View changes. The session's cards are relayed whole into the teammate's chat (Always, questions with their choices). The list beside the chat shows teammates or projects, picked by two icons in the left rail (Teammates is the default); its All and Needs you tabs are gone.

**Teammates work in a folder of their own (2026-12-07, PR #210):** a new teammate's folder is `~/Conn/<name>`, made on save, never the project that happens to be open, and one added with `create_teammate` without a folder gets its own too instead of the lead's. The folder is what its computer mounts at `/workspace/<slug>`, so what a bot saves "on its computer" stays out of the person's repos (Doc Yolk's daily CSV had landed in this repo). A repo is reached only through the teammate's **Projects**, which hands the work to a project session as above; the implicit project from a folder that is a git repo (`projectsOf`) now only applies to teammates someone pointed at a repo on purpose. Existing teammates keep their folder until edited. Code: `teammate-editor.jsx` (the `OWN` folder), `src/main/hire.js`, `ownFolder` in `src/main/onboarding.js`.

**Teammate marketplace (2026-12-07):** the Marketplace opens on Teammates: 19 templates by category with search, a featured bot designer, and a sheet per template (its job, what it won't do, first asks, routines, and everything it is told). Every template is built to one bar taken from pstack: one job, one voice, anti-jobs said out loud, work checked against the real thing, nothing that sends or deletes without a yes; code templates add smallest change and root-cause fixes. A teammate with `hires` (the bot designer) may use `create_teammate` as the lead can. Adding a template also starts its routines unless switched off. The first-run gallery keeps the six starters.

**Direction set by the owner on 2026-12-06.** Teammates are bots: they work on their own while the
laptop is on (routines now, watchers later), and later on a VPS around the clock. The agent CLIs and
subscriptions the person connects (Claude, Codex, OpenCode, Grok, Copilot, later OpenRouter) are only
the model: send something, get something back. Everything else a bot uses (apps such as GitHub and
Gmail, skills, plugins, and ready-made bots) comes from Conn's own marketplace, never from what each
CLI has installed. Apps are added one at a time. The name stays "teammates" for now.

Paused on 2026-12-05 for the full redesign in `docs/plans/redesign/plan.md`. Phases 3 and on are built
on the new shell once it has landed.

## Phase 1: messenger UI and teammates (done)

Teammates are saved (`src/main/teammates.js`, `teammates.json` in the Conn data dir) with name,
colour, provider, model, mode, effort, folder and instructions. The rail lists them first, chats
render as messenger bubbles with each turn's tool rows folded into one line, and instructions reach
each agent through its native channel (Claude system-prompt append, Codex developer instructions,
an escaped first-message preamble for ACP agents).

## Phase 2: the teammate's computer (done, PR #105)

A Linux desktop in Docker (`computer/`), shown with noVNC, driven by `computer_*` tools, behind
Conn's permission modes. Round 2 makes it feel finished: a real desktop with a dock, one shared
computer for the team by default (with an input lock), a teammate side panel with a Computer card,
a large viewer with "Watching | Take control", a Library of what the teammate made, and instructions
that make the computer the teammate's workplace.

Done when: every review finding is fixed, the checks and real-Docker repros pass, a separate
verifier signs off, and the PR shows screenshots of the desktop, side panel, viewer and Library.

Notes from the round-2 implementer (2026-12-05):
- Main: `src/main/computers.js` has both modes (`settings.computers.mode`, `shared` by default:
  `conn-computer-shared`, a folder per teammate at `/workspace/<slug>`, an input lock), `settle()`
  for Computer off and deletes, `busy()` for quit, `sweepOrphans()` by the `conn.owner` label.
- Permissions: computer Always stays in memory (`computerGrant` in `src/shared/computer-tools.js`:
  per tool, and per exact command for `computer_exec`); ACP calls count as conn's only by name
  (`ownTool`/`permissionOf` in `providers/acp-session.js`), never by title.
- Renderer: `TeammatePanel.jsx` (a `teammate` tab that leads the strip), `ComputerViewer.jsx`,
  `computer-screen.jsx`, the Library, and Settings' Computer section.
- Image: tint2 dock, a wallpaper made at build time (`usr/local/lib/conn/wallpaper.py`),
  xfce4-terminal, Inter.
- Open: `conn-computer-shared` is one name per machine, so a test run and a real Conn in shared
  mode would share it; repros run in `each` mode or skip when it exists. Copilot's title-only
  permission requests are matched to their row by call id; if a Copilot build asks before it
  sends the row, its conn calls get a card instead of passing straight to the bridge.

Notes from the lead at PR time (2026-12-05):
- The second verifier was stopped part way at the person's request (speed). Its permission probe,
  `scripts/computer-verify2-perm-check.mjs`, found one hole: an ACP host tool that *titles* itself
  `mcp__conn__computer_exec` was auto-allowed in Ask. Fixed in d58b528: Ask now shows the ACP card
  for any claimed conn call, and approving it gives the bridge a one-shot 30 s pass for that chat
  and tool (`bridgePasses` in `src/main/index.js`), so a real call is still asked about once.
- Proven on the tip: the full fast suite (48 scripts), `computers-check` 56, the probe 50.
  `computer-ui-repro` 63 and `teammates-repro` 31 passed on 9d0284d (the final UI code).
  `computer-repro` (real Docker) 11/11, `teammates-stress-repro`, `fold-perm-repro` and
  `computer-verify-states-repro` passed earlier in the branch and were not rerun after the last
  commits.
- Not driven end to end: the Library's Open, Reveal and Delete, and the Settings mode switch.
  `computer-verify-states-repro` still reports "person-has-control refusal shown in transcript"
  as false (the refusal is folded into one transcript row).
- Working rule from here on: build with fast checks only, then run the repros, real Docker,
  verifier and screenshots in one batch before the PR.

Hand check after merge (2026-12-05, real Docker, driven in the app on a throwaway HOME):
- Passed: Library Open (a download is copied out and opened), Reveal, and Delete with its confirm
  (the file leaves the computer's Downloads; a screenshot leaves disk). The Settings switch from
  shared to each asks first, puts the shared computer to sleep, and the next step starts the
  teammate's own. Control stays with the person after the viewer is collapsed.
- Fixed after that check (PR on `fix/computer-step-status`, tested by driving the app):
  - A refused or busy step and a command that exits non-zero now fail the call, so the row
    says "failed" and shows the reason (the output still goes back with it).
  - Deleting a download also removes the copy Open made on this machine.
  - The computer makes `~/Downloads` at start, so saving there works on a fresh home.
- Left as designed: the Library lists screenshots and `~/Downloads` only; files in `/workspace`
  are the teammate's folder on this machine and show in Files.

## Phase 3: teammates message each other

- A `message_teammate {to, text}` tool on every path (in-process, MCP, ACP), so one teammate can ask
  another for work. The receiver's chat gets the message as a turn, labelled with the sender.
- In both chats, a quiet centred line: "Messaged Dex", "Message from Sana". Click jumps to the other
  chat.
- A teammate can be marked **lead** (chief of staff). Its instructions say to plan and hand out work;
  others report back to it.
- Guard rails: a hop limit and a per-hour budget for bot-to-bot turns, loop detection (A and B
  pinging each other), and approvals stay with the person: a teammate never approves another's
  permission card. Approval cards carry a "yes" that only acts in the chat it belongs to.
- Optional later: group channels (several teammates in one thread).

Notes from the implementer (2026-12-06, branch `feat/teammates-p3-messaging`):
- One definition, `src/shared/team-message.js` (name, schema, limits, the `<conn-message>` block,
  result and refusal texts, `teamInstructions`). Main's `src/main/team-messages.js` holds `judge()`
  (pure), the ledger (`team-messages.json`), turn origins, held replies and pauses; the window owns
  delivery (`onDeliver` in `useAgent.js`) and reports turn ends (`team.turnEnded`).
- Paths: Claude in process (`agent.js`, `team: true` from `ensureAgent`), the bridge route
  `message_teammate` for codex, the ACP agents and a terminal (`mcp/server.js`, `conn message`).
  `decide()` refuses it in Plan and allows it elsewhere; ACP counts it as Conn's only by its
  server-qualified name.
- Approvals: `settleBridge` checks the card's chat; `deliverDecision` resolves a phone's `h:` name
  first, then answers only that chat's cards.
- Fast check: `scripts/team-messages-check.mjs` (27). `browser-cost-check` now measures the MCP
  list without `message_teammate`, which a shell-started server also lists.
- Not done: the phone shows a teammate's message as its raw `<conn-message>` block (Export to
  Markdown heads it "Message from Milo"); a reply whose sender chat is gone goes to the sender's
  newest chat, not the old session.

## Phase 4: routines and the schedule

- A routine: teammate, prompt, schedule (cron-like: daily, weekdays, weekly, at times), on/off.
  Created from the teammate panel ("Create a routine") or by asking the teammate.
- A Schedule page: week calendar and "Upcoming runs", plus run history with results.
- Runs start a new chat (or continue a set one) and land in the Board's "Needs you" lane when they
  need the person.
- Runs need Conn alive: a background mode (tray or a user service) that keeps the scheduler and
  computers running after the window closes, with a setting and a clear indicator. Missed runs while
  the machine was off are reported, not silently replayed.

Notes from the implementer (2026-12-06, branch `feat/teammates-p4-routines`):
- Shared: `src/shared/routine.js` (grammar, `compile`, `occurrences`/`next` with Intl and the DST
  rules, `sentence`, `problems`, `due`, `mergeRoutines`, the `<conn-routine>` block, `routineTitle`,
  `foldHistory`) and `src/shared/routine-tool.js` (the three tools, texts, `routinesNote`).
- Main: `src/main/routines.js` (files, lock, tick every 30 s, the 3-at-once queue, run start through
  `start()` = a relay to the window, end on the session's `result`, waiting on cards, failures turning
  a routine off, the tools, the debug clock), `src/main/background.js` (hide on close in the
  scheduler's process with background on, Hide to tray, the tray menu, `--background`, the Linux
  autostart file and Windows login item, the relaunch handoff). `index.js` wires them, `notifyMain`
  logs `[conn] notify: <title>`, the bridge has `POST /quit` and `POST /debug/clock` (unpackaged).
- Window: `routines-store.js`, `schedule-page.jsx`, `routine-dialog.jsx`, `onDeliver`/`onEnded` in
  `useAgent.js`, the Schedule space, the Profile's Routines section, `RoutineLine`, the tool lines,
  the Board's Routine chip, Settings › Startup › Routines, the palette's Open schedule / New
  routine / Pause routines, and Hide to tray in the window controls.
- Fast check: `scripts/routines-check.mjs` (27). Deviations from the spec are in its section 13.

## Phase 5: memory and skills

- Per-teammate memories: short facts saved after turns (by a cheap review pass every N turns or on
  request), shown as a "Memory: N saved" chip under the turn, listed and editable in the teammate
  editor, with a cap per teammate.
- Memories are injected through the same instruction channels as phase 1.
- Skills: a teammate can save a repeatable procedure as a skill file in its folder and reuse it;
  the editor lists them.

Notes from the implementer (2026-12-06, branch `feat/teammates-p5-memory`):
- Shared: `src/shared/memory.js` (limits, `problems` with `looksSecret` and near duplicates, the
  `<conn-memory>` block, `reviewTurns`/`reviewPrompt`/`parseReview`, `mergeMemories`, `sourceLine`) and
  `src/shared/memory-tool.js` (remember, update_memory, list_memories, save_skill, read_skill; texts,
  `memoryNote`, `skillsNote`, the skill checks and file).
- Main: `src/main/memory.js` (memories.json, 600, merged writes, tombstones with `was`, Undo by action,
  the tools), `src/main/memory-review.js` (count, 20 s idle, queue of 10, the Claude, codex and ACP
  runners), `src/main/teammate-skills.js` (`~/.conn/teammates/<id>/skills`, a local plugin for
  Claude). `index.js` wires the notes into every channel, the bridge routes, `conn memories`, IPC.
- Window: `memory-store.js`, `MemoryLine`, the Profile's Memory and Skills sections, the skill dialog,
  the editor's Memory row, Settings › Teammates › Memory, Customize's Teammates source, the palette's
  Review this chat for memories and Open Ada's memory, the rail's delete confirm.
- Stand-in: `review.txt`, `review model=` in `api.log`, `system.log`. Fast check:
  `scripts/memory-check.mjs` (25). Deviations are in the spec's section 13.

## Phase 5b: recall

Notes from the implementer (2026-12-06, branch `feat/teammates-p5b-recall`):
- Shared: `recall-record.js` (the record, `createTurn`, `normalizeTurn`, `recordsFromItems`,
  `chunksOf`, `filesOf`), `recall-text.js` (tokenizer, BM25, RRF, recency, spread, snippets,
  masking), `recall-tool.js` (search_history, read_history, work), `context-policy.js`, `usage.js`;
  `memory.js` version 2 (tiers, dates, open work, `migrate`, `memoryDelta`, review v2),
  `handoff.js` `buildRollover`, `chat-segments.js` `rolled`.
- Main: `recall/` (`mirror.js` the tap, backfill and repair; `segments.js` the index; `worker.js`
  and `embedder.js` the forked worker with the fake embedder; `recall.js` the lock, search, read and
  status), `file-lock.js`, `context-watch.js`, `session-size.js`, `memory.js` v2,
  `memory-review.js` v2 (cursor over the mirror, plan skip, cleanupPeriodDays), the tools on every
  path (`agent.js`, `mcp/server.js`, the bridge, `conn history`, `modes.js`, ACP `OWN_NAME`).
- Window: `recall-store.js`, `KeptChat.jsx`, the Profile's History and Memory v2, Settings' Recall
  group, Keep history, the seam lines, the meter's next step and Session size, By teammate.
- Fast checks: `scripts/recall-check.mjs` (21, runs `recall-session-check.mjs`, 18);
  `scripts/recall-bench.mjs` measured the heavy case (spec section 15). Deviations are in the
  spec's section 15.
- Not done yet: driving it in the app (spec section 14), the real model download and a paraphrase
  on the real model, and whether an SDK-started Claude sweeps transcripts.

## Phase 6: Conn skills

Notes from the implementer (2026-12-06, branch `feat/conn-skills-build`), built to the spec as
amended by its section 14 (no built-ins; a teammate's own skills saved directly in every mode but
Plan; deleting a teammate deletes the skills it made; teammates only):
- Shared: `conn-skill.js` (limits, names, checks with secret lines, `skillsIndex`, `given`,
  `resolve` with per-teammate aliases, `mergeLibrary`, `mergeUsage`), `skill-file.js` (SKILL.md
  read with `js-yaml` JSON_SCHEMA and written; kept and removed keys), `skill-tool.js` (list_skills,
  read_skill, save_skill; texts, `savedOf`, `proposalOf`, `toolsNote`). `memory-tool.js` lost the
  skill tools; `memory.js` lost the skills note.
- Main: `skills/` (`library.js` the folder-is-truth library with versions, proposals, notices,
  Undo and the tools; `store.js` the lock and atomic writes; `folder.js` the walk, hash and path
  checks; `usage.js` with the mirror backfill; `migrate.js` from phase 5 with a backup;
  `plugin-view.js` the per-teammate Claude plugin; `import.js` scan and apply). `index.js` wires the
  note, plugin, tools on every path (`agent.js`, `mcp/server.js`, the bridge, `conn skills`),
  `modes.decide`, ACP `OWN_NAME`, the delta lines and the `/<skill>` rewrite in `deliverTurn`, IPC.
- Window: `skills-store.js`, Customize › Skills with Conn / CLI tabs (`conn-skills.jsx`,
  `skill-editor.jsx`, `skill-import-dialog.jsx`, Copy to Conn), `SkillLine`,
  `skill-proposal-card.jsx`, the Profile's Skills and `skill-assign.jsx`, the editor's Skills row,
  the rail's delete confirm, Settings › Teammates › Skills, the `/` menu's Conn skills, the palette.
- Stand-in: `request.log` (tools, last user message, reminders). Fast check:
  `scripts/skills-check.mjs` (28); `browser-cost-check --static` measures the skills' cost.
  Deviations are in the spec's section 15.
- Not done yet: driving it in the app (spec section 13).

## Phase 6c: the teammate messenger

Notes from the implementer (2026-12-06, branch `feat/teammate-messenger`), built to
`specs/07-messenger.md` with the owner's decisions in its sections 14 and 15:
- Shared: `conn-block.js` (the `<conn-…>` block shape), `action-tool.js` (`ask_person`, its
  checks, the `<conn-answer>` block, the messenger note), `work-tool.js` (start, status and stop
  project work, `<conn-work-task>` and `<conn-work>`, the projects note). `teammate.js` keeps a
  teammate's `projects`; `chat-title.js` names a work chat by its task.
- Main: `actions.js` (the cards ledger, answers relayed into the chat), `delegations.js` (the work
  ledger: queue, per-bot and hourly limits, follow-ups, stop, reports with only the files a
  successful write changed, owed reports retried, and work a reload stopped taken up again in its
  own session), `chat-delegations.js` (which saved chat a teammate started). Wired in `index.js`,
  `agent.js`, `mcp/server.js`, the bridge, `modes.decide` (start and stop refused in Plan), ACP
  `OWN_NAME`, `conn work`, and Settings (`work`, `messenger`).
- Window: `lib/messenger.js` (rows, presence, plain asks), `ActionCard`, `WorkLine`, the typing
  bubble, the Steps sheet, the messenger branch of `Items` with the bot's own permission cards and
  the relayed project asks, the answer, task and report rows, Back to Ada, the pill's presence and
  "for Ada"; the composer footer and next steps hidden there. `actions-store.js`, `work-store.js`;
  teammate status reads cards, work and presence; Home answers cards and project asks in place and
  shows the work on the card; the rail badges delegated chats and counts cards in Needs you; the
  editor's Projects section; Settings › Teammates › Messenger and project work.
- Driven in the app through spec section 13, steps 1 to 16 (evidence in
  `/tmp/verify-evidence/6c/`, not committed).
- Not done: chat export lines, palette entries, the Session size item in the chat's overflow
  menu, `scripts/messenger-check.mjs`, and the Profile's Work section. Not driven: codex and ACP
  agents, the phone, two windows.

## Phase 6: apps, vault and approval rules

- Connect apps per teammate: a catalogue of MCP servers (GitHub, Google, Slack, Notion and so on),
  with sign-in flows where possible, and which teammate may use which.
- Vault: logins and secrets in the OS keychain (`safeStorage`), handed to the computer's browser or
  tools only when used, never put in prompts or logs.
- Approval rules: "Always ask" and "Allow without asking" lists on top of the permission modes, per
  app tool.

## Phase 7: self-hosted

- Computers on a Docker host you own: `DOCKER_HOST=ssh://user@host` or a docker context, websockify
  reached through an SSH tunnel, never a public port. Folders can't be bind-mounted remotely, so
  `/workspace` becomes a volume kept in sync (git or rsync), with a clear indicator.
- A headless Conn server mode on that host so routines and teammates keep working when your laptop
  is closed; the desktop app and the phone companion connect to it.

## Phase 8: reach

- Voice chat with a teammate (speech in and out), building on dictation.
- The phone companion lists teammates, shows their computers and approves cards.
- Inbound triggers: email, webhooks, mentions on social accounts, each mapped to a teammate.
- Usage page: by you, routines and teammate-to-teammate, per teammate.

## Phase 9: polish

- A run trace per turn (duration, tokens, tool calls, errors, step timeline with replay).
- Backup models per teammate when one is unavailable.

## How we work (every phase)

- One spec per PR in `specs/`, written before code. Features go through a PR; release chores and
  site updates go straight to main.
- One subagent implements, a different one verifies; the lead routes findings and opens the PR.
- App runs only through the harness: throwaway HOME and CONN_CWD under /tmp, Xvfb, stub ACP agents.
  Never the real `~/.conn` or real accounts.
- Docker: only objects labelled `app=conn` that the run made, removed by exact name; never prune.
- House style: prose comments that explain why, sentence-case copy without "please",
  "successfully" or "!", existing shadcn components and tokens, light and dark themes.
- At the end of each PR: update the Status table and the phase notes here.

## Starting a new chat

1. Read this file, then the spec for the phase in progress.
2. Check the branch: `git log --oneline origin/main..<branch>` and the open PRs.
3. Subagent ids do not carry over between chats; start a fresh implementer with the spec and the
   branch, and tell it what the last report said (keep that in the phase notes above).
