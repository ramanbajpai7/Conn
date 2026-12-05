# Conn teammate computer: spec (PR 2, stacked on feat/messenger-teammates / PR #103)

Goal: every teammate can have its own complete Linux computer (desktop, browser, terminal, files)
running in a local Docker container. You watch it live in the right column, the agent drives it
with tools, and you can take control and hand it back. Modelled on Rakazo's "bot computer"
(Apache-2.0; borrowing its Dockerfile approach is fine with an attribution comment). Never copy
OpenBot code (PolyForm Noncommercial).

Out of scope: running containers on a remote host or cloud provider, sharing one computer between
teammates, letting a teammate use the host desktop, memory, routines, group chats.

## 1. The image

- `computer/Dockerfile` in the repo, `debian:bookworm-slim` (pin by digest): xvfb, a light window
  manager (xfce4 minimal or fluxbox plus a panel; pick the lighter one that looks decent), x11vnc,
  `websockify` (python3), chromium, xterm (or xfce4-terminal), a file manager (pcmanfm or thunar),
  xdotool, a screenshot tool (scrot or imagemagick `import`), git, curl, python3, ca-certificates,
  fonts with CJK and emoji coverage. Non-root user `conn` (uid 1000), home `/home/conn`.
- An entrypoint script starts Xvfb (1280x800x24), the WM, x11vnc on localhost:5900 with a password
  file from `$CONN_VNC_PASSWORD` (`-rfbauth`, `-localhost`, `-shared`, `-forever`), and websockify
  on 0.0.0.0:6080 → localhost:5900. Nothing else listens.
- Image tag `conn-computer:<hash of computer/ dir>`, so a Dockerfile change rebuilds. Built locally
  on first use with `docker build`. Build progress streams to the UI. No registry pull of Conn's
  own image.

## 2. Lifecycle (main process)

- New `src/main/computers.js` drives the `docker` CLI through `execFile`/`spawn` (no new docker SDK
  dependency). Every argument is passed as an array; never build a shell string.
- States per teammate: `unavailable` (no docker / daemon down / permission denied, with a
  plain-words reason), `absent`, `building`, `starting`, `running`, `sleeping`, `error`.
- Container `conn-computer-<teammateId>`, labelled `app=conn` and `conn.teammate=<id>`. Named volume
  `conn-home-<teammateId>` mounted at `/home/conn`, so files and browser profiles persist across
  sleep and restart. The teammate's folder (`dir`) is bind-mounted read-write at `/workspace` and is
  the working dir.
- Hardening: no `--privileged`, `--cap-drop ALL` plus only what Xvfb/chromium strictly need (prefer
  none; use chromium `--no-sandbox` inside, or a seccomp profile, and say which), `--security-opt
  no-new-privileges`, `--pids-limit`, memory and CPU limits (2 GB, 2 CPUs by default),
  `--shm-size 1g`. Port 6080 is published on `127.0.0.1` only, on a random host port. A fresh
  random VNC password per start, kept in main only and handed to the renderer for that one viewer.
  The container gets no host env vars and no host credentials.
- Wake on demand (opening the Screen tab, or the agent calling a computer tool). Sleep (`docker
  stop`) after 15 idle minutes (no viewer and no tool call), configurable. Quitting Conn stops every
  running computer. Deleting a teammate asks whether to also delete its computer and home volume
  (default keep). Show the disk size of the volume when asking.
- IPC and preload: `window.conn.computers.{status, start, stop, remove, onStatus, connectInfo}`.
  `connectInfo` returns `{ url, password }` only for a running computer of a teammate that exists.

## 3. Agent tools

- A new shared table (like `src/shared/browser-tools.js`): `computer_screenshot`,
  `computer_click {x, y, button?, double?}`, `computer_move`, `computer_drag`, `computer_type {text}`,
  `computer_key {keys}` (xdotool syntax, e.g. `ctrl+l`), `computer_scroll {x, y, direction,
  amount}`, `computer_exec {command, timeoutSec?}` (bash -lc as `conn` in `/workspace`, 60 s default,
  300 s max, output capped like the browser tools), `computer_open {url}` (opens chromium in the
  container).
- Offered only to chats that belong to a teammate with a computer, and only while it can run.
  Expose them the same ways the browser tools are exposed (the in-process tool path in agent.js and
  the MCP server for CLIs that need it); find and follow both.
- Screenshots go back as images, scaled like the browser tool's screenshots (see `modelFit`).
- Permissions: `computer_exec` and every input tool go through Conn's existing permission modes
  exactly like Bash and browser input do (Plan: refused; Ask: asks, with the command or action in
  the card; Auto: allowed unless it matches the dangerous-command rules; Full bypass: allowed).
  Screenshots never ask.
- While the person has control (section 4), input tools and `computer_exec` return "The person has
  control of the computer right now. Wait, or ask them to hand it back." and do nothing.

## 4. Pane UI

- Teammate chats get a new right-column tab kind `computer` ("Screen"), first in the strip, opened by
  default when that teammate's chat opens and its computer is on. Uses noVNC (`@novnc/novnc`, MPL-2.0;
  the one new dependency allowed) in a canvas, scaled to fit, view-only by default.
- A thin bar over the screen: status (Starting… / Running / Sleeping), Take control / Hand back,
  Sleep, and a menu with Restart and Open terminal. "Open terminal" opens a normal Terminal tab whose
  shell is `docker exec -it -u conn -w /workspace <container> bash`, reusing the existing terminal
  plumbing.
- Take control: noVNC goes interactive, the bar shows "You have control", and the agent's input tools
  are refused (section 3) until Hand back. Reuse the hand-back strip's wording and pattern where it
  fits.
- States: unavailable shows the reason and a short fix ("Start Docker", "Add your user to the docker
  group, then sign out and back in"), with no broken canvas. Building shows a progress line. Sleeping
  shows Wake.
- The rail avatar of a teammate whose computer is running gets a small screen glyph or ring
  (subtle).
- The Screen tab must obey the same native-preview rules as the other tabs: switching tabs must not
  break the preview's bounds, and the strip height never changes.

## 5. Teammate editor

- New "Computer" switch (with one line of explanation). It's on by default when Docker is available,
  and disabled with the reason when it's not. Stored as `computer: boolean` on the teammate (migrate:
  missing means false for existing teammates).

## Constraints

- No regressions to PR #103's behaviour or to anything the earlier spec listed (Board, Pipelines,
  phone, worktrees, handoff, pins, permission cards, subagents, preview bounds).
- Linux first. On Windows and macOS, show `unavailable` with "Docker Desktop is needed" when docker
  is missing, and don't crash. You don't need to test them.
- House style: prose comments that explain why, existing shadcn components and tokens, sentence-case
  UI copy without "please", "successfully" or "!".
- Tests:
  - `scripts/computers-check.mjs` with a fake `docker` on PATH that logs argv. Assert the exact
    hardening flags, the 127.0.0.1 publish, the labels, the volume and the bind mount; no shell
    strings; the state machine; idle sleep; the unavailable reasons.
  - A real-Docker repro `scripts/computer-repro.mjs`: build the image, start a computer for a temp
    teammate whose dir is a temp folder, check the screenshot, exec, and that a file written via
    exec appears in the temp dir. Connect noVNC via websockify, take control, hand back, sleep, wake.
    Remove the container and volume it made, even on failure. Only touch containers, volumes and
    images labelled `app=conn` that the repro made; never other containers on the machine.
  - App launches go through the existing harness (Xvfb, throwaway HOME, stub agents) as before.
