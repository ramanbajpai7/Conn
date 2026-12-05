# Conn teammate computer, round 2: the Grok Bot feel (addendum to 02-computer.md)

The person wants Conn's teammate computer to feel like a hosted "bot computer" product, while it stays
local (Docker on this machine). Reference behaviour, observed in a proprietary app (do NOT copy its
assets, copy, wallpaper or icons; design an original look with Conn's own tokens):
- each bot's side panel shows a "Computer" card: a live thumbnail plus Awake/Asleep;
- clicking it opens a large viewer over the chat with a bottom pill "Watching | Take control";
- the desktop looks finished: wallpaper, a centred bottom dock with browser, terminal and files, and a clock;
- the browser keeps its logins; the bot does its web work there, and what it makes lands in a Library tab.

Read 02-computer.md (the original spec) and 02-review-findings.md (the verifier's
findings, all still to be fixed) first. Everything there still applies unless changed below.

## 0. Base
- PR #103 is merged into main (merge commit 5ca43b3). Merge origin/main into feat/teammate-computer
  first and resolve conflicts. The branch's tip is cee9201, a WIP commit of your half-done fixes
  (computers-check: 15 pass, 13 fail). Finish or redo that work.

## 1. Fix every verifier finding (blocker, important, minor). Non-negotiable, do this first.

## 2. A finished desktop (computer/ image)
- Keep it light. Suggested: keep fluxbox (or openbox) with a borderless, flat theme matching Conn's
  dark palette; a tint2 panel at the bottom, centred, launcher-only dock (Chromium, Terminal, Files)
  plus a clock at the right; an original wallpaper (a soft gradient generated at build time or a small
  SVG/PNG you author in the repo).
- A nicer terminal than bare xterm (xfce4-terminal or xterm with a proper font and palette) and a good
  UI font (Inter or Noto Sans) with CJK and emoji coverage.
- Chromium: persistent profile in the home volume (logins survive sleep/restart), no first-run,
  default-browser or keyring prompts (use --password-store=basic), opens maximised.
- Desktop 1280x800 by default.

## 3. One computer for the whole team, by default
- New app setting (Settings, a "Computer" section): "One computer for all teammates" (default) or
  "A computer for each teammate". Shared container `conn-computer-shared`, volume `conn-home-shared`.
- In shared mode each teammate's folder is mounted at `/workspace/<safe-slug-of-name>` (validated per
  finding 6), and a teammate's computer_exec runs in its own subfolder.
- Only one teammate drives input at a time: a per-computer input lock. A second teammate's input tool
  waits up to ~30 s, then gets "The computer is busy with <name>. Try again shortly." Screenshots never
  wait. The person's Take control beats everyone (existing rule).
- Per-teammate mode keeps today's behaviour. Switching modes asks to restart the computer(s); never
  deletes volumes silently.
- The same settings section: idle sleep minutes, "Update computer" (rebuild the image, keep the home
  volume), disk used, and "Remove computer" (confirm; shows volume size).

## 4. The teammate side panel
For teammate chats the right column leads with a teammate panel (keep every existing tab reachable;
the native preview rules still hold: strip height never changes, bounds measured correctly):
- Header: avatar, name; tabs **Activity** and **Library**.
- Activity: a **Computer** card: live thumbnail (a screenshot refreshed every ~10 s while the panel is
  visible and the computer awake; no polling when hidden or asleep), status Awake / Asleep / Starting /
  Building with progress / Unavailable + reason; buttons Wake or Sleep.
- Clicking the thumbnail opens the **large viewer**: an overlay covering the chat and right column
  inside the window (Esc or a collapse button exits), noVNC scaled to fit, and a bottom pill
  "Watching | Take control" (becomes "You have control | Hand back"). While the overlay is open, the
  native browser preview must be hidden and restored afterwards with correct bounds.
- The existing docked Screen tab stays available as a tab.
- Library: what this teammate made, newest first, grouped "Today / This week / Earlier": screenshots
  taken with computer_screenshot (save a copy under the Conn data dir per teammate, capped e.g. 200
  files, oldest pruned) and files in the computer's ~/Downloads. Thumbnails; click opens a preview;
  a menu to reveal in folder or delete.
- The rail avatar shows a subtle ring while the computer is awake (from the original spec).

## 5. The computer is the teammate's workplace
- For teammate chats whose teammate has a computer, add a short instruction through the existing
  native channels (Claude append, Codex developer instructions, ACP preamble) saying: you have your own
  Linux computer; do web tasks (sign-ins, forms, research) in its Chromium, where logins persist; use
  /workspace for files; take a screenshot after meaningful steps; ask before payments or anything
  irreversible. Keep the host preview browser for the project's own dev server.
- Add `computer_open` behaviour: if Chromium is running, open a new tab instead of a new window.

## Not in this PR
Routines/schedules, keeping computers running after Conn quits, running computers on a remote
server (DOCKER_HOST/SSH), bot-to-bot messages. Don't build them; leave clean seams.

## Tests
- Extend scripts/computers-check.mjs (fake docker): shared-mode naming, mounts per teammate, input
  lock and the busy message, mode switch, the library cap, every finding's check.
- Extend the real-Docker repro: shared mode with two temp teammates (exec in each subfolder; a file
  from one is not in the other's folder on the host), the dock/wallpaper present (screenshot not
  blank, panel process running), Chromium profile persists across sleep/wake.
- UI repro through the harness: Computer card states, thumbnail refresh only while visible, large
  viewer open/close with preview bounds restored, Take control / Hand back, Library lists a screenshot.
- Screenshots of: the desktop, the side panel, the large viewer, Library (save under /tmp and list them).
