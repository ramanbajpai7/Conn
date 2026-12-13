# Conn redesign: new layout, new visual system

Status: **draft, waiting for the owner's review of this plan and the prototype.** Teammates phases 3 and
4 (`docs/plans/teammates/plan.md`) are paused until the redesign has landed.

## Why

Conn grew from a dev workbench (chat, terminal, browser preview, files, changes) into a home for
teammates with their own computers. The shell still looks like the workbench: a menu bar, nine icon
buttons in the title bar, a status bar, and a rail where teammates are one fold above projects. The
products we studied make agents feel like people you work with: a messenger list, a profile panel,
a computer you watch and take over. Conn should feel like that, and stay a serious dev tool.

## What we studied

Real installs of Grok Bot (v1.6.0) and OpenBot, plus Rakazo, toured on 2026-12-05. Ideas only: no
assets, avatars, icons, names or wording come across. The screenshots and the written studies are
private (they show account data) and stay out of the repo, in `~/Pictures/conn-references/`
(`grokbot-tour/`, `openbot-tour/`, `rakazo/`, `studies/`).

What we take:

| Idea | Seen in | Where it lands in Conn |
| --- | --- | --- |
| Messenger list: avatar, name, role, one-line preview, time, unread dot | both | Conversation list (R3) |
| A strip of large pinned avatars above the list | Grok Bot | Pinned teammates (R3) |
| Thin icon rail for spaces, a rounded content sheet floating on a darker window | OpenBot | Shell (R2) |
| Per-contact profile panel with Activity and Library tabs, closable | Grok Bot | Teammate panel (R5) |
| Computer as a card with a state word (Awake / Asleep), expanding to a full-window viewer with a two-state Watching / Take control pill | Grok Bot | Computer (R5), already half built in phase 2 |
| One "+" menu to add side panes as tabs, with expand to full width | OpenBot | Side panel (R5) |
| Identity from shape and colour, the colour tinting that teammate's chat | both | Avatars (R3), chat (R4) |
| Delegation as quiet centred lines ("Messaged Dex") | Grok Bot | Chat (R4); phase 3 fills them |
| "Needs you" as a decision card in the stream, answered with one chip | Grok Bot | Permission and question cards (R4) |
| Setup actions that prefill the composer instead of opening forms | Grok Bot | Teammate panel suggestions (R5) |
| Settings as card groups of rows: title, one-line consequence, control on the right; split into personal, this computer and workspace | both | Settings (R6) |
| Usage as one big number and a stacked bar by source | both | Usage (R6) |
| Week view with "Upcoming runs" | OpenBot, Rakazo | Schedule page, built in teammates phase 4 on this system |

What we leave: their blob-with-eyes mascots (their signature, not ours), a marketplace, provider
rings in the rail, an edge dock of floating mini chats, backdrop videos. Maybe later: a run trace
waterfall (teammates phase 9).

## The new shell

```
┌──┬─────────────────────────────────────────────────────────────────────────────┐
│◆ │ ┌─────────────────┬──────────────────────────────────┬──────────────────────┐ │
│  │ │ ⌕ Search     ＋ │        ( ● Ada  · shop )   ⋯  ◫ │ Ada  Browser  Term ＋│ │
│💬│ │                 │                                  │                      │ │
│▦ │ │  ◉   ◉   ◉      │  Ada                             │                      │ │
│⇶ │ │ Ada Dex Sana    │  Looking at the cart first.      │   (pane content)     │ │
│◷ │ │ All·Teammates·… │   ▸ Read 2 files · 3 browser steps│                      │ │
│  │ │ ● Bob   Wants…  │                 ╭──────────────╮ │                      │ │
│  │ │ ◌ Cy    Reading │                 │ Check the… ▸ │ │                      │ │
│  │ │ ▾ shop          │                 ╰──────────────╯ │                      │ │
│  │ │   Fix coupon…   │ ╭──────────────────────────────╮ │                      │ │
│⚙ │ │   Add tests…    │ │ ＋ Message Ada     Opus ▾ ◉ ↑│ │                      │ │
│U │ └─────────────────┴──────────────────────────────────┴──────────────────────┘ │
└──┴─────────────────────────────────────────────────────────────────────────────┘
```

1. **Window ground.** The darkest colour. The rail sits on it; everything else is one rounded
   sheet inset 8px. No menu bar, no title-bar toolbar, no status bar. The sheet's top edge is the
   drag region; window controls sit at its top right.
2. **Spaces rail** (52px, icons with tooltips): the Conn mark (opens the app menu: everything the
   File/Edit/View/Help menus had, also in the palette), Chats (home), Board, Pipelines, Schedule
   (appears with phase 4). Bottom: Customize (skills, agents, MCP servers), Settings, the update
   button when one is ready, and Usage as a small meter. Badges: amber count on Chats or Board when
   something needs you.
3. **Conversation list** (280px, resizable, collapsible with Ctrl+B): search and a "+" menu (New
   chat, New teammate, Open folder). Pinned teammates as large avatars with a ring that shows state.
   Filter tabs: All, Teammates, Projects, Needs you. Then one list: teammates first, then project
   folders as collapsible groups holding their chats. Each row: avatar, name, role chip, time,
   preview or live activity line, and one status mark (unread dot, amber needs-you, working ring,
   failed red).
4. **Chat.** A slim header: a centred pill (avatar, name, project) and on the right the model chip,
   an overflow menu and the side panel toggle. Transcript capped at about 760px, centred. Composer is
   a floating pill.
5. **Side panel** (per chat, as today's `tabs-store`): one tab strip with a "+" menu: Browser,
   Terminal, Files, Changes, Worktrees, Subagents, Canvas, and for a teammate chat Profile and
   Computer. Expand arrow takes it to full width (today's "Preview at full width"). The browser's
   load state and zoom move into its own strip, replacing the status bar.
6. **Full-window layers:** the computer viewer, the palette (Ctrl+K), dialogs. Esc peels one layer.

Pages (Board, Pipelines, Usage, Customize, Settings) open inside the sheet in place of the list,
chat and panel, with the rail still visible. Usage becomes a page, not a dialog. Settings becomes a
page with its own left nav, split into **You** (appearance, chat, keyboard, notifications), **This
computer** (terminal, computer and Docker, startup, updates, phone) and **Agents** (providers,
permissions, approval rules; later memory, vault, routines).

## Visual system

Conn's own: the site's orange as the brand, near-black and warm off-white neutrals.

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| ground | `#0b0b0c` | `#efefed` | window behind the sheet, rail |
| sheet | `#141415` | `#ffffff` | the content sheet |
| list | `#111112` | `#f7f7f6` | conversation list, settings nav |
| raised | `#1c1c1e` | `#f3f3f2` | bubbles, cards, inputs |
| hover | `#232326` | `#ececea` | hover and selected rows |
| line | `#262629` | `#e6e6e3` | hairlines |
| fg / fg-2 / fg-3 | `#ededed` / `#a1a1a6` / `#6e6e73` | `#18181a` / `#5f5f64` / `#8e8e93` | text levels |
| brand | `#ff5a1f` | `#f04d12` | Conn mark, primary buttons, focus ring, links in project chats |
| working | `#4cc38a` | `#16a34a` | live rings, running |
| needs-you | `#f6b04a` | `#d97706` | approvals, questions |
| failed | `#f2555a` | `#dc2626` | errors |
| info | `#5b9dff` | `#2563eb` | unread dots, toggles |

- **Teammate colour.** Each teammate picks one of 12 colours. In its chat that colour replaces the
  brand for the send button, the user's bubbles, links and focus. Project chats use the brand.
- **Type.** Inter (bundled, the CSP allows no remote fonts; adds `@fontsource-variable/inter`).
  UI 13px, list names 14px/450, chat 15px/1.6, page titles 22px/550. Weights 400 (body), 450
  (labels, list names; `font-medium`) and 550 (headings; `font-semibold`) only, on Inter's variable
  axis, one notch lighter than the stock 500/600.
  Mono stays as today (ui-monospace stack, terminal keeps its own font setting).
- **Shape.** Radii: 6px controls, 10px rows and cards, 14px sheet, bubbles and dialogs, full pills
  for the composer, chips and segmented controls. Hairline borders do the work; shadows only on
  things that float (menus, dialogs, the composer, the viewer pill), on one four-step scale: `sm`
  for the composer and lifted chips, `md` for cards over the chat, `lg` for dialogs and sheets, `pop`
  for menus, popovers and toasts.
- **Neutrals.** Surfaces are pure greys with no hue. Hairlines (`--line`, `--line-2`), hover fills
  (`--hover`) and the quieter text levels (`--fg-2`, `--fg-3`) are the ink at an alpha, so they sit
  right on any surface, teammate tints included.
- **Density.** Comfortable by default, a Compact setting for people who want the workbench.
- **Icons.** lucide at 1.5px stroke, 16px in rows, 18px in the rail.
- **Motion.** Four durations: `--dur-fast` 60ms for hover colour, `--dur-snap` 120ms for menus and
  reveals, `--dur-base` 200ms for rows, folds and panes, `--dur-sheet` 300ms for sheets. Curves
  `--ease-out` by default and `--ease-snap` for things that land. Nothing loops except live state.
  Respect `prefers-reduced-motion`.
- **Avatars, Conn's own.** A rounded tile (30% radius) in the teammate's colour, with a soft
  diagonal gradient, carrying one of 12 simple geometric marks (ring, half disc, three bars, dot
  grid, wave, chevron, cross, diamond, arc pair, slash, sun, stack) or the teammate's initials. Shape
  × colour = identity. Project chats show the agent's provider logo on a neutral tile. State ring
  around the tile: green spinning arc when working, amber when it needs you.
- **Themes.** Light, Dark, System. The nine schemes (ocean, forest, violet, sand, aurora, nord,
  brutal, glass, zinc) go; an Accent picker of 8 colours replaces the brand colour for people who
  want another. Dark is the default.

## Chat

- The user's message: a bubble on the right in the teammate colour (raised neutral in project chats).
- The agent: no bubble. A header (avatar and name) once per run of messages, prose at full measure,
  tool rows as today's quiet grouped lines. Bubbles hurt long code answers; Conn keeps them
  unboxed.
- Centred meta lines for system events: model switched, chat handed back, "Messaged Dex" (phase 3),
  "Memory: 3 saved" (phase 5). Date separators the same way.
- "Needs you": permission and question cards become one decision-card style: question on top, the
  command or diff, then chips (Allow once, Always, Deny) with their keys shown.
- Composer: floating pill. Left "+" (attach, skills, teach). Right: mode chip, model chip, mic,
  send. Send turns into Stop while a turn runs.
- The overview, outline and subagent sheet keep their features, restyled.

## Teammate panel and computer

- Profile tab: large avatar, name, role. Segmented Activity / Library.
  - Activity: Suggested (Create a routine, Message another teammate: they prefill the composer),
    Computer card (thumbnail, Awake / Asleep / Starting, click to open the viewer), recent runs.
  - Library: today's library (screenshots, downloads) grouped by day.
  - Edit opens the teammate editor; the editor and "New teammate" share the new avatar builder
    (colour row, mark grid, live preview).
- Computer viewer: full window, dark frame, screen inset with rounded corners, a floating pill
  Watching / Take control at the bottom centre, collapse-to-panel at top right. The browser
  overlay window (`src/overlay`) gets the same pill and tokens instead of its hard-coded purple.

## Rollout

Each step is one PR to main, and Conn works after each. Phases build on the previous one.

| Step | What | Size |
| --- | --- | --- |
| R0 | This plan and a clickable prototype of the new shell, chat, teammate panel and settings, for review | this PR |
| R1 | Foundations: new tokens in `styles.css`, Inter, radii, type scale, status tokens, accent and teammate colour variables; replace about 170 hard-coded palette classes with tokens; tokenise the overlay; retire the nine schemes (settings migrate to light/dark/system + accent). Layout unchanged. | M |
| R2 | Shell: ground, spaces rail, sheet, app menu in the Conn mark, window controls; remove the menu bar, title-bar toolbar and status bar (their commands move to the app menu, palette, chat header and panel strip); pages open in the sheet | L |
| R3 | Conversation list and avatars: pinned strip, filters, unified teammates + project chats, status marks, the avatar builder in New teammate and the editor | L |
| R4 | Chat: message styles, meta lines, decision cards, floating composer, header pill | L |
| R5 | Side panel and teammate: "+" pane menu, Profile with Activity / Library, computer card and viewer, overlay pill | M |
| R6 | Pages: Settings page with You / This computer / Agents, Customize, Usage as a page, Board and Pipelines restyled, palette and welcome and empty states | L |
| R7 | Clean-up: dead CSS (`.pane-load`, `#stage`, scheme overrides), verify skill selectors, README and site screenshots | S |

## Rules for every step

- Keep the invariants the inventory found: panels stay mounted and collapse to 0; the side panel's
  tab strip keeps a fixed height (`#paneslot` bounds); chrome over the native preview uses
  `usePaneCover`; buttons in the drag region are no-drag; anything over the preview that cannot use
  Tooltip keeps native `title=`.
- Keep `runCommand` names (shared with the native menu and keybindings) and the keybindings.
- Selectors used by `.claude/skills/verify/drive.mjs` and `scripts/` (ids like `#paneslot`, `#terms`,
  `#agent-root`, `#composer`, `data-slot` names, button labels such as "New chat", "Allow", "Take
  control", "Zoom in") either stay or are changed in the same PR as the scripts that use them.
- Build first, then test by driving the app visibly with `drive.mjs boot --claude` on a throwaway
  HOME with stub agents, light and dark, at 1280 and 1920 wide; screenshots before and after in the
  PR. No real accounts.
- Update this file's Status at the end of every PR.

## Decisions (owner, 2026-12-05)

1. Default theme is dark, as today; Light and System stay in Settings.
2. The nine colour schemes go. Light / Dark / System plus an Accent picker replace them; saved
   schemes migrate to the default.
3. The menu bar moves into the Conn mark's app menu (and the palette) on every platform.
4. Teammates and project chats share one conversation list.

## Status

| Step | State | Where |
| --- | --- | --- |
| R0 | Merged (PR #107, 2026-12-05) | `docs/plans/redesign/` |
| R1 | In review: palette, Inter, radii, accent setting, schemes retired, overlay themed | branch `feat/redesign-r1-foundations` |
| R2 | In review: spaces rail with the app menu in the Conn mark, ground and sheet, window buttons on the sheet; menu bar, toolbar and status bar removed | branch `feat/redesign-r2-shell` |
| R3 | In review: avatars (12 colours × 12 marks or initials, state rings), avatar builder in the teammate editor, list with search and "+", pinned strip, filter tabs, teammate and project rows with one status mark, teammate colour on its chat | branch `feat/redesign-r3-list` |
| R4 | In review: header pill, user bubbles in the teammate colour (dark text on amber and lime), unboxed agent replies under a name-and-time head, quiet tool rows with raised bodies, centred meta lines (dates, handoffs, answered permissions, a `MessagedLine` ready for phase 3), one decision-card style for permissions and questions, the composer as a one-row floating pill, a 760px column | branch `feat/redesign-r4-chat` |
| R5 | In review: side panel strip as pills with a "+" menu (views, then the teammate's Profile and Computer), Full width and Close at its right; Profile with a 72px avatar, role and state, Activity (Suggested rows that prefill the composer, hideable per teammate; Computer card with state word and thumbnail; Recent runs) and Library by day; full-window computer viewer with the Watching / Take control pill; the browser overlay restyled to the same pill | branch `feat/redesign-r5-panel` |
| R6 | In review: Settings as its own page (nav split You / This computer / Agents, About at the foot; a 22px title over card groups of rows; Notifications split out of Chat), Customize as Skills / Agents / MCP servers in a left nav, Usage as a page (big total for Today / 7 / 30 days, a stacked bar by CLI or by model with legend and shares, plan windows, days and tables as card groups), Board lanes and cards and Pipelines runs restyled under page headers, the palette at 640px with teammates, faces and key hints, one Empty style for Welcome, Board, Pipelines and Library | branch `feat/redesign-r6-pages` |
| R7 | Done: dead CSS (`.pane-load`, `#stage`, `.dim`, unused colour aliases, the menubar slot) and the unused menubar component removed; repro scripts and the verify skill moved to the new shell (New menu, Sessions in the chat header, zoom and theme in the app menu, Usage as a page, the Computer tab); README screenshot and demo GIF retaken (the site has no app screenshots) | PR (this one) |
