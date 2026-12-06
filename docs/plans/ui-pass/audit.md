# UI pass: audit (teammates phase 6b)

Date: 2026-12-06. Branch at capture: `feat/conn-skills` (tip `20bded0` plus the working tree), built with
`npx vite build`, driven with `drive.mjs boot --claude --xvfb` on a throwaway HOME at 1440 × 900, dark
then light. Seed: three teammates in `shop` (Ada, lead, blue ring, pinned; Dex, orange bars, pinned;
Sana, violet initials), three routines (weekdays 09:00, Fridays 16:00, daily 13:30), two stand-in
Claude turns in Ada's chat (read, bash, a `remember` call, an edit that raised a permission card).
Docker was not started, so the computer viewer was not reachable; only the "No computer" card is shown.

Screenshots are in `shots/` (Conn's own throwaway data). The reference tours stay private in
`~/Pictures/conn-references/`; below they are cited by tour and image number only (G = Grok Bot tour,
O = OpenBot tour, R = Rakazo). Ideas only: no assets, icons, wording or exact layouts come across.

Note on the stand-in: the literal `\n\n` in Ada's first reply (shots 03, 05, 31) is my script, not a
Conn bug; the stand-in does not unescape `say:` text.

---

## 1. What makes the references feel polished

| Pattern | What they do | Seen in |
| --- | --- | --- |
| **Identity first** | Big shape-and-colour avatars carry every surface; the list reads as faces, then text. The contact's colour tints the whole chat (send button, sent bubble, links). | G 01, G 04, G 11, O 01, O 33 |
| **Quiet density** | Rows ~64px, one bold line plus one grey line, nothing else. No chips stacked in the row; status is a single dot. Copy is short; explanation lives in one grey sentence, never a paragraph. | G 01, O 01, O 09 |
| **One accent per job** | Blue for toggles and unread, green rings for live, amber for "needs you"/warnings, red only for failure. The brand colour is almost absent inside the product. | G 15–17, O 09, O 11, O 15-* |
| **Profile as a dashboard of the bot** | Panel opens on what the bot can do next (Suggested), its computer as a thumbnail with a state word, then voice/model. Settings for the bot are grouped link rows with the value on the right ("Model ›", "Memories 0 saved ›", "Skills 0 assigned ›"). | G 04, G 02, O 18 |
| **Chat as the form** | "Create a routine" and similar actions prefill the composer instead of opening dialogs. | G 22, G 23 |
| **Templates instead of empty** | Empty pages start from a gallery of templates with a tiny visual preview and a one-line promise each, plus a blank option. New-agent page shows suggestion cards. | O 02, O 33, O 12/16 |
| **Marketplace presentation** | Sub-nav (Apps / Agents / Skills), "Your …" first, then "Featured" cards (avatar, Add button, by-line, two-line excerpt, skill count), then categories. Apps: search, category pills, two-column logo rows, Connect vs Connected tick, amber warning on broken ones, "N connected" avatar stack at top. | O 07, O 12, O 16, O 17, G 13 |
| **Schedule** | Day/Week/Month, today outlined, timezone named, "Upcoming runs" with a dot, a human recurrence line, status word and the agent's avatar on the right. Routine editor in a side panel with Active toggle, Test run and run history. | O 30, R routines |
| **Settings structure** | Two scopes (personal vs shared/server) with a single footer row to swap; "This computer" named explicitly; each page 1–3 card groups; policy dropdowns ("Ask every time") instead of many toggles; per-agent override row ("Choose for one agent"). | O 09, O 10-*, O 11, O 15-*, G 15–17 |
| **Usage** | One big number, one thin bar with a reset line, a stacked bar by source or by bot with legend and percentages; breakdown segmented control. | G 19, O 04 |
| **Activity and notifications** | Delegation and memory writes are centred one-line meta rows in the stream; a "NEW" divider marks unread; toasts are top-right with one action; an update banner sits at the foot of the sidebar. | G 01, G 09, O 28, O 18 |
| **Menus** | ~250px cards, icon + label rows, destructive last in red; row context menu with Pin, Mark unread, Rename, Hide, Delete; user menu with a quiet usage line. | G 14, G 24, O 29, O 32 |
| **Motion and polish** | Panels open without layout jumps; computer card expands to full window and back; nothing loops except live state. | G 03, G 06, G 07 |

What Conn already shares with them (from the redesign R1–R7): the spaces rail and floating sheet,
pinned avatar strip, filter tabs, decision cards, centred meta lines ("Memory: 1 saved"), Profile with
Activity/Library, card-group settings, Usage as a page, the week Schedule with Upcoming runs, and the
pane "+" menu. The gap is no longer the layout; it is **colour discipline, density of copy, a home for
the team, and a teammate-centric (not CLI-centric) Customize.**

---

## 2. Conn today, surface by surface

### 2.1 Empty chat and first run — `01-empty-chat-dark.png`, `02-teammate-chat-empty-dark.png`
- First run shows a project chat ("What should change?" with four code chips). Nothing says Conn has
  teammates, routines or a computer; the Teammates section offers a small "New teammate" chip under
  "Agents you talk to by name." (01). There is no welcome, no "connect an agent" step, no sample team.
- "Pick a model" in the composer on first run is the only hint that an agent must be chosen.
- A teammate's empty chat (02) reuses the project empty state: same "What should change?" and code
  suggestions. No avatar, role, what it is good at, its routines or memory. Compare G 04 / O 01 where
  the contact itself is the empty state.

### 2.2 Conversation list — `02`, `04`, `11-list-needs-you-filter-dark.png`, `12-…`
- **Name truncation bug:** the selected/active teammate row shows "A.." / "A..." (03, 04, 31): the name
  shrinks before the role chip, the Lead chip and the time do. The name must never be the thing that
  truncates.
- Each teammate row carries name + role chip + Lead chip + time + preview + status: four kinds of
  ink in 230px. Roles are cut to "Frontend e…", "Release no…".
- Idle teammates' second line is "Claude · default model" (02) — a config fact, not a status. A row
  should say what the teammate last did or is doing, or its next routine.
- Pinned strip shows two faces and leaves the rest of the row empty; with one or two pins the strip
  looks unfinished. Lead has no mark on the face.
- "Lead" chip is a red-orange outline (brand), which reads as an error chip next to amber needs-you.
- "Needs you" filter empty state (11) is a single grey line, vertically adrift.
- The Projects header has two near-identical folder icons with no labels (01).
- "Start a chat" under `shop 0` and the rail-actions "+" overlap in purpose with the "New" menu.

### 2.3 Teammate chat — `03`, `04-needs-you-card-dark.png`, `05`, `31-…-light.png`
- **Overlap bug:** a small outline/overview icon at the transcript's top right sits on top of the
  first user bubble (05 at ~930,73; 31 in light). The floating overview card (03) also crowds the
  right edge of user bubbles at 1440px.
- The recall toast "Conn is downloading its search model (34 MB)" (04) covers the overview and the
  user's bubble mid-turn, and is jargon for a first-time user.
- Tool rows are good, but "done in 0.3s" and the per-file footer (`shop/index.html +1 -1`) are mono,
  low contrast and repeat what the row above said (05).
- Decision card (04) is close to the references; key hints (y / a / n) are tiny and low contrast; the
  amber border plus the amber list ring plus two amber rail badges is a lot of amber for one question.
- Follow-up chips above the composer ("Review the changes for bugs", …) are project/dev chips even in a
  teammate's chat; they don't use the teammate's voice or routines.
- Composer footer (`0% · <$0.01 · compacts at 70%`) is dense mono status; fine for power users,
  noisy for "bots" users.
- In light (31), the idle send button is a pale tint of the teammate colour with low contrast.

### 2.4 Side panel and Profile — `06-side-panel-dark.png`, `08-add-pane-menu-dark.png`, `07-profile-activity-dark.png`, `09-profile-library-dark.png`, `32-profile-activity-light.png`
- Opening the side panel in a teammate chat lands on a browser **New tab** (06), not the Profile; the
  Profile has to be added from the "+" menu (08), where it is listed last after Canvas.
- **Colour inconsistency:** Ada is blue, but the routine toggle in her Profile is brand orange (07,
  32), the Library's "Essential" meter is an orange line (09), the editor's selected mark tile is orange
  (10, 33). `switch.jsx` uses `bg-primary` (= brand); the plan reserves `info` for toggles and the
  teammate colour for anything inside a teammate's context.
- Activity is good (Suggested, Routines, Computer, Recent runs), but the header's "Last 30 days: $0.00"
  is the most prominent fact after the name, and "idle" is plain text instead of a state dot/ring.
- Library (09) is overloaded: Open work, Memory (Essential + Searchable + an explanatory paragraph),
  Skills, History (with another paragraph) and finally the files the Library was meant for. Memory,
  skills and history are the teammate's *brain*, not its *output*; they are hard to find under
  "Library" and very wordy (four sentences of policy per section).
- Memory's search box and "…" sit on the section header line; the "Review is 2 turns behind" line is
  internal state shown as a sentence.
- "No computer" card (07) uses a dashed outline and a long sentence; G 04 shows the same state as a
  thumbnail with a state word.

### 2.5 Teammate editor and New teammate — `10-teammate-editor-dark.png`, `33-…-light.png`, `44-new-teammate-light.png`, `43-new-menu-light.png`
- The dialog is taller than the 900px window: Save and Cancel are below the fold, and the dialog's
  scrollbar sits on the panel behind it.
- Toggles are on the **left** of their labels here, on the right everywhere else (Settings, Profile,
  Schedule).
- Each toggle has a 2–3 line explanation ("Every few turns, Conn asks Claude's smallest model (Haiku,
  at its lowest effort)…") — the right content for a help popover, too much for a form.
- New teammate's Name and Role placeholders are "Ada" / "Frontend", which look like filled values.
- No templates or starting roles (O 33 shows suggestion cards; O 16 ready-made agents), no "what will
  this teammate do first" step, no routine or skill picked at creation.
- Computer defaults on for a new teammate but there is no hint Docker is needed until later.

### 2.6 Schedule — `14-schedule-dark.png`, `35-schedule-light.png`
- Solid: week grid, Upcoming runs, Routines with toggles, History filters.
- Event chips truncate to "Morning t…", "Check the…" and the grid opens scrolled to ~9 AM with the
  first label clipped ("8 AM" cut at the top).
- Dex's colour is orange, the same hue as the "New routine" button and the brand "now" line: an
  orange-teammate collides with the brand (see 3.1).
- Toggles are brand orange again; Upcoming rows have a "…" on each row but no status word ("Active")
  or human recurrence line (O 30 has both).
- "Routines run only while Conn is open · Keep running in the background" is the key fact for bots;
  it is a grey subtitle with a link-styled action.
- History empty state is a bare "No runs yet." row.

### 2.7 Board and Pipelines — `15-board-dark.png`, `36-…`, `16-pipelines-dark.png`, `37-…`
- Board: four tall lanes with dashed empty boxes; one card in Recent. At low volume it is mostly empty
  chrome. It is the closest thing Conn has to a home, but it is per chat, not per teammate.
- Pipelines empty state prints the throwaway HOME path in mono inside a centred paragraph; no
  templates (O 02 starts from a template gallery).
- **Page gutters differ**: page titles start at x≈331 (Board), 337 (Schedule), 376 (Usage), 380
  (Pipelines), 371 (Customize), 507–511 (Settings). Primary buttons sit at different right edges too.

### 2.8 Usage — `17-usage-dark.png`, `38-usage-light.png`
- Big number and bar follow G 19 / O 04. But the bar is one solid brand-orange slab, the legend uses
  the raw id `opus-5-5`, "Tokens per day" is a nearly empty chart box, and "By teammate" has no
  avatars or colours. A stacked bar by teammate (in teammate colours) or by source (you / routines /
  teammate-to-teammate, G 19) is the useful view for bots.

### 2.9 Customize — `18-customize-skills-dark.png`, `19-customize-agents-dark.png`, `20-customize-mcp-dark.png`, `39`, `40`
- Labelled "Marketplace", but Skills lists 44 of the CLI's own built-in slash commands (`/clear`,
  `/compact`, `/config`…) each with an orange toggle; nothing is browsable or addable. This contradicts
  the phase-6 direction (Conn's own skills, not the CLI's).
- Search fields auto-focus with the brand focus ring, which reads as an error state on load.
- Agents (19) is an empty page about `.claude/agents` subagents — the word "Agents" collides with
  teammates and with the Agent settings page.
- MCP servers (20) is the closest to a marketplace (logos, one-line descriptions, Add), but it is one
  long single-column list, with no categories, no "connected" summary, and the `preview` row's mono
  description.
- Footer paragraphs explain file locations (`.mcp.json`, `~/.claude.json`), developer-facing.

### 2.10 Settings — `21-settings-appearance-dark.png`, `22-settings-*-dark.png`, `24-settings-teammates-dark.png`, `41`, `42`
- Structure matches the plan (You / This computer / Agents). Content is a fixed ~700px column centred
  in the remaining width, so there is a ~220px dead gutter between nav and content at 1440.
- Notifications (42) is a page with one toggle; the toggle is top-aligned while others are centred.
- Teammates (24) is long prose: each group has a paragraph intro, each row 2–3 lines, and mentions
  the internal tool name `message_teammate`.
- Permissions (22-permissions) is Claude- and folder-only, with file paths as subtitles; no "Always
  ask / Allow without asking" rule lists (G 17).
- Agents section lists six CLIs as peers of Permissions and Teammates; with phase 6+ (CLIs are only
  "the model") these belong under one "Providers" page (O 15-providers, O 31).
- `window.connChat.settings('teammates')` opens a blank "Settings" page (the id is `team`); a
  wrong id should fall back to the first section.

### 2.11 Palette and app menu — `13-palette-dark.png`, `34-palette-light.png`, `23-app-menu-dark.png`
- Palette is good (teammates with faces, recent chats, commands with keys). Missing: routines
  ("Run Morning test sweep now"), memories, history search, and settings pages as results.

### 2.12 Rail
- Four page icons plus Customize/Settings/Usage are icon-only; Schedule's icon (calendar-clock) and
  Pipelines' are hard to tell apart. No count or "next run" hint on Schedule; no home for the team.

---

## 3. Enhancements

Effort: S ≤ half a day, M 1–3 days, L a phase-sized PR.

### 3.1 P1 — fix first (consistency and bugs people see on day one)

| # | Surface | Change | Why | Effort | Inspired by |
| --- | --- | --- | --- | --- | --- |
| 1 | All toggles | Switch's checked colour: `--tm` inside a teammate's context (Profile, editor, its routines), `--info` elsewhere; keep brand only for primary buttons and the Conn mark. Same for the selected mark tile, the Essential meter, focus rings inside teammate surfaces. | Orange toggles under a blue teammate (07, 10, 14) break the "colour = identity" rule the redesign set, and 44 orange toggles in Customize shout. | S | G 15–17, O 09 (blue toggles; contact colour only for that contact) |
| 2 | Avatars / colours | Drop or shift the `orange` teammate hue away from the brand (or make brand-default ink only in the rail mark). | Dex looks like a "New routine" button in Schedule (14). | S | G 11 palette has no brand collision |
| 3 | List row | Never truncate the name: name `shrink-0` up to a max, then hide the role chip, then the Lead chip (move Lead to a small crown/star badge on the avatar). | "A.." in every capture of the active row (03, 04, 31). | S | G 01 (badge on avatar, no chips) |
| 4 | Chat | Move the overview/outline toggle out of the transcript's top-right corner (into the header) so it never sits on a bubble; give the floating overview card a min distance from the 760px column or hide it under ~1500px. | Overlap in 05 and 31. | S | O 01 (header-only controls) |
| 5 | Side panel | In a teammate's chat, open the panel on Profile, list Profile and Computer first in the "+" menu. | 06 lands on a blank browser tab; the plan says Profile leads. | S | G 04 |
| 6 | Teammate editor | Fit 900px: sticky footer with Cancel/Save, toggles on the right like everywhere else, one-line descriptions with an (i) popover for the long ones, real placeholders ("Name, e.g. a first name", "What they do"). | Save is below the fold; toggles flip sides (10, 33, 44). | S–M | O 18, G 11 |
| 7 | Page layout | One page header component and gutter for Board, Pipelines, Schedule, Usage, Customize, Settings (same left edge, same title-to-action baseline); settings content left-aligned next to the nav with a max width. | Titles start at six different x positions (2.7). | S | O 04, O 09, O 30 |
| 8 | Toasts | Don't show the search-model download toast in the middle of a first turn; show it once in Settings › Teammates or as a quiet line in the History section; never cover the chat column. | 04: covers the user's own bubble. | S | O 18 (bottom-of-sidebar banner) |
| 9 | Teammate empty chat | Teammate-specific empty state: large avatar, name, role, "Good at" line, its next routine, 3 suggestions in its voice (from role + routines + memory), not the project's code chips. | 02 shows the project prompt. | M | G 04, O 01 |
| 10 | Library vs brain | Split the Profile into **Activity · Knows · Library**: Knows = Memory, Skills, History, Open work as compact link rows with counts on the right ("Memory · 1 ›", "Skills · 0 ›", "History · 1 chat ›") that drill in; Library = files only. Move the policy paragraphs to one (i) per section. | 09 buries the brain under "Library" and spends ~12 lines on policy. | M | O 18 (Brain / Knows rows with values and chevrons), G 02 |

### 3.2 P2 — bigger ideas (make it feel like "my bots")

| # | Surface | Change | Why | Effort | Inspired by |
| --- | --- | --- | --- | --- | --- |
| 11 | **Home** (new rail space, first item) | A dashboard of the team: one card per teammate (avatar with state ring, name, role, what it is doing now or last did, next routine with countdown, needs-you count, computer state word, today's spend as a small number), a "Needs you" strip at the top (decision cards answerable in place), "Coming up" (next 5 runs across the team), and "Recently done" (last finished turns and routine results). Empty: a "Build your team" card with templates. Board stays as the power-user lane view. | Today there is no place to see what each bot is doing; the Board is per chat and mostly empty chrome (15); routines live on a separate page. | L | O 30 (upcoming runs with avatars), G 04 (computer state), R readme-hero (live summary card), O 01 (contact list as home) |
| 12 | Teammate card everywhere | One reusable teammate card (face, state, one status line, next run, needs-you) used by Home, the list row's second line, the palette and the Profile header. List row second line = live status or last result, never "Claude · default model". | Identity and status first, config last. | M | G 01, O 01 |
| 13 | First-run onboarding | A 3-step welcome on a fresh HOME: (1) connect an agent (detect installed CLIs, pick one, test it), (2) meet your first teammate (pick a template: Builder, Tester, Writer, Chief of staff; name, colour and mark prefilled, editable), (3) give it a first routine or a first task (chips that prefill the composer). Skippable; "Open a folder instead" for project-only users. | 01 starts as a dev workbench with no mention of teammates or routines. | M–L | O 33 (new agent with suggestions), G 11 (build a face in seconds), G 22 (chat as the form) |
| 14 | Teammate templates | "New teammate" opens a template gallery first (role, instructions, suggested routines, suggested skills), then the avatar builder; "Blank" is one tile. | Creation today is an empty form with eight toggles. | M | O 02, O 16, O 33 |
| 15 | **Customize → Marketplace-ready** | Rename to Marketplace (or keep Customize with a Marketplace section) with Apps / Skills / Teammate templates. Each page: "Yours" first (with which teammates use it: "On 2 of 3"), then Featured cards (icon, Add, by-line, two-line excerpt, counts), then categories with pills and search. CLI slash commands move to a collapsed "From your CLIs" group or out entirely (phase 6). Apps: two-column logo rows, Connect / Connected tick / amber Reconnect, an "N connected" stack at the top. | 18 is a list of 44 CLI commands; 20 is one long list; neither feels like something to shop or assign to a teammate. | L (phase 6/9) | O 07, O 12, O 16, O 17, G 13 |
| 16 | Routine editing | Open a routine in the side panel (not a dialog): Active toggle, Run now / Test run, prompt, "When" card with human sentence and timezone, run history with result lines. Schedule's Upcoming rows: status word, recurrence sentence, avatar right; event chips wrap to two lines or show the teammate face only when narrow; grid opens at the first run of the day. | 14: truncated chips, no run detail; routines are a key bot feature. | M | R routines, O 30 |
| 17 | Background indicator | When routines exist, a small persistent "Runs while Conn is open" / "Running in background" state in the rail foot (with the next run time) and a one-click "Keep running" that explains tray behaviour. | The most important constraint for bots is a grey subtitle on one page. | S–M | O 18 (sidebar footer banner), G 15 |
| 18 | Usage for bots | Stacked bar by teammate (teammate colours) and by source (you / routines / teammate-to-teammate); friendly model names; teammate faces in tables; hide the per-day chart when there are fewer than 3 days of data. | 17: a single orange slab and raw ids. | M | G 19, O 04 |
| 19 | Settings scope | Fold the six CLI pages into one "Providers" page (connected list with status, default provider, "other providers" not connected) and add "Approval rules" (Always ask / Allow without asking lists) under Permissions, ready for phase 7. Shorten every description to one sentence. | Settings › Agents reads like CLI plumbing; phase 6+ says CLIs are only the model. | M | O 15-providers, O 31, G 17 |
| 20 | Notifications | Per-teammate notification level (All / Needs me / Nothing) with a default, and routine results as a notification category. | One toggle page (42) for a product whose bots work while you are away. | S–M | O 10-notifications |

### 3.3 P3 — polish

| # | Surface | Change | Effort | Inspired by |
| --- | --- | --- | --- | --- |
| 21 | List | Pinned strip: show up to 4 faces with names, a state ring on each, and a "+ Pin" ghost slot when fewer than 2 are pinned. | S | G 01 |
| 22 | List | Needs-you filter empty state: centred icon + "Nothing needs you" + "Teammates ask here when they need a decision." | S | O 30 empty days |
| 23 | List | Label the two Projects header icons (tooltips exist; add text on hover or one "+" menu). | S | O 32 |
| 24 | Chat | Merge the per-turn "done in 6.5s" and the file footer into the turn header's time ("12:22 PM · 6.5s · 1 file"), sans not mono. | S | G 01 |
| 25 | Chat | Teammate chat follow-up chips: from its routines and role ("Run Check the cart page now", "Save this as a skill"), not project chips. | S | G 22 |
| 26 | Chat | Add a "New" divider at the first unread turn when returning to a chat a routine or teammate wrote in. | S | G 01 |
| 27 | Chat | Light theme: idle send button at full teammate colour with 40% opacity icon rather than a pale fill. | S | G 01 |
| 28 | Decision card | Bigger key hints; amber only on the card's dot and the list ring, not the card border plus two rail badges. | S | G 01 |
| 29 | Profile | Header: state as a dot + word ("Idle", "Working", "Asleep"), cost moves to a small line under Recent runs. Computer card: thumbnail tile with a state word even when off ("Off · Turn on"), not a dashed explainer. | S | G 04 |
| 30 | Profile | "Suggested" gains "Teach a skill" and "Review this chat for memories" (both exist in the palette). | S | G 04, G 21 |
| 31 | Customize | No auto-focus on search, or a neutral focus ring on page load. | S | O 16 |
| 32 | Customize | Rename "Agents" (subagents) to "Helpers" or "Subagents", and move it under a Developer group. | S | — |
| 33 | Pipelines | Empty state: template gallery (3 starter pipelines with tiny stage diagrams), no raw paths; paths in a "Where pipelines live" (i). | M | O 02 |
| 34 | Board | Collapse empty lanes to a header with count; let cards show the teammate's face large. | S | O 01 |
| 35 | Settings | Content left-aligned beside the nav; Notifications toggle vertically centred; replace `message_teammate` in copy with "hand work to another teammate". | S | O 09 |
| 36 | Settings | Unknown section id falls back to the first section instead of a blank page. | S | — |
| 37 | Palette | Add routines (Run now, Pause), memories ("Ada remembers …"), history search, and settings pages as results. | M | G 12 |
| 38 | Rail | Schedule icon gets a small "next run" tooltip and a dot when a run is in progress; Usage meter shows today's share. | S | O 01 (rail rings) |
| 39 | Menus | Teammate row context menu: Pin, Mark unread, Run a routine ›, Open Profile, Edit, Delete (red, last). | S | G 24 |
| 40 | Motion | Profile tab switch and routine toggle with 150ms cross-fade; Home cards animate state ring only (respect reduced motion). | S | G 06/07 |

---

## 4. Suggested path

1. **PR 1 — consistency (P1 1–8, S each):** colour tokens for toggles and teammate surfaces, the orange
   hue, list-row truncation, chat overlap, panel opens on Profile, editor fit, one page header, toast
   placement. Small, visible, low risk; proves the rules before the bigger work.
2. **PR 2 — teammate profile and empty chat (P1 9–10, P3 29–30):** Activity · Knows · Library and the
   teammate-specific empty state, using one teammate card component.
3. **PR 3 — Home (P2 11–12, 17):** the team dashboard as the first rail space, built on the same card;
   list rows get the live status line.
4. **PR 4 — first run and templates (P2 13–14):** welcome flow and teammate templates, sharing the
   template data the Marketplace will use.
5. **PR 5 — routines in the panel and Schedule polish (P2 16, P3 38).**
6. **Phase 6/9 — Marketplace (P2 15, 19):** Customize becomes Apps / Skills / Templates with "Yours /
   Featured / categories", CLI commands leave the main list; Providers page.
7. Fold the P3 items into whichever PR touches the surface.

Each PR: build, drive with `drive.mjs boot --claude` in dark and light at 1280 and 1920, before/after
shots in the PR, no real accounts.
