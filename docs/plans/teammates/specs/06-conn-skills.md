# Conn skills: Conn's own skill library, used by teammates: spec (phase 6)

Goal: Conn has one skill library of its own, in its data dir, and teammates use it whatever CLI
they run on. A skill is the open `SKILL.md` format the CLIs already read: a folder with front matter
(`name`, `description`), steps in Markdown and optional files. Conn ships no skills of its own yet
(decision 1): the `builtin` provenance stays in the format for a later phase. The person makes,
imports, edits, duplicates, exports, switches off and deletes skills in Customize › Skills › Conn,
and picks which teammates get each one. A teammate saves and changes its own skills directly, in
every mode except Plan, and each save is shown under the turn with Undo (decision 2). A change to a
skill it does not own is a suggestion the person reviews on a card and can edit before saving.
Every skill keeps its versions and a record of who used it and when. Phase 5's private skills move
into the library, each still owned by the teammate that made it.

This phase builds the library and points teammates at it. They are told about their skills the same
way on every CLI: a short index (name and one line each), with the body read on demand through
`read_skill`, or loaded natively by Claude as a local plugin. The CLI's own skills (`.claude/skills`,
`~/.claude/skills`, plugins) are still there for now, listed apart as the CLI's. Phase 8 (bot mode)
switches them off for teammates, so a teammate then has only Conn's skills. This phase makes sure
nothing in that switch needs a new skill path.

Read first: `docs/plans/teammates/plan.md` (the owner's direction of 2026-12-06: teammates are bots,
the CLIs are only the model, everything else comes from Conn), `specs/05-memory.md` section 6 and
section 13 (the teammate-private skills this replaces), `specs/05b-recall.md` (the mirror that
usage is backfilled from, and the delta channel). Built on the redesigned shell
(`docs/plans/redesign/plan.md`): Customize's left nav, the Profile's Library, the decision-card
style and the centred meta lines.

The open format is the Agent Skills `SKILL.md` that Claude Code, Codex and others read. Conn
writes nothing into it that another reader would misread (section 1.2).

## Non-goals

- **Bot mode.** Teammates still see the CLI's own skills in this phase. Turning those off is phase 8.
  This phase only makes sure the library is enough to switch to (section 8).
- **The marketplace.** No browsing, publishing, ratings or downloads. Provenance already has a
  `marketplace` value and the store keeps a source URL and hash, so phase 9 adds a source, not a
  new format.
- **Apps.** A skill can say it needs an app (`gmail`, `github`). Conn shows that and tells the
  teammate. Connecting apps is phase 7 (section 6).
- **Conn skills in plain project chats.** Only teammates use the library in this phase. Project
  chats keep the CLI's skills and the `/` menu they have today (decision 4; revisit with bot mode).
- **Built-in skills.** Deferred (decision 1). Section 4 says how they would work; nothing of it is
  built yet beyond the `builtin` source and the reserved `conn-` names.
- **Running a skill's scripts on every CLI.** A skill can carry files and `read_skill` can read
  them. Running a script is left to whatever the CLI can do from the path. Claude can, because the
  folder is its plugin. An ACP agent's file tools stay inside the project. Where scripts run in bot
  mode (most likely the teammate's computer) is phase 8's call.
- **The review pass writing skills.** It still only proposes memories (phase 5's non-goal stands).
  A skill is always a `save_skill` call or the person's own work.
- **Skills that grant tools.** A skill never changes a mode, approves a card or allows a tool.
  Conn removes the front matter keys that would let a CLI do that (section 10).
- **Sharing the library between machines.** Export and import are the way across, until phase 13.

## 1. What a Conn skill is

### 1.1 The folder

```
~/.conn/skills/daily-digest/
  SKILL.md            front matter + steps
  template.md         optional files, read with read_skill { name, file }
  examples/good.md
```

The folder name is the skill's name. `SKILL.md` is required. Anything else is the skill's files:
text files the steps refer to (templates, examples, checklists, reference notes) and, for whoever
can run them, scripts. Nothing Conn keeps about a skill is in its folder (section 1.3). The folder
stays clean, so exporting it gives the same skill anywhere, and a CLI that loads it sees only the
skill.

### 1.2 `SKILL.md`

```
---
name: daily-digest
description: Use when asked for a digest of the day's work, or when a routine asks for one.
metadata:
  conn-apps: ""
---

1. Call search_history for today's chats …
```

- Keys Conn keeps, the open format's own: `name`, `description`, `license`, `compatibility`,
  `metadata` (a map of strings), and `argument-hint` (shown in the `/` menu). Conn's own field goes
  under `metadata`, as the format asks: `conn-apps` is a space-separated list of app ids the skill
  needs (section 6). Import also accepts a top-level `apps:` and moves it under `metadata`.
- **Every other key is removed** when Conn writes the file (save, import, edit), and the person is
  told which keys were removed and why. That includes `allowed-tools`, `hooks`, `model`, `context`,
  `agent` and `disable-model-invocation`. Claude reads `allowed-tools` as permission to run those
  tools while the skill is active, which would let a skill get round the chat's mode. The others
  change how Claude runs the skill in ways only Claude has, which phase 8 would then lose.
- `name`: 2 to 64 characters, lowercase letters, digits and hyphens, starting with a letter, no
  double or trailing hyphen, the same as the folder. Names starting `conn-` are reserved for
  built-ins (none ship yet; the reservation keeps the names free). The open format's own rule is 1
  to 64 characters, so anything Conn accepts is valid there too.
- `description`: one line, 10 to 1,024 characters (the format's limit). A teammate's `save_skill`
  keeps phase 5's 300, since its descriptions go in an index. Best begun "Use when".
- Body: 1 to 20,000 characters. Phase 5's limit was 8,000, which some imported skills go over.
  The body is only read on demand, so the larger limit costs nothing until a skill is used.
- Front matter is parsed with `js-yaml` (already a dependency) in `JSON_SCHEMA` mode, with no custom
  tags. It is written back the same way as phase 5's `skillFile`: plain scalars where safe, JSON
  strings otherwise.

### 1.3 What Conn keeps about it: `skills.json`

`~/.conn/skills.json`, kept like `memories.json`: reads never throw, a corrupt file is set aside,
writes go through a temp file and a rename, mode 600. Several windows can write it, so every write
holds `file-lock.js`'s lock, reads the file first and merges per skill, and the newer `updatedAt`
wins.

```json
{
  "v": 1,
  "skills": {
    "daily-digest": {
      "source": "builtin",            // builtin | teammate | person | imported | marketplace
      "owner": null,                  // a teammate id for source teammate, else null
      "createdBy": "conn",            // "conn" | "person" | a teammate id
      "createdAt": 0, "updatedAt": 0,
      "updatedBy": "person",
      "version": 3,                   // +1 on every saved change to SKILL.md or a file
      "hash": "sha256 of the folder", // to see edits made by hand outside Conn
      "enabled": true,
      "assign": { "all": true, "except": [] },   // or { "all": false, "only": ["tm_…"] }
      "builtin": { "shipped": "1.2.0", "hash": "…" },     // builtins only (section 4.2)
      "imported": { "from": "/path/or/file", "at": 0 },   // imported only
      "aliases": ["old-name", { "name": "weekly-report", "teammate": "tm_…" }],
                                      // old names that still resolve; one with a teammate
                                      // resolves only (and first) for that teammate
      "log": [{ "v": 3, "by": "tm_…", "at": 0, "why": "…", "from": "tm_…" }],
                                      // who made each version kept, and from whose suggestion
      "found": true                   // a folder copied in by hand, not yet saved in Conn
    }
  },
  "proposals": [ … ],                 // section 5.2
  "deleted": { "name": { "at": 0, "was": { … } } },      // a day, for Undo
  "undone": { "weekly-report@4": 0 }, // the "Skill saved" lines whose Undo was used
  "notices": [{ "id": "…", "chat": "…", "text": "- skill …", "at": 0, "sent": false }],
                                      // lines owed to a chat's next message (5.2)
  "dismissed": []                     // built-ins the person deleted (4.2), for later
}
```

Writes hold `skills.lock` (a `wx` file, as `file-lock.js` makes it) for the read, change and write.
Under the lock nobody else wrote in between, so the changed copy is written as it is; a lock that
cannot be had in 1.5 seconds (a process hung holding it) is not waited out, and that write merges
with the file instead (`mergeLibrary`). `skill-usage.json` shares the lock.

- **The folder is what exists.** A skill folder with no entry, such as one the person copied into
  `~/.conn/skills` by hand, is listed as source `person`, assigned to nobody, with a "Found in the
  folder" note. An entry with no folder is dropped on the next write. A folder whose hash no longer
  matches was edited by hand: Conn takes it as a new version by the person and rereads the front
  matter, removing keys as in 1.2.
- **Version history**: `~/.conn/skill-versions/<name>/<version>.md` keeps each `SKILL.md`, the
  current one included (so a hand edit or an Undo can always reach the one before), the current and
  the last 20 earlier per skill. Other files are not versioned: only the steps change often, and the cost of
  copying a folder of examples on every save is not worth it. The editor's Versions list shows
  version, who, when, and View / Restore (Restore saves a new version).

### 1.4 Provenance

| Source | Made by | Default assignment | Can a teammate change it directly |
| --- | --- | --- | --- |
| `builtin` | Shipped with Conn, seeded into the library (later: decision 1) | All teammates | No, it suggests (5.2) |
| `teammate` | A teammate's `save_skill`; `owner` is that teammate | Its owner only | Its owner, in every mode but Plan (5.1) |
| `person` | The person, in the editor or by hand in the folder | Chosen in the editor, All teammates by default; a folder found by hand: nobody | No, it suggests |
| `imported` | The person, from a folder, a `SKILL.md` or the CLI's skills | **Nobody** until the person assigns it (section 10) | No, it suggests |
| `marketplace` | Phase 9 | Phase 9 | No |

Owner and source can change. A person who edits a teammate's skill becomes `updatedBy`, and the
owner stays. **Make it mine** in the menu turns any skill into `person`, which means teammates can
only suggest changes to it from then on. Duplicating a skill makes a `person` copy whatever the
source.

## 2. Assignment

### 2.1 Who gets which skill

A skill is assigned to all teammates, with exceptions (`{ all: true, except }`), or to the ones
picked (`{ all: false, only }`). A teammate is **given** a skill when the skill is enabled, assigned
to it, and Conn skills are on (section 9). A new teammate gets every enabled skill marked All
teammates. That is the whole "defaults for new teammates" rule, with no separate list to keep.

Assignment can be set from either side, and both write the skill's `assign`:
- From the skill: the editor's **Teammates** box (All teammates switch, then a checkbox per
  teammate with its face), and **Assign…** in a row's menu.
- From the teammate: the Profile's Skills section and the editor's Skills row both open the same
  picker, a list of the whole library with a checkbox each, grouped Built in / Made by <name> /
  Yours / Imported.

Deleting a teammate takes it out of every `only` and `except`. What happens to the skills it owns
is in section 11.3.

### 2.2 How a teammate is told

`skillsIndex({ skills, prefix, native, budget })` in `src/shared/conn-skill.js` replaces phase 5's
`skillsNote`. It is read when a session starts and stays fixed for the session, like the rest of
the stable notes (05b section 6.1), so prompt caching holds.

```
Your skills, from Conn's library. Before doing one of these, read it with read_skill and follow it:
- daily-digest: Use when asked for a digest of the day's work, or when a routine asks for one.
- weekly-report: Use when the person asks for the weekly sales report. (yours)
- triage-inbox: Use when asked to sort messages into reply, delegate, read later. (needs gmail: not connected)
3 more are not listed; list_skills finds them.
When you work out a procedure the person will want done the same way again, offer to save it with save_skill.
```

- **Budget**: 2,400 characters (about 600 tokens) for the whole note, at most 30 lines. Each
  description is cut to 140 characters with "…", and read_skill returns the whole thing. Order: the
  skills this teammate used in the last 30 days, most used first, then the ones it owns, newest
  first, then the rest by name. The order is worked out once per session, so it does not churn the
  cache. The rest are counted, never dropped silently.
- `(yours)` marks a skill the teammate owns, so it knows which ones it may change directly.
- `(needs <app>: not connected)` comes from `conn-apps` (section 6).
- **On Claude, with the native plugin** (2.3): Claude's own Skill tool already lists every loaded
  skill with its description, so the index does not list them again. It says: "Your skills from
  Conn's library are loaded as skills named conn-skills:<name>. Use them with the Skill tool, or
  read one with read_skill. Skills you own: weekly-report." That saves the repeat. Phase 5 listed
  them twice.
- **Cost, measured** by `scripts/browser-cost-check.mjs` (its `--static` part) with six typical
  skills assigned: about 210 tokens for the index on Codex and ACP agents, plus about 470 for the
  three tool definitions as Conn's MCP server lists them and its one tool sentence. On Claude:
  about 60 for the native sentence and about 110 for `read_skill`'s definition (always loaded; the
  other two load on demand), plus Claude's own listing, which it counts against its own skill
  budget.
- A skill saved or assigned mid-session is not announced, except by the delta channel when the
  person approves a proposal (5.2). Otherwise the result text says how to read it.

Where the note goes: `ensureAgent` in `src/main/index.js` puts `skillsNoteFor(chat, resume, prefix)`
into `instructions` after the routines note and before the memory note. It is its own part now,
not inside the memory note, so Conn skills work with memory off. ACP agents get it through the
`told` preamble in `useAgent.js`'s `sendTo` (`window.conn.skills.note(teammateId)`), and again in
main's `rollOver` when a chat moves to a fresh session. Conn's MCP server gets only the tool
sentence in `CONN_SKILLS_NOTE` (`toolsNote` in `skill-tool.js`), and `CONN_SKILLS_SAVE=0` leaves
`save_skill` off its list.

### 2.3 Loading, per CLI

- **Claude**: a plugin view per teammate, `~/.conn/teammates/<id>/conn-skills/`, holding
  `.claude-plugin/plugin.json` (name `conn-skills`, version 1.0.0) and `skills/<name>` as a link to
  `~/.conn/skills/<name>` for each skill the teammate is given. It is rebuilt when a session starts
  (a few `readdir`s and links), so it always matches the assignment. The session gets
  `plugins: [{ type: 'local', path, skipMcpDiscovery: true }]` as in phase 5. Links are symlinks on
  Linux and macOS and directory junctions on Windows, which need no admin rights. If linking fails,
  Conn copies the folder and logs the fallback once. The plugin's name is the same for every
  teammate. Each session loads only its own view, and the name never shows outside one session.
- **Codex, Cursor, Grok, Copilot, OpenCode**: the index (2.2) and the tools (section 3) through
  Conn's MCP server, as phase 5. The library is outside the project, and an ACP agent's reads stay
  inside it (`#within` in `acp-session.js`), so `read_skill` is how every one of them gets a body.
- **The window** leaves Claude's `conn-skills:` rows (and phase 5's `conn-teammate-…` ones) out of
  the CLI's list in Customize and out of the CLI part of the `/` menu, since the Conn tab lists them.

## 3. The tools

`src/shared/skill-tool.js`, shaped like `memory-tool.js`: `NAMES`, `DESCRIPTIONS`,
`schema(name, z)`, results, refusals, `skillTool(name)` (the same name matcher: `mcp__preview__`,
`mcp__conn__`, `conn-`, `conn_`, bare), `ROUTES`. `save_skill` and `read_skill` move here from
`memory-tool.js`, and `memoryTool` stops matching them. The tools are offered in a teammate's chat,
on every path (in process, MCP, bridge), while Conn skills are on, whatever the memory setting.

| Tool | Input | Does |
| --- | --- | --- |
| `list_skills` | `{ query? }` | The skills you are given: name, one line, `yours`, needed apps. Up to 50, filtered by words |
| `read_skill` | `{ name, file? }` | A skill's `SKILL.md`, with a list of its files, or one file of it (text, up to 100 KB) |
| `save_skill` | `{ name, description, body, replace?, why? }` | Saves a new skill, or a change to one, directly or as a proposal (section 5) |

Descriptions, as the agent reads them:
- `list_skills`: "List the skills from Conn's library you are given. Pass query to search them."
- `read_skill`: "Read one of your skills by name, to follow its steps. Pass file to read one of
  the files it lists."
- `save_skill`: "Save a procedure you worked out as a skill, or improve one of your skills: a name,
  one line on when to use it, and the steps. Say in why what you changed and why. The person may
  review it first."

`read_skill` returns `SKILL.md` as written, then `Files: template.md, examples/good.md` and, for
Claude and Codex, which can read outside the project, `Folder: <path>`. `file` is a path relative
to the skill folder and cannot leave it: no `..`, links are resolved and checked again, and binary
files are refused.

| Case | Text the agent sees |
| --- | --- |
| Saved, new (any mode but Plan) | `Saved the skill "weekly-report" (v1, yours). From your next chat it is listed in your skills; read it with read_skill when you need it.` |
| Saved, a change to its own (any mode but Plan) | `Saved v4 of "weekly-report".` |
| A change to one it is given but does not own | `Sent "weekly-report" to the person for review (proposal prop_3f9a0c). It is saved when they approve; carry on without waiting.` |
| Its own, unchanged | `Not saved: "weekly-report" already reads like that; nothing changed.` |
| Name taken by a skill you are not given | `Not saved: Conn's library already has a skill called "weekly-report". Pick another name.` (the result says nothing about what it holds) |
| Yours already, no replace | `Not saved: you already have a skill called "weekly-report". Pass replace: true to change it, and say why.` |
| Bad name / description / too long / empty | phase 5's texts with the limits in 1.2 |
| Reserved name | `Not saved: names starting conn- are kept for Conn's own skills.` |
| Looks like a secret | `Not saved: that looks like a secret (an API key). Skills are sent to the model; keep secrets out of them.` |
| Too many | `Not saved: you own 30 skills, the most a teammate can. Ask the person to delete or take one over.` |
| Proposals full | `Not saved: you have 5 proposals waiting for the person. Wait until they look at them.` |
| Plan | `Not saved: plan mode only reads.` |
| `read_skill`, unknown or not given | `Not saved: you have no skill called "<name>". list_skills shows yours.` |
| `read_skill`, a disabled or unassigned one | the same: a teammate learns nothing about skills it is not given |
| Skills off | `Not saved: Conn skills are off in Conn's settings.` |
| Saving off (on an MCP client that still lists it) | `Not saved: saving skills is off in Conn's settings.` |
| `read_skill` `file` out of the folder, missing, binary, too big | `Not saved: a file is named by its path inside the skill folder, such as template.md.` / `… has no file "x".` / `… is not a text file.` / `… is 120 KB; read_skill returns files up to 100 KB.` |

A name that matches an alias (a migrated or renamed skill) resolves to the skill's current name,
and the result says `("old-name" is now "new-name")`.

**Permission** (`decide()` in `modes.js`): `list_skills` and `read_skill` are allowed in every
mode, Plan included. `save_skill` is allowed in Ask, Auto and Full bypass and refused in Plan. It
asks for no CLI permission card: it writes Conn's library, never the project, and a save is shown
with Undo (decision 2), while a change to a skill the teammate does not own files a proposal, which
is Conn's own card (5.2). A card is never two cards. `acp-session.js`'s `OWN_NAME` adds `list_skills`.
`turn-fold.js`, `runs.js` and `tool-summary.js` label them "List skills", "Read skill <name>" and
"Save skill <name>", drawn as ordinary rows. A saved or proposed skill also draws a meta line
(section 5).

## 4. Built-in skills (deferred)

Not built in this phase (decision 1). What follows is kept as the design for the phase that adds
them; nothing here is in the code beyond the `builtin` source, `dismissed` in `skills.json` and the
reserved `conn-` names, so adding them needs no change to the format.

### 4.1 The set

Shipped in the repo at `conn-skills/<name>/SKILL.md` (a top-level folder, added to `build.files`,
read by main from the asar). None needs an app to be useful today, and each is written in
tool-neutral words ("search your history with search_history", "add it to your open work with
work"), so it reads the same on every CLI. Each states its output format, which is what makes it
useful for a bot running unattended.

| Name | Use when | Leans on |
| --- | --- | --- |
| `conn-daily-digest` | A routine or the person asks what happened today. A short digest: done, in progress, waiting on the person, tomorrow; links to chats | `search_history`, `work`, routine results in the history |
| `conn-status-report` | A weekly or project status report: green/amber/red, progress against what was planned, risks, decisions needed, next week. Has a `template.md` | `search_history`, `work`, git in its folder if it has one |
| `conn-repo-changes` | Summarise a repository's changes since a date, tag or branch: grouped by area, user-facing changes first, risky ones called out, written for someone who did not follow along | git in the teammate's folder (the CLI's shell) |
| `conn-handoff-brief` | Handing work to another teammate: goal, context, constraints, done-when, where things are; sent with message_teammate and recorded with work | `message_teammate`, `work` |
| `conn-meeting-notes` | Turning a transcript or rough notes into decisions, actions (owner, date), open questions; each action added to open work | `work` |
| `conn-triage-inbox` | Sorting a batch of messages into reply now / delegate / read later / archive, with draft replies. `conn-apps: gmail`. Until Gmail is connected (phase 7) it works on messages pasted in or files in its folder, and says so | `conn-apps: gmail` |

The `conn-` prefix keeps the built-ins apart from anything a person or teammate names. In the UI
they show as "Daily digest" and so on, with a Built in chip. Built-ins are written in Conn's own
words, never adapted from another product's skills.

### 4.2 Seeding and updates

- On start, and when the library is first read in a process, each built-in that is not in the
  library is copied into `~/.conn/skills/<name>/` with `source: builtin` and
  `builtin: { shipped, hash }`. A built-in the person deleted is remembered in `skills.json`
  (`dismissed`) and not seeded again.
- **A Conn update with a newer built-in**: if the library copy's hash still matches the hash last
  shipped, nobody changed it, and it is updated in place as a new version by `conn`. If the person
  changed it, theirs is kept and the row shows **Update available**, which opens a side-by-side diff
  (`diff-view.jsx`) with **Take Conn's** (the person's copy stays in Versions) and **Keep mine**.
- A built-in can be edited, switched off, re-assigned and deleted like any skill. **Reset to
  Conn's** in its menu brings back the shipped version.

## 5. Teammates making and improving skills

### 5.1 Direct saves

A teammate saves directly, with no card, when both of these hold (decision 2, as in phase 5):
- the chat is in **Ask, Auto or Full bypass** (Plan refuses), and
- the skill is **new, or one it owns** (a change to its own needs `replace: true`).

That saves it as a new version and draws a centred line under the turn:
`Skill saved: Weekly report · v4 · Undo`. The line is a `SkillLine` in `meta-line.jsx`, with
`data-skill-line`, `data-state` `saved | undone | proposed | approved | discarded`. Undo puts the
previous version back, or deletes a new skill, as the person. A click on the name opens the editor.

### 5.2 Proposals

A **proposal** is, in every mode but Plan, a change to a skill the teammate is given but does not
own (the person's, an imported one, another teammate's, a built-in later). A skill it is not given
is not its business: the name is refused as taken. Plan refuses.

Phase 5's rule stands for a teammate's own skills (decision 2: no card in Ask). What is new is that
the skills are no longer private: a skill in the library can reach other teammates, so one teammate
cannot rewrite what another follows, nor what the person wrote.

A proposal does not hold the turn. `save_skill` returns at once ("Sent … for review … carry on
without waiting"). Holding a tool call open for a person who may be away for hours would time out
on Codex and the MCP clients, which give a tool call about a minute. It would also freeze a routine
run at 3 a.m. Conn keeps the proposal and shows it:

- **In the chat**, after the turn: a decision card in the redesign's style
  (`[data-skill-proposal=<id>]`). It reads "Ada suggests a change to Refund check" ("Ada wants to
  save a skill" is kept for a `create`, which decision 2 no longer makes), then the name, the one
  line, the why, and a diff against the current version. Buttons: **Save**, **Edit…** (the
  editor, prefilled; saving there approves it with the edits) and **Discard**. Keys shown, as on
  other decision cards.
- **Needs you**: a chat with an open proposal counts as needing the person
  (`chat-attention.js`), so it shows in the rail's Needs you filter and on the Board, like a card.
- **Customize › Skills › Conn**: a **Proposed** pill with a count, and each proposal as a row that
  opens the same card.

On a decision the card turns into the meta line (`Skill saved: Daily digest · v5 · by you, from
Ada's suggestion`, or `Suggestion discarded`). The teammate is told the next time that chat is
sent a message: one line on 05b's delta channel (`<conn-memory-update>`, inside the memory delta
when there is one): "- skill weekly-report: saved by the person (with edits), v5" or "- skill
weekly-report: your suggested change was discarded by the person". It is never told mid-turn. The
lines wait in `skills.json` `notices` until that chat's next message takes them.

Proposals live in `skills.json` `proposals`:
`{ id: "prop_<6 hex>", name, teammate, chat, item, kind: "create" | "change", base: <version>,
draft: { description, body }, why, at, origin, from, state: "open" | "saved" | "discarded",
decidedAt, version?, edited? }`. With decision 2 only `change` is made; `create` stays in the format.
A change whose base version is not current when the person opens it shows "Changed since Ada
suggested this" over a three-way view: what it was, what is there now, what Ada suggests. Saving
then writes Ada's draft as the new version. **Edit…** lets the person merge by hand. At most 5 open
proposals per teammate. Decided ones are kept 30 days.

A turn started by a routine or a teammate's message may propose. The card says where it came from
("from the Daily digest routine").

## 6. Apps a skill needs (ready for phase 7)

`metadata.conn-apps: "gmail github"` names apps by Conn's app ids. This phase has no apps, so:
- The editor shows each as a chip: "Gmail: comes with apps", with a muted style and no action.
- The index adds `(needs gmail: not connected)`, and `read_skill` starts with "This skill expects
  the gmail app, which is not connected. Do what you can without it and say what you could not."
- The skill is still given and still works on what the person pastes. Phase 7 turns the chip into
  Connect and drops the warning for teammates that have the app.
- The picker of known app ids is a fixed list in `conn-skill.js` (`gmail`, `github`, `calendar`,
  `slack`, `notion`, `drive`). An unknown id is kept and shown as unknown, never refused, so a skill
  from elsewhere imports cleanly.

## 7. What the person sees

### 7.1 Customize › Skills

Customize's Skills page gets two tabs at the top (`[data-slot=skills-tabs]`): **Conn** (the
default, `[data-tab=conn]`) and **<CLI> in this folder** (`[data-tab=cli]`, named for the chat's
agent, such as "Claude Code in this folder").

**Conn** (`src/renderer/ui/components/conn-skills.jsx`):
- Header: "Conn skills", with a subtitle such as "9 skills, 8 on. The skills your teammates use,
  whatever agent they run on." On the right: **New skill** (primary) and **Import** (a menu: From a
  folder…, From a SKILL.md…, From <CLI>'s skills…).
- Pills: All, Made by teammates, Yours, Imported, Proposed (when there are any; Built in returns
  with the built-ins). Search matches name, description and body (the body is searched in main, not
  sent whole to the window).
- A row (`[data-conn-skill=<name>]`): the glyph tile, title, `/slug`, a provenance chip (the
  owner's face and name, You, Imported), the faces of who is given it (`All teammates`, or up to 4
  faces then "+2", or "Nobody yet" in amber), a needs-app chip, usage ("Used 12 times · 2 h ago", or
  "Not used yet"), a skill's problem when a hand edit broke it, and the on/off switch. A `⋯` menu:
  Edit, Assign…, Duplicate, Export…, Versions, Open in editor, Show in folder, Make it mine (not on
  the person's own), Delete.
- Empty search: "Nothing matches that." With no built-ins the library starts empty: "No skills yet.
  Make one, import one, or ask a teammate to save one after a job you will want done the same way."
- The footer line: "Conn skills live in Conn's folder and reach the teammates you give them to, on
  any agent. Claude Code's own skills are on the next tab; teammates stop using those in bot mode."

**<CLI> in this folder**: today's list (`Skills` in `catalog-panel.jsx`), unchanged apart from this:
the Teammates source moves to the Conn tab, and each row's menu gains **Copy to Conn**, which
imports the skill (7.3). Its subtitle: "What <CLI> offers in this folder, for project chats."

Opening Customize from the composer's skills button in a **project** chat opens the CLI tab, since
that is what the chat uses. From a teammate's chat, or from the rail, it opens the Conn tab.

### 7.2 The editor

A skill opens as a page inside Customize (`[data-slot=skill-editor]`, `skill-editor.jsx`) with
Back to the list, not as a small dialog. Phase 5's `teammate-skill-dialog.jsx` is retired. The
Profile and the proposal card's Edit… open this page.

- **Left, the skill**: Name (a slug field: typing "Weekly report" suggests `weekly-report`; renaming
  an existing skill keeps the old name as an alias), Description (one line, a counter, the "Use
  when" hint, and a warning past 140 characters that the index will cut it), and the steps with
  **Write | Preview | Split** segments. Write is a monospace `Textarea` with Tab indent. Preview is
  the chat's own Markdown renderer (Streamdown, as in the transcript), so it looks the way a person
  reads it in chat. Below that, **Files**: the list, Add file… (copies in), New file (an empty `.md`
  opened in the same Write/Preview), Rename, Remove. Checks run as you type, with the same messages
  the tool returns (section 3), inline under each field.
- **Right, about it**: **Teammates** (All teammates switch, then the checkboxes), **Needs apps**
  (chips, Add from the fixed list), **On** switch, **Provenance** ("Made by Ada from a chat on 4 Dec",
  with a link to the turn when the mirror has it), **Usage** (the last 10 uses: face, when, "Read",
  "Loaded" or "From a routine", and Open chat; then "Used 31 times by 3 teammates"), **Versions**
  (v5 by you, 2 h ago; v4 by Ada; View opens it read only with a diff to now; Restore).
- **Save** (Ctrl+S) writes a new version. **Discard changes** and Escape ask first if anything
  changed. Changes reach a teammate's next session. The page says "Teammates see changes from
  their next chat."
- New skill: the same page, empty, with Teammates set to All teammates. **Start from** offers a
  blank skill or a copy of any skill.

### 7.3 Import, export, duplicate, delete

- **Import from a folder**: the system's folder picker. The folder must hold `SKILL.md`. A folder
  of skill folders imports each one, with a list to tick before it goes. **From a SKILL.md**:
  imports just that file. **From <CLI>'s skills** (and **Copy to Conn** on a CLI row): copies that
  skill's folder in, recording `imported.from` with the path.
- Every import goes through one review step (`skill-import-dialog.jsx`). It shows each skill's name,
  description and size, any key removed (1.2), any secret-looking line (section 10) with its line
  number, a name clash (offering a new name such as `weekly-report-2`, or Replace for a skill that
  is not a built-in), and "Imported skills are instructions your teammates will follow. Read them
  before you give them to anyone." Imported skills start given to **nobody**, with the editor's
  Teammates box the next step.
- **Export…**: the save dialog picks a parent folder, and Conn writes `<name>/` there, the folder
  as it is with `metadata.version` and `metadata.author` added to `SKILL.md`, so whoever reads it
  elsewhere knows which one it is. (Exporting a `.zip` comes with the marketplace.)
- **Duplicate**: `<name>-copy`, source `person`, the same files, given to the same teammates, off
  until the person turns it on. That way two near-identical skills never both reach a teammate
  unnoticed.
- **Delete**: a confirm naming who is given it ("Ada and Milo stop being told about it from their
  next chat"), then a toast with Undo for 10 seconds. The folder goes to `deleted` in `skills.json`
  for a day (`was` holds the `SKILL.md`; files are moved to `~/.conn/skill-versions/<name>/deleted/`
  for the same day).

### 7.4 The teammate's Profile and editor

- Profile › Library › **Skills** (`[data-slot=teammate-skills]`) lists the skills the teammate is
  given, its own first. Each row has the name, the one line, a chip (Its own, Built in, Yours,
  Imported) and "Used 4 times". The click and the `⋯` menu (Edit, Take away from Ada, Versions,
  Delete for its own) are as before. **Choose skills…** opens the picker (2.1) and **New skill**
  opens the editor given to this teammate. Open proposals from this teammate show at the top. Empty:
  "Ada has no skills yet. Choose some from Conn's library, or ask Ada to save one after a job you
  will want done the same way."
- The teammate editor's Memory row splits off a **Skills** row (`#teammate-skills`): "8 skills ·
  Choose…".

### 7.5 The `/` menu

In a **teammate's** chat, the composer's `/` menu lists the skills it is given first, under a
"Conn skills" heading (source label "Conn"), then the CLI's (until phase 8). Picking one inserts
`/<name>`. When sent, the message goes as:
- Claude: `/conn-skills:<name> <rest>`, Claude's own way of running a plugin skill.
- Everyone else: `Use your skill "<name>" (read it with read_skill first). <rest>`. The transcript
  and the mirror keep what the person typed (`/<name> <rest>`). The rewrite is done in main, in
  `deliverTurn` (`library.slash`), after the mirror has the typed text and beside the use of kind
  `asked`, rather than in the window's `sendTo`: one place for every path a message takes.

Project chats' `/` menu is unchanged.

### 7.6 Elsewhere

- Palette: **New skill**, **Open Conn skills**, **Review skill suggestions** (when there are any).
- Settings › Agents › Teammates gains a **Skills** group (section 9).
- Chat export: a skill line exports as "Skill saved: Weekly report (v4)". A proposal card exports as
  "Ada suggested a skill: weekly-report (saved / discarded / waiting)".
- The phone: the meta line and the proposal as text ("Ada suggests a change to a skill:
  weekly-report. Review it on the desktop."). Reviewing on the phone is later (not built: the phone
  shows the tool row).

## 8. Preparing bot mode (phase 8)

What phase 8 needs from this phase, and has:
- **One source of skills for a teammate**, `given(teammate)`, read the same way on every CLI. In
  bot mode Claude's session is started with no user or project skills (`settingSources` without
  `user`/`project` for skills, or `skillOverrides` off for each of them; phase 8 decides which) and
  keeps only the `conn-skills` plugin view. Codex and the ACP agents keep the index and the tools
  as they are; how their own skills are hidden is phase 8's work. Nothing in the library or the
  tools changes.
- **No CLI-specific skill features**: the keys removed in 1.2 mean no Conn skill depends on Claude
  running it in a special way, so moving a teammate from Claude to Codex loses nothing.
- **Usage from the tool calls**, not from the CLI's skill machinery, so it carries on when the CLI's
  own skills are gone.
- **Copy to Conn** gives the person a way to bring what they rely on in the CLI into the library
  before bot mode takes the CLI's away. Phase 8's switch can offer "Copy the 4 skills Ada used last
  month to Conn first", reading usage of the CLI's skills from the mirror (Claude's `Skill` calls).

## 9. Settings

`settings.json`, `skills` in `DEFAULTS` and `normalize` (`src/main/settings.js`):
`{ on: true, teammatesSave: true }`. In Settings › Agents › Teammates, a **Skills** card group:
- "Teammates use Conn skills" (`[data-slot=skills-on]`). Off: no index, no tools, no plugin view.
  The library stays.
- "Teammates can save and suggest skills" (`[data-slot=skills-save]`). Off: `save_skill` is not
  offered, and `list_skills` and `read_skill` stay.

`teammates.json` gets nothing new. Assignment is on the skills (2.1).

## 10. Guard rails

| Rule | Number | What happens |
| --- | --- | --- |
| Skills in the library | 300 | New skill, import and `save_skill` refused past it |
| Skills a teammate owns | 30 | `save_skill` refused |
| Open proposals per teammate | 5 | `save_skill` refused |
| Name | 2 to 64, `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`, `conn-` reserved | Refused |
| Description | 10 to 1,024 (300 from `save_skill`), one line | Refused |
| Body | 20,000 characters | Refused |
| A skill folder | 1 MB, 40 files, 3 levels deep, no links out of it | Import refused with the reason; an edit by hand is listed with a warning and not given until fixed |
| A file `read_skill` returns | 100 KB, text only | Refused, naming the size |
| Index | 2,400 characters, 30 lines, 140 per description | The rest counted |
| Versions kept | 20 per skill | Oldest dropped |

- **No secrets**: `looksSecret` from `src/shared/memory.js` runs on the description, the body and
  every text file, on every write (tool, editor, import, a hand edit found on read). A teammate is
  refused. The person sees the line and its number and can **Save anyway**: their skill, their call.
  The secret is still never logged, and the import dialog shows the line masked.
- **Front matter keys** removed as in 1.2, and the person is told.
- **Imported skills reach nobody** until assigned, and the import step says plainly they are
  instructions.
- **Prompt injection**: a skill's text cannot do what a message cannot. No skill approves a card,
  changes a mode or grants a tool (1.2 removes `allowed-tools`). A teammate's change to a skill it
  does not own is always a proposal, so one teammate cannot rewrite what another follows. A
  skill's body is wrapped in nothing Conn parses. `escapeClose` runs on index lines, so a
  description cannot close the note's block.
- **Paths**: every name is checked against the pattern before it touches a path. `read_skill`'s
  `file` is resolved, real-pathed and checked to sit inside the skill folder. The plugin view's
  links point only into `~/.conn/skills`.
- **Hand edits** in `~/.conn/skills` are welcome (the folder is the truth). They are checked on the
  next read, and a skill that fails a check is listed with its problem and not given until fixed.

## 11. Storage and migration

### 11.1 On disk

| Path | What |
| --- | --- |
| `~/.conn/skills/<name>/` | The skills (1.1) |
| `~/.conn/skills.json` | What Conn knows about them, proposals, deleted (1.3) |
| `~/.conn/skill-versions/<name>/<n>.md` | Earlier versions (1.3) |
| `~/.conn/skill-usage.json` | Uses (11.2) |
| `~/.conn/teammates/<id>/conn-skills/` | The Claude plugin view (2.3), rebuilt at session start, safe to delete |

### 11.2 Usage

Main records a use when it sees one, in any chat of a teammate, whether or not history is kept:
- `read_skill` answered with a skill's `SKILL.md` (not a file of it): kind `read`.
- A Claude `Skill` tool call whose input names `conn-skills:<name>`, seen in `ensureAgent`'s message
  handler: kind `loaded`.
- A message sent with `/<name>` from the `/` menu: kind `asked`.

`skill-usage.json`: `{ v: 1, uses: { <name>: { count, byTeammate: { tm_…: n }, recent: [{ teammate,
chat, item, at, kind, origin }] } } }`. It keeps the last 50 per skill, written with the same lock
and merge as `skills.json`. `origin` is `person`, `teammate` or `routine`, read off the turn's origin
as `memoryToolCall` does. Open chat jumps to `item` when it is known (the recall mirror's From
link).

**Backfill**: on first start, the recall mirror (`teammates/<id>/history/chats/*.jsonl`) is scanned
once for `tool` records named `read_skill` or Claude's `Skill` with a `conn-teammate-…:` skill.
They are counted, mapped through migration aliases, and the scan is marked done in
`skill-usage.json`. It runs in main, in the library's first read after migration (`usage.backfill`),
not in the recall worker: it is one pass over lines that mention a skill, and the aliases it maps
through are main's.

### 11.3 Migration from phase 5

Phase 5 kept `~/.conn/teammates/<id>/skills/<name>/SKILL.md`, plus `.claude-plugin/plugin.json`
beside it. `migrateTeammateSkills()` in `src/main/skills/migrate.js`:
1. Runs at start and whenever the library is read, if any `teammates/*/skills/` folder exists (a
   `readdir`, so it is cheap and idempotent). It holds the library lock.
2. For each teammate's skill: moves the folder to `~/.conn/skills/<name>/` with `source: teammate`,
   `owner` and `createdBy` the teammate, `assign: { all: false, only: [teammate] }`, version 1, and
   `createdAt` from the file's time. Its front matter is cleaned as in 1.2.
3. A name already in the library (two teammates each made `weekly-report`, or one matches a
   built-in) becomes `<name>-<teammate slug>` (`weekly-report-ada`), with the old name in `aliases`
   resolving only for that teammate, so its old habit of `read_skill weekly-report` still works.
4. Renames `teammates/<id>/skills/` to `teammates/<id>/skills.phase5/`, as a backup, and deletes
   `teammates/<id>/.claude-plugin/`. The backup is removed by a later release, never by this one.
5. Logs `[conn] skills: migrated N skills from M teammates` once.

**Deleting a teammate** deletes the skills it made, as in phase 5 (decision 3): the confirm says how
many ("its 3 skills"), and each goes the way any deleted skill goes (a day in `deleted`). The skills
it was only given stay in the library, and it is taken out of their `only` and `except`. Its open
proposals are discarded, its plugin view is removed, and what is left of its folder in the data dir
(the phase 5 backup) goes with the rest of it.

## 12. Implementation by area

### 12.1 Shared

- New `src/shared/conn-skill.js`: `LIMITS`, `NAME`, `APPS`, `parse(text)` (`js-yaml`, the kept
  keys, removed keys reported), `write({ name, description, body, meta })`, `problems(skill, ctx)`
  (name, reserved, description, body, secrets through `looksSecret`, size), `skillsIndex` (2.2),
  `given(skill, teammate)`, `mergeLibrary` and `mergeUsage` (per-name merges, tombstones),
  `slugify`. Pure.
- New `src/shared/skill-tool.js` (section 3), with `skillTool(name)`, results and refusals.
- `src/shared/memory-tool.js`: `save_skill`, `read_skill`, `skillsNote`, `SKILL_*` move out.
  `memoryTool` matches the three memory tools only. `memoryNote` no longer mentions skills.
- `src/shared/tool-summary.js`: the three labels.

### 12.2 Main

- New `src/main/skills/library.js`: `createLibrary({ dir, file, versions, teammates, settings,
  emit, now })` with `list()`, `get(name)`, `read(name, file?)`, `given(teammate)`, `save(skill, by)`,
  `rename`, `remove`/`undo`, `setEnabled`, `assign(name, assign)`, `assignTeammate(teammate, names)`,
  `versions(name)`, `restore(name, n)`, `duplicate`, `export(name, dest)`, `propose(...)`,
  `decide(id, 'save' | 'discard', edits?)`, `tool({ name, args, ctx })` (the three tools, the rules
  in sections 3 and 5), `note(teammate, { prefix, native })`, and `changed` events. Uses
  `file-lock.js`.
- `src/main/skills/builtins.js`: deferred with the built-ins (decision 1).
- New `src/main/skills/store.js`: the two JSON files' read, atomic write and lock (1.3).
- New `src/main/skills/folder.js`: a skill folder walked within the limits of section 10, its hash,
  `fileIn` (read_skill's path check), copy and move.
- New `src/main/skills/plugin-view.js`: `buildPluginView({ teammate, names })` returning the SDK
  plugin entry or null (2.3), with symlink, junction or copy.
- New `src/main/skills/import.js`: `scan(path)` (a folder, a shelf of them, or a file, with what
  the review shows), `apply(choices)`.
- New `src/main/skills/usage.js`: `record`, `of(name)`, `recentBy(teammate)`, the backfill (11.2).
- New `src/main/skills/migrate.js` (11.3). `src/main/teammate-skills.js` is deleted, and its
  `head`/`bodyOf` move into `conn-skill.js`.
- `src/main/index.js`: make the library after `teammates`. In `ensureAgent`, `skillsNoteFor`
  (2.2), `plugins: [pluginView.build(mate.id)]` for Claude, `CONN_SKILLS=1` and `CONN_SKILLS_NOTE`
  in `bridgeEnv`, the `Skill` use in the message handler, and the delta line after a decision. The
  `invoke` closure routes the skill tools to `library.tool`. `runBridgeTool` takes the routes and
  `skills` for the terminal. `teammates:remove` follows 11.3. IPC: `skills:list`, `skills:get`,
  `skills:save`, `skills:rename`, `skills:remove`, `skills:undo`, `skills:enabled`, `skills:assign`,
  `skills:assignTeammate`, `skills:makeMine`, `skills:versions`, `skills:restore`,
  `skills:duplicate`, `skills:export`, `skills:importScan`, `skills:importApply`, `skills:pickFile`,
  `skills:file`, `skills:open`, `skills:note`, `skills:usage`, `skills:given`, `skills:proposals`,
  `skills:decide`, `skills:search`, and the events `skills:changed` and `skills:proposal`
  (`skills:builtinDiff`, `skills:resetBuiltin` and `skills:reseed` wait for the built-ins). Phase
  5's `skills:teammate`, `skills:all`, `skills:read` go, along with their preload names.
  `deliverTurn` adds the suggestion lines to the delta and rewrites a `/<skill>` message (7.5).
- `src/main/modes.js`: the rule in section 3. `src/main/providers/acp-session.js`: `OWN_NAME` takes
  `list_skills`. `src/main/bridge.js`: the routes and `skills` in the `/tool/` allow list.
- `src/main/agent.js`: the skill tools in `browserHandlers` when `this.skills`, and `alwaysLoad`
  for `read_skill`, so a session with tool search on does not have to go looking for it.
- `src/main/memory.js`: `parts()` drops the skills note. `memory.tool` no longer takes skill tools.
- `src/main/settings.js`: `skills`. `src/main/chat-export.js`: the lines in 7.6.
- `mcp/server.js`: register the three tools under `CONN_SKILLS` (save_skill unless
  `CONN_SKILLS_SAVE=0`) and add `CONN_SKILLS_NOTE`.
  `cli/conn.js`: `conn skills [teammate]` lists the library or what a teammate is given, read only.
- `package.json` `build.files`: unchanged until the built-ins ship (`conn-skills/**/*` then).

### 12.3 The window

- `src/preload/index.js`: `window.conn.skills`.
- New `src/renderer/ui/shell/skills-store.js`: the library, proposals by chat, usage, version and
  subscribe. It replaces the skill parts of `memory-store.js` (`loadSkills`, `loadAllSkills`,
  `skillsOf`, `openSkill`, `removeSkill`, the dialog state).
- New `src/renderer/ui/components/conn-skills.jsx` (7.1), `skill-editor.jsx` (7.2),
  `skill-import-dialog.jsx` (7.3), `skill-assign.jsx` (the picker, 2.1), and
  `skill-proposal-card.jsx` (5.2).
- `catalog-panel.jsx`: the two tabs, the Teammates source removed, Copy to Conn, and the
  `conn-skills:` filter. Where Customize opens (the tab, the skill in the editor) lives in
  `skills-store.js` (`openSkills({ tab, skill, create, teammate, proposal })`, then
  `connChat.customize('skills')`), so `customize-page.jsx` is unchanged.
- `meta-line.jsx`: `SkillLine`. `App.jsx`: draw the line and the proposal card after a turn.
- `TeammatePanel.jsx`: the Skills section (7.4). `teammate-editor.jsx`: the Skills row.
  `teammate-skill-dialog.jsx`: deleted.
- `composer.jsx`, `mention-menu.jsx`: the Conn heading in a teammate's chat (7.5). `useAgent.js`:
  the skills note in `told` for ACP (the `/` rewrite is main's, 7.5).
- `chat-attention.js`: an open proposal needs the person. `Palette.jsx`, `keybindings.js`: the
  three commands. `settings-panel.jsx`: the Skills group. `Rail.jsx`: the delete confirm counts the
  skills the teammate made (decision 3).
- `turn-fold.js`, `runs.js`: the three tools draw as rows.

### 12.4 The stand-in API

`.claude/skills/verify/claude-api.mjs` adds one log so a test can see what Claude loaded. Each
request appends the names of the tools offered (`tools:`), the start of its last user message
(`user:`), and the text of every `<system-reminder>` in that message (`reminder:`), to
`<session>/request.log`, with a `---` line between requests. Claude's skill listing arrives there,
so a test can grep `conn-skills:weekly-report`.

### 12.5 Fast check

`scripts/skills-check.mjs` holds the pure parts. It is a build check, not the proof.
- `parse`/`write` round trips and removed keys, `problems` on each limit and secret shape.
- `skillsIndex` with its budget, order and counts, and the native wording.
- `given` with all/except/only and disabled skills, `mergeLibrary` across two writers with
  tombstones.
- The save and proposal rules for each mode and owner (decision 2), the decisions and the line
  owed to the chat, Undo, migration on a fake data dir (clashes, aliases, the backup, the usage
  backfill), the `read_skill` path checks (`..`, a link out, binary, too big), hand edits and
  folders found by hand, the editor's file changes, duplicate and export, import's review, the
  plugin view, two windows writing one library, deleting a teammate (decision 3), Conn's MCP server
  listing the tools, and the export lines. The built-in update rule waits for the built-ins.
- `browser-cost-check.mjs` measures the index and the tool definitions (`--static` runs only the
  always-on part, with no app booted).

## 13. Test plan

Build first (`npx vite build`), then drive the app with `.claude/skills/verify/drive.mjs` as
`.claude/skills/verify/SKILL.md` describes, on a throwaway HOME with the stand-in Claude. There
are no repro scripts. Below, `d` is `node .claude/skills/verify/drive.mjs` and `S` is the session
path `boot` printed. Take a `shot` at each check and look at it. The final set is in light and dark,
at 1280 and 1920 wide. The steps follow the decisions in section 14: the library starts empty,
and a teammate's own skills are saved directly in Ask too.

1. **Boot, an empty library.** `d boot --claude --xvfb`, then `d click --session S Later` if the
   toast is up. Open Customize (the app menu or the palette's Open Conn skills). Check: Skills
   opens on the Conn tab (`[data-tab=conn][data-state=active]`) with "No skills yet…"; no
   `S/home/.conn/skills.json` yet or one with no skills. Click the "Claude Code in this folder" tab
   (`[data-tab=cli]`): today's list, with no Teammates pill, and each row's `⋯` has Copy to Conn.
2. **New skill in the editor, with preview.** Back on the Conn tab, New skill
   (`[data-slot=skills-new]`). Type the name "Weekly report" (the slug becomes `weekly-report`),
   the description "Use when the person asks for the weekly sales report.", and steps with a
   heading and a list. Click Preview: the steps render as in chat. Save. Check: the folder
   `S/home/.conn/skills/weekly-report/` and a `skills.json` entry with `source: person`, version 1,
   `assign: { all: true }`; the row shows "All teammates" and "Not used yet". Add a `template.md`
   with New file, Save: version 2, `Files` lists it.
3. **A teammate is told, natively.** Make Ada (Analyst, the shop folder, Ask, Claude), as phase 3's
   step 1 does. In her chat send `say: hi`. Check: `S/system.log`'s last block has the one-sentence
   native wording naming `conn-skills:` and no list of skills;
   `S/home/.conn/teammates/<Ada>/conn-skills/skills/weekly-report` is a link into
   `S/home/.conn/skills`; `S/request.log` lists `conn-skills:weekly-report`.
4. **read_skill and usage.** Send `tool mcp__preview__read_skill {"name":"weekly-report"} ;; say:
   ok`. Check: a "Read skill weekly-report" row whose result holds the steps, `Files: template.md`
   and `Folder:`. Then `{"name":"weekly-report","file":"template.md"}`: the template. Then
   `{"name":"weekly-report","file":"../x/SKILL.md"}`: refused. In Customize › Conn the row reads
   "Used 1 time · just now"; the editor's Usage shows Ada, "Read", and Open chat.
5. **Native load and the `/` menu count too.** Send `tool Skill {"skill":"conn-skills:weekly-report"}
   ;; say: ok`: a use of kind "Loaded". Then type `/weekly` in Ada's composer: "Weekly report"
   under Conn skills first. Pick it, type "for March", send. Check: `request.log`'s last `user:`
   line starts `/conn-skills:weekly-report for March`; the transcript shows what was typed; a use
   of kind "Asked".
6. **The index on a non-native agent.** Read the note Codex and the ACP agents would get:
   `d js --session S "window.conn.skills.note('<Ada>', { prefix: 'mcp__conn__', native: false })"`.
   Check: the listed index with `weekly-report` first (used), under 2,400 characters, the save
   sentence last.
7. **Ask: its own skill saved directly, then Undo.** In Ada's chat (Ask), send `tool
   mcp__preview__save_skill {"name":"refund-check","description":"Use when a customer asks whether an
   order can be refunded.","body":"1. Find the order.\n2. Check it is under 30 days.","why":"We did
   this twice today."} ;; say: Saved.` Check: no card; a `[data-skill-line=refund-check]` "Skill
   saved: Refund check · v1 · Undo"; the folder with `source: teammate`, owner Ada, given only to
   Ada. Send the same with step 2 "under 14 days" and `"replace":true`: "· v2"; Versions lists v1
   and v2. Click the v2 line's Undo: the file is back to 30 days (v3 by you) and the line says
   undone.
8. **A change to a skill it does not own is a suggestion.** Switch to Auto. Send `save_skill` for
   `weekly-report` with a changed body, `"replace":true` and a why. Check: the result says "Sent …
   for review"; a `[data-skill-proposal]` card "Ada suggests a change to Weekly report" with a diff;
   the chat shows under Needs you (`css=[data-filter=needs]`); nothing is written. Click **Edit…**,
   change a line, Save. Check: the card turns into "Skill saved: Weekly report · v3 · by you, from
   Ada's suggestion"; `source` stays `person`. Send `say: next`: `S/system.log` holds the
   `<conn-memory-update>` line "- skill weekly-report: saved by the person (with edits), v3".
9. **Discard.** Suggest another change to `weekly-report` and click Discard. Check: "Suggestion
   discarded", the file unchanged, and the next message's update says it was discarded.
10. **Refusals.** Send `save_skill` with `"name":"Bad Name"`; then a body holding
    `sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFF1234567890`; then `"name":"conn-mine"`. Each fails with its
    text from section 3. Switch to Plan and send any `save_skill`: "plan mode only reads". Back to
    Ask.
11. **Assign from the teammate side.** Make Milo. In Milo's Profile › Library › Skills, click
    Choose skills…, untick Weekly report, then Save. Check: `weekly-report` has `assign.except` =
    [Milo]; Milo's new chat plugin view has no link for it; its Customize row shows faces, not "All
    teammates". As Milo, `tool mcp__preview__read_skill {"name":"refund-check"}`: refused as
    unknown, since it is Ada's and not given to Milo; and `save_skill` named `refund-check`:
    "already has a skill called".
12. **Switch off and on.** Turn Weekly report's switch off. Check: Ada's next chat has no link for
    it, and `read_skill` refuses it. Turn it back on.
13. **Import, duplicate, export.** Write a folder by hand: `mkdir -p S/import/greet && printf --
    '---\nname: greet\ndescription: Use when greeting a new customer by email.\nallowed-tools:
    Bash\n---\n\n1. Say hello.\n' > S/import/greet/SKILL.md`. In Customize › Conn: Import › From a
    folder…, and pick `S/import/greet` (`js --main` can stub the dialog's answer, as other tests do
    for pickers). Check: the review step says `allowed-tools` was removed; after import the row says
    Imported and "Nobody yet", and the file has no `allowed-tools`. Then Duplicate: `greet-copy`,
    off. Then Export… to `S/export`: `S/export/greet/SKILL.md` has `metadata.version`.
14. **Copy to Conn from the CLI.** `mkdir -p S/shop/.claude/skills/deploy-notes` with a valid
    `SKILL.md`. On the "Claude Code in this folder" tab, `⋯` › Copy to Conn. Check: the review step,
    then the Conn tab lists it as Imported, with `imported.from` naming the path.
15. **A hand edit.** Append a line to `S/home/.conn/skills/weekly-report/SKILL.md` and add
    `model: opus` to its front matter by hand, then reopen Customize. Check: a new version by you,
    and `model:` is gone from the file.
16. **Migration.** Make the phase-5 layout by hand (migration runs whenever the library is read):
    make Dex, then write `S/home/.conn/teammates/<Ada>/skills/daily-notes/SKILL.md` and the same name
    under Dex, plus `.claude-plugin/plugin.json` beside each. Open Customize. Check: `daily-notes`
    (owner Ada) and `daily-notes-dex` (owner Dex), each given only to its owner; `skills.phase5/`
    backups exist; the old `.claude-plugin` folders are gone. As Dex, `read_skill
    {"name":"daily-notes"}` returns `daily-notes-dex` with the "is now" note.
17. **Delete a teammate.** Delete Dex from the rail. Check: the confirm says "its 1 skill" goes and
    the skills it was only given stay; afterwards `daily-notes-dex` is gone, Weekly report is still
    there and Dex is in no `except`.
18. **Skills off.** Settings › Teammates, `css=[data-slot=skills-on]` off. A new Ada chat: no skills
    sentence in `system.log`, no `conn-skills:` in `request.log`, and `read_skill` refuses. Switch
    it back on; `[data-slot=skills-save]` off: `request.log`'s tools have no `save_skill`.
19. **The terminal.** `Ctrl+Shift+T`, then `conn skills Ada`: Ada's given skills print with
    provenance; `conn skills` lists the library.

Not driven: Codex and the ACP agents (the bridge routes are the same ones the terminal and the fast
check use; the index text is checked in step 6 through IPC), Windows junctions, and a real Claude
model choosing a skill on its own. Each is named in the PR. Run `d stop --session S` at the end and
after any failed attempt.

## 14. Decisions

The owner settled these on 2026-12-06. Where they differ from the sections above, they win; the
build updates those sections to match.

1. **No built-in skills for now.** Conn ships the library, the editor, import/export and assignment,
   but no skills of its own. The "built-ins" section is deferred; the `builtin` provenance stays in
   the format so a later phase can add them.
2. **A teammate saves and changes its own skills directly, as in phase 5**, in every mode except
   Plan, with no card. The person can edit or undo afterwards. A change to a skill the teammate does
   not own is still a proposal for the person.
3. **Deleting a teammate deletes the skills it made**, as in phase 5 (the confirm says how many).
   Skills it was only assigned stay in the library.
4. **Conn skills are for teammates only** for now; plain project chats keep the CLI's own skills and
   `/` menu. Revisit with bot mode (phase 8).

## 15. As built

Notes from the implementer (2026-12-06, branch `feat/conn-skills-build`). The sections above are
amended to match the decisions; this lists where the build differs from the first draft and why.

- **No built-ins** (decision 1): no `conn-skills/` folder, no `builtins.js`, no Update available,
  Reset to Conn's or `skills:reseed`. The `builtin` source, `dismissed` and the reserved `conn-`
  names stay, so a later phase adds them without a format change.
- **Saves and proposals** (decision 2): a teammate's new skill, or a change to one it owns, is saved
  directly in Ask, Auto and Full bypass, with the line and its Undo. Only a change to a skill it is
  given but does not own is a proposal; a skill it is not given is refused as taken. So only
  `kind: "change"` proposals are made, and the card reads "Ada suggests a change to …".
- **Deleting a teammate** (decision 3) deletes the skills it made through the ordinary delete (a
  day in `deleted`), takes it off every other skill, discards its open proposals and removes its
  plugin view and what is left of its data folder.
- **SKILL.md parsing lives in `skill-file.js`**, apart from `conn-skill.js`: the window imports the
  pure rules (slugs, checks, limits) and has no use for a YAML parser, which would add to its bundle.
- **`store.js` and `folder.js`** are two small modules the draft did not name: the lock and atomic
  writes shared by `skills.json` and `skill-usage.json`, and the folder walk, hash and path checks
  shared by the library, import and `read_skill`.
- **The lock**: a write holds `skills.lock` while it reads, changes and writes, so the changed copy
  is written as it is; only when the lock cannot be had (a hung process) does it merge with the file.
  Writing the merge always would bring back what a change removed.
- **Versions keep the current SKILL.md too**, so a hand edit (found by its hash on the next read)
  and an Undo can always reach the version before. Undo of a change writes the version before as a
  new version by the person and marks the line's version undone (`undone`); Undo of a new skill
  deletes it (a day in `deleted`).
- **The `/` rewrite is in main** (`library.slash` in `deliverTurn`), not the window's `sendTo`:
  the mirror is given the typed text first, the use of kind `asked` is recorded in the same place,
  and every path a message takes goes through it.
- **The suggestion lines** wait in `skills.json` `notices` and ride the next message's
  `<conn-memory-update>` block (inside the memory delta when there is one), only for a chat whose
  session is already running (a fresh session's first message keeps its preamble first).
- **The usage backfill runs in main**, in the library's first read, not the recall worker: one pass
  over mirror lines that mention a skill, mapped through main's aliases.
- **Per-teammate aliases resolve first for that teammate**: migration renames Dex's
  `weekly-report` to `weekly-report-dex` because Ada's kept the name, and Dex's `read_skill
  weekly-report` must reach Dex's own, not Ada's.
- **`save_skill` with nothing changed** is refused ("already reads like that") rather than making
  an empty version.
- **The cost** (`browser-cost-check.mjs --static`, a new flag that stops before the app is booted):
  the index for six typical skills is about 210 tokens; the three tool definitions as Conn's MCP
  server lists them, with its sentence, about 470 (the draft guessed 150; recall's three are about
  630 the same way); Claude's native sentence about 60.
- **The editor's file changes** are held until Save and sent as one set of operations (write, copy,
  rename, remove), so Discard changes discards them too and a save is one version.
- **Not done**: the editor's Usage "Open chat" reaches a chat only when it is open in this window;
  Provenance does not link to the turn; "Changed since" shows the change since and the suggestion
  as two diffs, not a three-way view; Start from a copy copies the steps and apps, not the files
  (Duplicate copies files); the phone shows a suggestion as its tool row; Windows junctions are
  written but not tried. Driving it in the app (section 13) is next.
- Fast check: `scripts/skills-check.mjs` (28).
