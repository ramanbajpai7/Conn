# Claude Desktop UI audit for Conn

Date: 2026-12-13.

**Status:** done. Batch 1 (tokens) #239, batch 2 (chat stream) #241, batch 3 (composer) #242, batch 4
sidebar and header #244, and V1, V2, G1 in `ui/e-panel-settings`. V1 also replaced both the side panel's
Session tab and the floating chat overview with one Session panel floating over the chat's top right
(Environment, Plan, Running, Connectors, Outputs, Pull requests, Open in this chat, Usage).

## Sources and limits

- **Claude Desktop 1.x, Linux build** (`/usr/lib/claude-desktop/resources/app.asar`, extracted to a temp dir
  outside the repo). The local bundle is mostly a shell: the chat UI itself loads from the web, so the
  JS has no sidebar, composer or tool-row markup. What the bundle does ship is the whole design-system
  stylesheet (`.vite/renderer/main_window/assets/MainWindowPage-*.css`, the `--cds-*` tokens). All the
  values below marked *(tokens)* come from that file. Values marked *(shot)* are read off screenshots,
  so treat them as ±2px.
- **Screenshots.** `~/Pictures/conn-references` holds Grok Bot / OpenBot / Rakazo tours, not Claude. The
  Claude Desktop shots used here are the pasted ones in `/tmp/conn-attachments-1000/`
  (`paste-…-5` to `-9`, light theme, Claude Code mode with the Environment panel open). The Conn shots
  are `paste-…-10` and `-12` (dark). Nothing was copied into the repo.
- **Conn:** `src/renderer/styles.css`, `src/renderer/ui/index.css`, `ui/App.jsx`, `ui/shell/*`,
  `ui/components/*`, and `docs/plans/redesign/plan.md` (Conn's own visual rules). Conn was not booted.
- Take patterns and numbers only. Claude's brand colour (the clay orange), its fonts and its icon font
  are not to be copied. Conn keeps Inter, its own orange and its avatars.

Effort: **S** under half a day, **M** a day or two, **L** more. Impact: how much a user notices.

---

## 1. Colour and typography tokens (the foundation)

**Claude** *(tokens)*
- Neutrals are pure greys with no hue: a 0–900 ramp, e.g. `#fcfcfc #f9f9f9 #f3f3f3 #efefef #e0e0e0 …
  #202020 #1a1a1a #151515 #111 #0b0b0b`. Dark surfaces: page `surface-0 #0b0b0b`, `surface-1 #151515`
  (or `#191919`), `surface-2 #1a1a1a/#1f1f1f`, popover `#303030`, sidebar `#1f1f1f`. Light: page `#f9f9f9`,
  surfaces `#fcfcfc`/`#fff`, sidebar `#fafafa`.
- Borders and hovers are **alpha of the ink**, not fixed greys: border `#00000014` (8%) light /
  `#ffffff0a` (4%) dark; strong border 20%; hover fill `#00000013` / `#ffffff13`; neutral fill 5%.
  One alpha ramp (`alpha-1..9` = 5,10,20,35,50,60,70,85,95%).
- Text: primary `#000000e6` (90%) / `#ffffffed` (93%); secondary `#0009` (60%) / `#ffffff91` (57%);
  muted lower still. Text is alpha too, so it sits right on any surface.
- Status tints are `color-mix(role 12%, transparent)` fills with 22% borders (one formula for accent,
  success, warning, danger).
- Accent for controls and focus is blue (`#257de0`), separate from the brand colour.
- Type scale (rem-scaled, with compact/comfortable variants): caption 11–13, body 13–15, code 13,
  heading 15, title 22, page title 24, display 28. Prose 15–16 with line height `1.6 × size`.
- Weights are variable-axis, not 400/500/600: body ~360–380, control ~420–435, header ~480–520,
  semibold ~540–580, bold ~560–600. The whole UI reads one notch lighter than a typical app.
- Spacing: gaps 8/12/16/28/40, pads 2–28; control heights 24/28/32/40; icons 12/16/20/24.
- Radii: base 8px (5–10 in variants), composer 14px, message bubble = base + 4 = 12px.
- Shadows: sm `0 1px 2px /6%, 0 2px 8px /8%`; md `0 2px 4px /7%, 0 6px 16px`; lg `0 4px 8px /8%,
  0 12px 28px -2px`; popover `0 8px 24px /12%, 0 2px 6px /8%` (dark `/32%` and `/20%`).
- Focus: 2px accent ring with a 1px inset of page colour, plus a soft stepped halo (5 rings fading
  from 4% to 1%).

**Conn** (`styles.css`, plan.md): HSL triple palette with a warm/cool cast (`--ground 60 5.9% 93.3%`,
dark `240 4.3% 4.5%`), fixed-colour lines (`--line`, `--line-2`), three text levels as solid colours,
Inter 400/500/600, radii 6/10/14, one float shadow, focus ring = brand at 3px/50%.

**Gap and change**
- T1. **Alpha-based lines, hovers and secondary text.** Redefine `--line`, `--line-2`, `--hover`,
  `--fg-2`, `--fg-3` as alpha of `--fg` (e.g. line 8%/6% dark, hover 7%, fg-2 60%, fg-3 42%). Fixes the
  "grey on grey" mismatch on raised cards and teammate-tinted surfaces for free.
  Files: `src/renderer/styles.css`, `ui/index.css` (the `@theme` colour map, which already wraps in
  `hsl()`; alpha triples need `hsl(var(--fg) / .08)` helpers or `color-mix`). **M / high.**
- T2. **Drop the hue from neutrals.** Dark ground/sheet/raised to pure greys close to
  `#0b0b0b / #151515 / #1c1c1c`, light to `#f9f9f9 / #fff / #f3f3f3`. Keep Conn's own values, just
  saturation 0. Files: `styles.css`. **S / med.**
- T3. **Lighter weights.** Inter Variable is already bundled, so use axis weights: body 400 → stays, UI
  labels 500 → 450, headings 600 → 550, list names 500 → 450. Files: `ui/index.css` (add
  `--font-weight-*` to `@theme`), then `Rail.jsx`, `settings-page.jsx`, `page.jsx` where `font-medium`
  / `font-semibold` appear. **S–M / med.** Clashes with plan.md "weights 400, 500, 600 only"; the rule
  needs updating, not just the code.
- T4. **A real shadow scale** (sm/md/lg/popover) instead of one `--shadow`; composer gets sm, menus
  popover, dialogs lg. Files: `styles.css`, `ui/index.css`. **S / med.**
- T5. **Focus ring**: 2px info-blue ring + 1px inset sheet gap; stop using brand orange for focus.
  Files: `ui/index.css` (line ~167 `outline: 3px solid hsl(var(--ring)/.5)`), `--ring` in `styles.css`.
  **S / low.**

## 2. Sidebar and chat list

**Claude** *(shot)*: ~380px wide, own surface (`#fafafa` light / `#1f1f1f` dark). Top: window controls,
then a toolbar row (sidebar toggle, back/forward, mode switch). Then 5–6 nav rows (New, Search,
Projects, Library, Plugins, More) at ~15px regular with 18px line icons, ~40px row pitch. Below, chats
**grouped by project**: group label in secondary text (~14px) with a chevron to fold and a small cloud
icon for synced; chat rows are **one line only**, title in primary text ~15px regular, no avatar, no
subtitle, no time. Trailing glyph only when it means something (worktree/branch icon, a count "9").
Selected row = 5–10% ink fill, radius 8. Footer: avatar initial, "Name · Plan", chevron, sync spinner.

**Conn** (`ui/shell/Rail.jsx`): left icon rail (spaces) plus a list. Rows are two-line: avatar/logo,
name 14px/500 tracking −0.005em, pill chips (`h-[18px] rounded-full border px-1.5 text-[11px]`), time
11.5px, status dots (needs/failed/info). Row padding `px-2.5 py-2`, radius 10px, gap 11px.

**Gap and change**
- S1. **Denser, quieter rows**: one line by default (title 14px/450 in fg), meta chips only on hover or
  when they carry state (needs-you, failed, running). Keep the status dot, it is Conn's best signal.
  Files: `ui/shell/Rail.jsx` (row renderer around the `h-auto gap-[11px] rounded-[10px]` row). **M / high.**
- S2. **Group by project with foldable headers** (label in fg-2, 13px, chevron, count). Conn already
  knows the project per chat. Files: `Rail.jsx`, `rail-store.js` (persist folded groups). **M / high.**
- S3. **Selected = alpha fill, radius 8**, no border. Files: `Rail.jsx`. **S / med.**
- Do **not** copy: dropping avatars entirely. Teammate chats need the face + state ring (that is the
  product); keep avatars for teammates, drop provider logos for plain project chats.

## 3. Chat header

**Claude** *(shot)*: ~54px bar on the page surface with a 1px alpha hairline. Left: the chat title
(~16px regular, primary) and a `…` menu right after it. Right: 3 icon buttons only (share, outline
toggle, side-panel toggle), 32px square, 8px radius, the active one with a neutral fill.

**Conn** (screenshots, `Shell.jsx`, `HeaderTools.jsx`): a pill holding avatar + truncated title +
project name, then a cluster of 4–6 icons (outline, files, editor, panel). Title truncates early
("I ha… · conn").

**Gap and change**
- H1. **Plain title, no pill**: title at 15px/450, project as fg-3 suffix, `…` menu for
  rename/fork/export. Give the title the free width; move rarely used tools (open in editor, files)
  into the `…` menu or the side-panel launcher. Files: `ui/shell/Shell.jsx`, `HeaderTools.jsx`.
  **M / high.**
- Keep: the "agent is driving the preview" and "refused" indicators in `HeaderTools.jsx`; they are
  Conn-only and belong in the header.

## 4. Message typography and spacing

**Claude** *(tokens + shot)*: assistant prose unboxed at 16px (prose token 15–16) with line height 1.6,
column ~800px wide, paragraph gap ~14px. Bold lead-ins ("What the change does:") at semibold.
Inline code: mono 13–14px on a 5% neutral fill, radius 4, 2px×4px padding. Links underlined in the
accent blue. User message: right-aligned bubble, neutral 5% fill, radius 12, padding ~12×16, measure
85%, no colour. Message actions (copy, retry) fade in on hover after a 100ms delay over 120ms.
Turns separated by ~48px; consecutive bubbles stack with 2px.

**Conn** (`App.jsx`): column `max-w-[792px]`, prose 15px/1.6. User bubble `rounded-[18px]` in the
teammate colour (`bg-tm`) or raised neutral. **Teammate replies are in bubbles too**
(`BotMessage`, `rounded-[18px] bg-raised px-4 py-2.5 max-w-[85%]`), which contradicts plan.md
("the agent: no bubble"). Turn gap `gap-3` (12px).

**Gap and change**
- M1. **Unbox teammate replies** to match project chats and plan.md: full-measure prose under the
  TurnHead. Files: `ui/App.jsx` (`BotMessage`, ~line 1413). **S / high.**
- M2. **Bubble radius 18 → 14 (or 12)** and turn spacing 12px → 24–32px between turns, 8px within.
  Files: `App.jsx` (lines ~902, 1424, 1647, 1994, 2365). **S / med.**
- M3. **Inline code and links**: neutral 6% fill, radius 4, 0.9em mono; links in info blue with
  underline offset 2px. Files: `ui/index.css` (streamdown prose rules). **S / med.**
- M4. **Hover actions with delay** (100ms in, 120ms snap): `useMountOnHover` already exists, add the
  delay and fade. Files: `App.jsx`, `ui/index.css`. **S / low.**
- Keep: the teammate-colour user bubble in teammate chats (it is identity, plan.md decision).

## 5. Assistant tool-call rendering

**Claude** *(shot)*: each group of tool calls collapses into **one sentence in plain prose style**:
secondary text at the same 16px as the answer, no icon, a `›` chevron ("Checked stylesheet links and
cache headers ›", "Bumped the stylesheet version on every page ›"). Status sits inline after the
sentence in the same weight ("… go live  Blocked ˅"). Expanded, a call is a bordered card (radius ~12,
1px alpha border, 16px padding): tool name label ("Bash") on top, the command in a nested code block
with its own copy button and max height with scroll, and a footer line for the outcome ("Blocked by
auto mode: [reason]"). End of turn: a full-width bordered row "View changes  Some changes may not be
listed."

**Conn** (`components/tool-row.jsx`, `work-line.jsx`, `fold.jsx`): rows `h-7` 13px with 14px icons,
mono 12px argument, mono 11px timings ("done in 130.8s"), grouped "Ran 2 commands" folds; denied
calls show a small red tag.

**Gap and change**
- R1. **Summary sentence rows**: render a folded group as one fg-2 line at prose size (15px) with a
  trailing chevron, no icon, no mono; status word inline ("Blocked", "Failed") in needs/failed colour.
  Use the agent's own description when the ACP tool call has a title, else Conn's current "Ran N
  commands". Files: `components/work-line.jsx`, `tool-row.jsx`, `fold.jsx`. **M / high.**
- R2. **Expanded call as a card**: tool label, the command in a capped code block (max ~240px, scroll,
  copy), outcome footer. `shell-block.jsx` and `diff-view.jsx` already exist, so this is mostly a
  wrapper. Files: `tool-row.jsx`, `shell-block.jsx`. **M / med.**
- R3. **Hide "done in 130.8s"** behind hover or move it into the expanded card footer. Files:
  `work-line.jsx`, `meta-line.jsx`. **S / med.**
- R4. **End-of-turn "View changes" row** linking to the Changes view. `turn-edits.jsx` exists; restyle
  as a bordered full-width row. **S / med.**
- Keep: subagent glyphs/sheets (`subagent-*.jsx`) and the multi-agent "Steps" sheet; Claude has no
  equivalent for Conn's parallel agents.

## 6. Permission and question cards

**Claude** *(tokens + shot)*: a blocked or pending action is the same card as an expanded tool call,
so asking never changes the visual language. Warning tint is a `color-mix(warning 8–12%)` fill with a
15–29% border; buttons are 28–32px, radius 8. Outcome text is a plain footer, not a badge.

**Conn** (`action-card.jsx`, `question-card.jsx`, `perm-preview.jsx`): already one decision-card
style per plan.md, 13–14px text, `h-7 rounded-full` chips, needs-amber dot, keys shown. Screenshot
note: a denied permission folds inside the "Ran 2 commands" row and is easy to miss.

**Gap and change**
- P1. **Pending card never folds**: a call awaiting a decision always renders expanded and outside
  any group; the needs tint (`needs` 8% fill, 20% border) on the card edge. Files:
  `components/work-line.jsx`, `action-card.jsx`. **S / high.**
- P2. **Buttons 32px with radius 8** rather than 28px pills, so they read as the primary choice;
  primary "Allow once" filled in fg (neutral), not brand. Files: `action-card.jsx`,
  `question-card.jsx`. **S / med.**
- Keep: the keyboard hints and Always/Deny chips; Claude's hidden-key model is worse for Conn's
  keyboard users.

## 7. Composer

**Claude** *(tokens + shot)*: a **rounded rectangle, radius 14** (`--cds-radius-composer`), not a pill,
1px ring of ink at 8–12%, sm shadow, page-coloured fill. One row when empty: `+` at left, placeholder
"Type / for commands" in secondary, mic with a caret and a return-glyph send at right (send is a
neutral icon, not a filled circle, until there is text). **The meta row sits outside and under the
box**: project folder, environment, branch on the left; model name, effort word and a small toggle on
the right, all 14px secondary with 16px icons, no chips.

**Conn** (`components/composer.jsx`, screenshot): pill-ish (`rounded-[24px]`, raised fill), two rows
inside: placeholder over a row of chips (mode "Full bypass" in red, model chip, mic, brand-filled send
circle). Below: folder, branch, PR, context ring %, cost. Suggestion chips stack above the composer.

**Gap and change**
- C1. **Radius 24 → 14, sheet fill + ring + sm shadow** instead of raised fill; send as a neutral
  arrow that fills (brand or teammate colour) only when there is text. Files: `composer.jsx`
  (~line 1474), `ai-elements/prompt-input.jsx`. **S / high.**
- C2. **Move model and mode out of the box into the meta row** (right side: model · effort; left:
  folder · branch · PR), leaving the box for `+`, text, mic, send. Mode only shows when it is not the
  default, in its tone colour. Files: `composer.jsx` (the `MODE_TONE` chip ~line 465), the meta line
  component under it. **M / high.**
- C3. **Suggestions as one muted line**, not stacked chips: "↳ Fix the failing command  Tab". Files:
  `components/next-steps.jsx`, `composer.jsx`. **S / med.**
- Keep: the context % and cost (Conn-only, users rely on it); keep token chips for skill/path/element.

## 8. Side panel and browser

**Claude** *(shot)*: right panel ~385px on the sidebar surface with a 1px alpha divider. Sections with
a 15px label in primary (Environment, Usage, Connectors, Outputs), rows 38px: 18px line icon + 15px
label + right-aligned value or action link ("Save", "Connect", "See all →"). Usage bars 4px, accent
blue, with "Resets at …" in secondary beneath. Sections split by hairlines with 16px padding. "Show
more" as plain secondary text.

**Conn** (`shell/SessionView.jsx`, `BrowserView.jsx`): close in content (environment, usage,
outputs); rows `min-h-8` 13px, section headers 12px/500 muted; values mono 12px. Browser pane has its
own tab strip, address bar, new-tab launcher of 4 tiles plus a "Recently used" list.

**Gap and change**
- V1.  *(done)* **SessionView up one step in size**: headers 13px/500 fg, rows 36px at 14px, icons 16px, values
  in tabular sans (mono only for hashes). Files: `ui/shell/SessionView.jsx` (`ROW`, section header,
  line ~41–64). **S / med.**
- V2.  *(done)* **Browser new-tab launcher**: tiles are heavy black boxes in light theme; make them
  alpha-bordered rows or ghost tiles matching the list, radius 10. Files: `ui/shell/BrowserView.jsx`.
  **S / med.**
- Do **not** copy: a single right panel replacing Conn's tabbed side column (Browser, Terminal, Files,
  Changes, Worktrees, Agents, Canvas). The tabs are the product; only borrow Claude's row styling.

## 9. Settings

**Claude** *(tokens)*: page title 24px/~500, section heading 15px, body 13–14, controls 28–32px,
toggles in accent blue, banner tints at 8–12%. Two-column: nav list left, content max ~640px.

**Conn** (`settings-page.jsx`, `settings-panel.jsx`, `page.jsx`): already a nav + content page; titles
22px/600.

**Gap and change**
- G1.  *(done)* **Title weight 600 → 550, row height 44 → 40, hairline dividers in alpha line**; otherwise this
  follows from the token PR. Files: `components/page.jsx`, `settings-panel.jsx`. **S / low.**

## 10. Empty states

**Claude**: empty chat is a centred greeting in the serif voice face with the composer centred under it
and a few quiet starter rows; panels say what they hold in one secondary line ("Some changes may not be
listed").

**Conn** (`starter-prompts.jsx`, `teammate-welcome.jsx`, `home-page.jsx`): starter prompts and a
teammate welcome exist.

**Gap and change**
- E1. **Centre the composer in an empty chat** with a one-line greeting above (Inter 28px/450, not a
  serif; the serif is Claude's voice) and starters as 3–4 plain rows below. Composer animates to the
  bottom on first send (200ms, ease-snap). Files: `ui/App.jsx` (`empty` branch ~line 853),
  `starter-prompts.jsx`, `shell/composer-float.js`. **M / high.**
- E2. **One-line secondary empty text** in Changes/Files/Agents views instead of illustrations.
  Files: `ChangesView.jsx`, `FilesView.jsx`, `AgentsView.jsx`. **S / low.**

## 11. Motion

**Claude** *(tokens)*: durations fast 60ms, snap 120ms, base 200ms, sheet 300ms, slow 450ms. Easings:
snap `cubic-bezier(.32,.72,0,1)`, out `cubic-bezier(.165,.84,.44,1)`, overshoot
`cubic-bezier(.34,1.3,.64,1)` (sparingly), fade `cubic-bezier(.1,1.18,0,1)`. Hover colour changes at
60ms, menus and action reveals at 120ms, sheets at 300ms.

**Conn** (`ui/index.css`): ad-hoc: fold 180ms `(.22,.61,.36,1)`, 600ms box-shadow flash, keyframes
`conn-row-in`, `conn-rise`; plan.md says 120–180ms ease-out; reduced-motion handled for the fold.

**Gap and change**
- X1. **Motion tokens** `--dur-fast/snap/base/sheet` and `--ease-snap/out` in `styles.css`, exposed to
  Tailwind in `ui/index.css`; swap hard-coded durations in `index.css`, `fold.jsx`, `toaster.css`,
  `PaneDialogs.jsx`. Hover transitions to 60ms (currently default 150ms, feels laggy). **S / med.**

---

## Clashes with Conn-only features (do not copy)

- **Teammates:** keep avatars, the state ring, teammate-coloured user bubbles and `--tm` tinting.
  Claude's colourless, avatar-less list would erase who is who.
- **Multiple agents / providers:** keep the provider logo where several agents share a project and keep
  subagent streams and the Steps sheet. Claude's one-agent summary sentence is the default view, not
  the only one.
- **Terminal and side tabs:** Conn's side column with Browser/Terminal/Files/Changes/etc. stays; only
  restyle the session panel and launcher.
- **Cost, context %, bypass mode:** keep visible (moved, not removed). The bypass/full-access state must
  stay coloured; it is a safety signal.
- **Brand:** no clay orange, no serif greeting, no Anthropic fonts or icon font, no mascot assets.

## Ranked top 10

| # | Change | Area | Effort | Impact |
|---|---|---|---|---|
| 1 | R1 Tool groups as one prose summary line with inline status | tool calls | M | high |
| 2 | C1 + C2 Composer radius 14, neutral send, model/mode moved to meta row | composer | M | high |
| 3 | T1 + T2 Alpha lines/hover/secondary text, hue-free neutrals | tokens | M | high |
| 4 | M1 Unbox teammate replies (match plan.md) | messages | S | high |
| 5 | P1 Pending permission never folds, needs tint on card | permission | S | high |
| 6 | S1 + S3 One-line quiet chat rows, alpha selection | sidebar | M | high |
| 7 | H1 Plain header title with `…` menu, fewer icons | header | M | high |
| 8 | E1 Centred composer + greeting in empty chat | empty state | M | high |
| 9 | S2 Group chats by project with foldable headers | sidebar | M | high |
| 10 | X1 + T3 + T4 Motion tokens, lighter weights, shadow scale | tokens/motion | S–M | med |

### PR batches

1. **Tokens and motion** (items 3, 10; plus T5, M2, M3): `styles.css`, `ui/index.css`, plan.md
   "Visual system" update. Lands first; everything else reads better on it. ~1–2 days.
2. **Chat stream** (items 1, 4, 5; plus R2–R4, M4): `App.jsx`, `work-line.jsx`, `tool-row.jsx`,
   `fold.jsx`, `action-card.jsx`, `question-card.jsx`, `turn-edits.jsx`. ~2–3 days.
3. **Composer and empty state** (items 2, 8; plus C3): `composer.jsx`, `prompt-input.jsx`,
   `next-steps.jsx`, `starter-prompts.jsx`, `composer-float.js`, `App.jsx` empty branch. ~2 days.
4. **Frame: sidebar, header, side panel** (items 6, 7, 9; plus V1, V2, G1): `Rail.jsx`,
   `rail-store.js`, `Shell.jsx`, `HeaderTools.jsx`, `SessionView.jsx`, `BrowserView.jsx`,
   `page.jsx`. ~2–3 days.

Each batch should be proven with the verify skill (`boot --xvfb`, dark and light screenshots of the
same screens before and after).
