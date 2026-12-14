---
name: verify
description: Boot Conn, the Electron app that puts a terminal, an agent chat and a browser pane side by side, on a throwaway HOME and drive it with real mouse and key events, fake agent replies and permission cards, screenshots and video. Use it to prove any UI change in this repo, or whenever a task says to verify, screenshot or record Conn.
---

# Verify Conn

`drive.mjs` in this folder boots one Conn instance and drives it. Every instance gets its own HOME, user-data dir and debug ports, so any number can run at once. By default no real agent runs. You play the agent with `say`, `perm` and `invoke`, and you play the user with `click`, `key` and `type`. With `--claude` the real claude CLI runs instead, against a scripted stand-in for the Messages API. See A real Claude turn.

All commands run from the repo root as `node .claude/skills/verify/drive.mjs <command>`.

This skill runs on Linux only. `stop`, `doctor` and `sessions` read `/proc` to find an instance's processes, and nothing here has been tried on macOS or Windows.

## Launch

You need two things first.

- `node_modules` in the checkout. In a git worktree whose `package-lock.json` matches the main checkout, run `ln -s <main checkout>/node_modules node_modules`. Otherwise run `npm ci`.
- A built renderer. Run `npx vite build`. Run it again after you edit anything under `src/renderer`.

Then boot.

```
node .claude/skills/verify/drive.mjs boot
```

It prints this when the window is up.

```
ready inspect=40637 cdp=39601 boot=4419ms
session /tmp/conn-verify-Qrbzw6
project /tmp/conn-verify-Qrbzw6/shop
```

A toast such as "Codex is out, Update, Later" can appear a few seconds after the window comes up, depending on which CLIs the machine has. It covers the top right of the window. Run `click Later` before any screenshot you keep as evidence.

Copy the `session` path. Every other command needs it as `--session <path>`. Shell variables do not survive between your tool calls, so type the path each time. Use only a session path that your own `boot` printed, or that `sessions` listed for your checkout. Any other folder belongs to another agent.

The instance has one open project, `shop`, a copy of `fixtures/shop` that is also a committed git repo. The window is 1440 by 900. Boot options:

- `--xvfb` runs the window on a hidden X display, so nothing appears on the person's screen. Rendering is in software, and screenshots look the same as from a normal boot. Use it when you run many instances.
- `--root <checkout>` boots a different checkout, such as a trunk worktree, with this same driver.
- `--claude` runs Conn's real Claude session and the claude CLI from your PATH, pointed at `claude-api.mjs` in this folder. No account is used. See A real Claude turn.
- `--onboarding` opens on first-run setup, the way a new install does. Without it the throwaway HOME's settings mark setup done, so a run starts at the app.
- `--tours` leaves guided tours on (src/renderer/ui/tours), so the welcome tour starts once the splash is gone. Without it the throwaway settings turn tours off, so they never cover what a run looks at. `--onboarding` leaves them on too.
- `--no-agents` leaves the folders under your real home off PATH, where every agent CLI installs, so Conn finds none (setup's empty agent step). The throwaway HOME has no CLI accounts either way: a CLI it finds shows as installed and not signed in.

For a one-shot check, `node .claude/skills/verify/drive.mjs --smoke` boots, saves a screenshot of the empty chat, stops, and prints the `ready` line and `png <path>`.

## Doctor

```
node .claude/skills/verify/drive.mjs doctor --session <session>
```

It reads and changes nothing. It prints one `ok` or `FAIL` line per check and exits 1 if any fails. It checks that `build/renderer` exists and is newer than every file under `src/renderer`, then Electron, a display, `ffmpeg`, `sharp`, that the instance's processes are running, that both ports answer, and that the chat window and the agent stand-in are installed. Run it first when something looks off. Without `--session` it checks only what boot needs, and `--root <checkout>` checks another checkout.

## Drive

Pass the instance with `--session <session>` on each command below.

| Command | What it does |
| --- | --- |
| `say <text>` | Shows an assistant reply. Use `-` to read the text from stdin. `--stream <ms>` types it out in chunks, `--size <chars>` sets the chunk size, `--open` leaves the turn running. |
| `perm [tool]` | Announces a tool call and asks permission for it, like the agent does. The tool is `Edit`, `Write` or `Bash`. `--input <json>`, `--id <id>`, `--agent <json>` and `--bare` (no call row) adjust it. Prints the permission id. |
| `decided [id]` | With an id, prints the decision the app sent back (`allow`, `always` or `deny`) and exits 1 if there is none after 3 seconds. Without one, prints every decision. |
| `invoke <tool> [json]` | Calls one browser tool as the agent would. The second argument is one JSON object of the tool's arguments, and it is left out when the tool takes none. See Browser tools. `--actor <json>` acts as a subagent. |
| `click <target>` | A real mouse click. A bare name matches a visible button, link, tab or menu item by its text, `aria-label` or title. `css=<selector>` and `xy=<x>,<y>` also work. It waits up to 3 seconds for the target. The target is looked for in the window, then in the floating chat box (see Full width), and the keyboard moves into whichever it lands in. `--native` clicks through the X server instead, so the window system picks the view under the pointer the way it does for a person. It needs an instance booted with `--xvfb`, and `python3`. |
| `hover <target>` | Moves the mouse onto the target without clicking, with the same targets as `click`. Use it to show what a row shows on hover. |
| `drag <x0> <y0> <x1> <y1>` | A real mouse drag. It presses at the first point, moves to the second in 20 steps, and releases, all as mouse events. Use it on dividers, for example `drag 944 450 824 450` pulls the column divider 120 px left. Find a divider with `js "[...document.querySelectorAll('[role=separator]')].map((e) => JSON.stringify(e.getBoundingClientRect()))"`. |
| `key <chord>` | A real key press, such as `Ctrl+Shift+B`, `Enter`, `Escape` or `Alt+Down`. It goes where the keyboard is: the floating chat box when it has focus, else the window. |
| `type <text>` | Types into the focused element, in the floating chat box when it has focus. `--enter` presses Enter after. Use `-` to read from stdin. |
| `shot` | Saves a PNG of the whole window as a person sees it, with the browser pane's page drawn in at its real bounds, and prints its path. `--out <file>` names it and creates its folder, `--css <selector>` crops to one element, `--no-preview` leaves the pane's page out. |
| `bounds` | Prints the box the renderer last sent for the preview (`ipc`), the native preview's real box (`nativeView`), and the `#paneslot` rectangle (`paneslot`). `match` is true when `ipc` is within 1 px of `paneslot`, and `nativeViewMatch` says the same of `nativeView`. Exits 1 unless `match` is true. |
| `record` | Records the window, with the browser pane's page in it, for `--seconds <n>` (default 10) to `--out <file.mp4>`. `--no-preview` leaves the pane's page out. |
| `js <expression>` | Runs JavaScript in the page and prints the result. `--main` runs it in the main process, where `electron` and `req` are in scope. `--float` runs it in the floating chat box's document. Use it for read-only checks. |
| `sessions` | Lists the instances this checkout's driver booted, with each one's path, start time, ports, and whether a process still runs. It needs no `--session`. |
| `stop` | Ends the instance. See Cleanup. |

`click`, `key`, `type`, `say` and `perm` return after the page has drawn two frames, so a `shot` right after one shows its result. When the result needs longer, such as the Changes list refreshing from git, poll the page with `js` until it appears, then shoot.

The first `say`, `perm` or `invoke` has no chat to talk to, so it types `Hello` into the composer and sends it, which starts one. Pass `--prompt <text>` to `say` to send something else. After that, these commands talk to the newest chat.

### Browser tools

`invoke` drives the page inside the browser pane. Each tool takes one JSON object. A `?` marks an argument you can leave out. These are the shapes in the `TOOLS` table in `src/main/tools.js`, and that table wins if the two disagree.

| Tool | Arguments | Does |
| --- | --- | --- |
| `navigate` | `{"url": "http://localhost:3000/"}` | Loads the URL. A bare port such as `"3000"` is expanded. |
| `snapshot` | `{"max"?: 2000}` | Prints an outline of the page. Each element has a handle such as `[ref=e3]`. |
| `find` | `{"query": "apply", "max"?: 20}` | The snapshot lines anywhere on the page whose role, name, text, placeholder, value or href contain the query, in any case, each with its ref. |
| `click` | `{"target"?: "e3", "x"?, "y"?, "button"?, "clickCount"?, "modifiers"?: ["shift"]}` | A real mouse click. The target is a ref from `snapshot`, written `e3`, or a CSS selector. Without a target, `x` and `y` click that point in the viewport. `clickCount` 2 or 3 sends that many presses, so the page sees `dblclick`. `modifiers` takes `shift`, `ctrl`, `alt` and `meta`. |
| `drag` | `{"from": "e3", "to": {"x": 400, "y": 200}, "steps"?: 10}` | A real mouse drag: press at `from`, move to `to` in steps with the button held, release. Each end is a ref, a CSS selector or a point. |
| `fill` | `{"target": "e2", "value": "SAVE10"}` | Sets an input's value and fires `input` and `change`. |
| `type` | `{"text": "SAVE10", "target"?, "delay"?}` | Real keystrokes, into `target` when given. |
| `press` | `{"key": "Enter"}` | A key or chord, such as `ctrl+a`. |
| `waitFor` | `{"selector"?: "#message.ok", "ms"?, "networkIdle"?: true, "timeout"?: 3000}` | Waits for a selector, a delay, or a quiet network. |
| `text`, `html` | `{"max"?: 300}` | The visible text, or the raw HTML. |
| `evaluate` | `{"code": "document.title"}` | Runs JavaScript in the page inside the pane. `js` runs in Conn's own window instead. |
| `screenshot` | `{"fullPage"?, "target"?, "name"?, "detail"?: "high"}` | Saves a PNG of the page and returns its path, and `model`, the smaller JPEG the agent is sent. |
| `hover`, `scrollTo`, `highlight` | `{"target": "e3"}` | Acts on one element. |
| `select` | `{"target": "e4", "value": "red"}` | Picks an option in a `<select>`. |
| `scroll` | `{"dy"?: 400, "dx"?}` | Scrolls by pixels. |
| `back`, `forward`, `reload`, `state`, `devtools`, `clearViewport` | `{}` | Needs no arguments. |
| `setViewport` | `{"width": 390, "height": 844}` | Emulates a screen size. |
| `console` | `{"level"?, "limit"?}` | The page's console messages. |
| `network` | `{"limit"?}` | Failed requests since the last navigation. |
| `preview` | `{"open"?: true}` | Shows or hides the browser pane. |
| `previewList`, `previewStart` | `{}`, `{"name": "shop"}` | Lists the project's `.claude/launch.json` servers; starts one in a terminal tab, waits for its port and loads it. |
| `tabs`, `tabNew`, `tabSelect`, `tabClose` | `{}`, `{"url"?}`, `{"tab": "<id from tabs>"}`, `{"tab"?}` | Lists, opens, drives and closes this chat's tabs. |

Run these against the shop page, with the URL the terminal printed.

```
node .claude/skills/verify/drive.mjs invoke --session <session> navigate '{"url":"http://localhost:44773/"}'
node .claude/skills/verify/drive.mjs invoke --session <session> snapshot
node .claude/skills/verify/drive.mjs invoke --session <session> fill '{"target":"e2","value":"SAVE10"}'
node .claude/skills/verify/drive.mjs invoke --session <session> click '{"target":"e3"}'
node .claude/skills/verify/drive.mjs invoke --session <session> waitFor '{"selector":"#message.ok","timeout":3000}'
node .claude/skills/verify/drive.mjs invoke --session <session> text
```

The snapshot lists `- textbox "Coupon code" [ref=e2]` and `- button "Apply" [ref=e3]`, and the last command prints the page with `SAVE10 applied: $4.00 off`. Refs keep counting up across navigations and reloads in a tab, so a ref from an earlier page never names something on this one. It prints a `stale ref` error that says to take a fresh snapshot, and `invoke` exits 1. After `click`, `drag`, `fill`, `type`, `press` and `select` the result waits up to a second for the page's requests to finish and its DOM to go 150 ms without a change.

### Reaching things

`key` reaches chords the page handles itself.

| Chord | Opens |
| --- | --- |
| `Ctrl+Shift+B` | The browser pane |
| `Ctrl+Shift+T` | A new terminal tab, focused |
| ``Ctrl+` `` | The terminal pane |
| `Ctrl+Shift+G` | Changes, the uncommitted diff |
| `Ctrl+Shift+D` | The project files |
| `Ctrl+Shift+J` | The console and network drawer |
| `Ctrl+B` | The conversation list (collapse and expand) |
| `Ctrl+K` | The command palette |
| `Ctrl+Shift+K` | The chat box, focused |

Chords the window menu owns, such as `Ctrl+,`, `Ctrl+O`, `Ctrl+Shift+F` and zoom, never reach the page, so `key` cannot press them. Use the app menu instead.

### Where the controls are

There is no menu bar, title-bar toolbar or status bar. The window is a thin spaces rail on the left and one rounded sheet.

- The app menu opens from the Conn mark at the top of the rail: `click "Conn menu"`. It holds New chat, New terminal, Open folder…, Open folder in new window…, Recent and Open this folder in (submenus), Edit and View (submenus, with the old View items such as Preview browser and Project files), `Zoom in`, `Zoom out`, `Reset zoom` (the menu stays open after each, and shows the zoom level), Light or dark, Theme…, Settings…, Copy MCP command, Check for updates…, About, Restart Conn and Quit Conn. Click a submenu's name to open it.
- The rail's buttons: `Home`, `Teammates` and `Projects` (the list beside the chat shows one or the other; either leaves whichever page is up), `Board: every agent at once (Ctrl+Shift+M)`, `Pipelines: runs, and starting one`, and at the bottom one plan meter per signed-in plan (`[data-slot=plan-meter][data-plan=claude|codex]`, with `data-rings`, `data-weekly`, `data-session`; a click opens the Usage modal (`[data-slot=usage-dialog]`, Escape closes it) on that CLI's tab; main pushes them on `usage:plans`, so `js --main "electron.BrowserWindow.getAllWindows()[0].webContents.send('usage:plans', {...})"` stands in for an account), `Marketplace`, `Settings`, and `Usage` only when no plan is metered, plus the update button when an update is ready. `click Teammates` or `click Projects` leaves whichever page is up.
- Pages open in the sheet: Home (`[data-slot=home-page]`) and Board (`[data-slot=board-page]`, `Refresh the board`, `New chat`) keep the conversation list up, and Escape closes them. Settings, the Marketplace, Pipelines, Schedule and Usage are modals over whatever is up, and Escape, their `Close` X or a click outside shuts them: Settings (`[data-slot=settings-dialog]` holding `[data-slot=settings-page]`, a left nav and no Back), the Marketplace (`[data-slot=marketplace-dialog]` holding `[data-slot=customize-page]`; Escape steps out of an app's page or the skill editor first), Pipelines (`[data-slot=pipelines-dialog]` holding `[data-slot=pipelines-page]`, `Run pipeline`), Schedule (`[data-slot=schedule-dialog]` holding `[data-slot=schedule-page]`; Escape puts its routine editor away first) and Usage (`[data-slot=usage-dialog]` holding `[data-slot=usage-page]`, with `Today` / `Last 7 days` / `Last 30 days`, `Overall` and one pill per CLI, `Read again`). Settings' nav: a search box (`[data-slot=settings-search]`, hits in `[data-slot=settings-hits]`, Enter opens the first), You (`Appearance`, `Chat`, `Keyboard`, `Notifications`), This computer (`Terminal`, `Computer and Docker`, `Vault`, `Startup`, `Updates`, `Phone`), Agents (`New chats`, `Permissions`, `Teammates`, and `Agent CLIs`, one page with a tab per CLI: `[data-slot=settings-cli-tabs] [data-cli=<id>]`; its path, version, re-check and custom path are under `Installation`, shut until clicked) and `About` at the bottom. `js "window.connChat.settings('<id>')"` opens a section by id (`appearance`, `chat`, `keyboard`, `notifications`, `terminal`, `computer`, `startup`, `updates`, `phone`, `agent`, `permissions`, `agent-<cli>`, `about`). The Marketplace's nav: `Teammates`, `Apps`, `Skills`, then `MCP servers` and `CLI helpers` under Developer tools, and `Vault` and `Settings` at the bottom, which swap it for Settings. `js "window.connChat.customize('<id>')"` opens it at `templates`, `apps`, `skills`, `mcp` or `agents`.
- The conversation list's top row (`[data-slot=rail-actions]`): `Search`, which opens the palette, and `New`, a menu with New chat, New teammate, New chat in… and Open folder…. In the chats view nothing outside that menu is named exactly New chat, so `click "New chat"` with the menu shut, on the Projects tab, lands on the Projects section's `New chat in…`, which opens the folder picker. Open a new chat with `click New` and then `click "css=[data-slot=dropdown-menu-content] [role=menuitem]:has(svg.lucide-square-pen)"`, which is that menu's New chat whatever the rows are called. Under it, pinned teammates as large faces (`[data-pinned-teammate=<id>]`; pin and unpin from a teammate row's right-click menu) then the list the rail's `Teammates` or `Projects` icon picked (Teammates is where it opens). The Teammates section's own `+` is `css=[data-slot=teammates-fold] ~ button[title="New teammate"]`. Teammate rows are `[data-teammate=<id>]`, chat rows `[data-sidebar=menu-button][title=<chat title>]`: one line each, grouped under their folder's foldable heading (the fold is remembered), with a `Running` or `Needs you` chip only while that is so (`data-state-chip=busy|wait` on the row) and the blue unread dot.
- The chat header: `Sessions (Ctrl+B)` on the left, which puts the conversation list away and brings it back (and `Conversations` in a teammate's chat). With the list put away, resting on `Sessions` floats the list over the sheet's left edge (`[data-slot=popover-content]`), covering the button; `Ctrl+B` docks it again. The header is a drag region except for its buttons. After it comes the title (`[data-chat-pill]`: plain text naming the chat and its folder, or in a teammate's chat a pill, `[data-teammate-pill=<id>]`, whose click opens the editor), with the turn's clock while it runs, then the chat's `…` menu (`More for this chat`, `[data-slot=chat-menu]`) holding Rename, `Export chat`, Copy last reply, Session details, Open in <editor> and an `Open folder in` submenu. Session details (`Hide session details` while it is up), or the header's gauge button (`[data-slot=session-toggle]`, `Session details` / `Hide session details`), hides or shows the Session panel, a column docked on the chat's right that is open by default (`[data-slot=session-float][data-docked]` holding `[data-slot=session-view]`, with `Hide session details`; `localStorage['conn.session.closed']` remembers it hidden). Its sections are `[data-session-section=environment|plan|running|connectors|outputs|prs|places|usage]`; plan rows carry `data-plan-status`, connectors `data-connector`, written files `data-session-file`, and the old overview's rows keep `data-overview-place`, `data-overview-pr` and `data-overview-task`. Where the chat would be left under 480px, and in the Board's chat sheet, it is not docked: the toggle floats it over the chat's top right instead (no `data-docked`), and Escape or a click outside closes that. It replaced the chat overview panel and the side panel's Session tab. On the right sit the Session details toggle and `Show the side panel` / `Hide the side panel`. What an agent is doing to a page is shown on the page itself for a moment, by the overlay view (`src/overlay`, `#act`), not in the header.
- The chat box is one pill: `+` (attach), the text, the mode chip, the model chip, the mic, and the round send button, which is `Stop` while a turn runs. Folder, branch, skills and usage sit under it. A permission or question card reads `<name> needs you`; a bare permission that was answered becomes a centred line such as `Allowed Bash ls`, or, when denied, a card with the command, `Copy command` and `Denied by you`.
- The side panel's views (Browser, Files, Changes, Terminal, Agents, Canvas, Worktrees, and Profile and Computer in a teammate's chat) are in its tab strip's `Open another tab` menu, and in the app menu's View submenu.
- The browser's load state (`Loading preview`, `Preview loaded`, `Preview error`) and the who-drives chip (`… is driving`, `You have control · Hand back`) sit in the browser's own address strip.
- Minimize, Maximize and Close are at the sheet's top right.

Changes lists only uncommitted edits. The project starts clean, so edit a file in the `project` folder first, for example change `<h1>Your cart</h1>` to `<h1>Your basket</h1>` in `index.html`. Then press `Ctrl+Shift+G`. The list takes up to about 2 seconds to fill from git, so wait for it before you shoot. The right column is `section#right`, and this `js` call polls it for 10 seconds and prints `true` once `index.html` is listed.

```
node .claude/skills/verify/drive.mjs js --session <session> "new Promise(async (done) => { for (let i = 0; i < 40; i++) { if (document.querySelector('section#right').innerText.includes('index.html')) return done(true); await new Promise((r) => setTimeout(r, 250)); } done(false); })"
```

### Full width

The browser pane's own menu (`click css=button:has(svg.lucide-ellipsis-vertical)`, then `click "Preview at full width"`) collapses the chat, and the chat box floats over the bottom of the page. It is a separate native view stacked on the page, showing a window the shell opened on itself and titled `Conn composer`, so `document.querySelector` in `js` cannot see it. Use `js --float` for that. `click`, `key` and `type` reach it on their own. A click beside the box reaches the page, so prove which view took a click with `click --native`, and check the page's side of it with `js --main` on the page's web contents. `scripts/p2-composer-float-repro.js` drives all of it.

### The shop fixture

`fixtures/shop` is a cart page with a coupon field (`#coupon`) and an Apply button (`#apply`). `SAVE10` takes $4.00 off a $40.00 total. Its `server.mjs` serves the page on a free port and prints `Local: http://localhost:<port>/`, the line Conn's terminal watches for to offer the page in the browser. To run it the way a person would:

```
node .claude/skills/verify/drive.mjs key --session <session> Ctrl+Shift+T
node .claude/skills/verify/drive.mjs type --session <session> "node server.mjs" --enter
node .claude/skills/verify/drive.mjs js --session <session> "document.querySelector('#terms .xterm-rows').innerText"
```

The terminal opens in the project folder, so the relative path works. The last command prints what the terminal shows, including the URL. Pass that URL to `invoke navigate`, then use the tools above.

### A reply and a permission, end to end

```
node .claude/skills/verify/drive.mjs say --session <session> $'Run it:\n\n```bash\necho hello\n```'
node .claude/skills/verify/drive.mjs perm --session <session> Edit --id p1
node .claude/skills/verify/drive.mjs click --session <session> Allow
node .claude/skills/verify/drive.mjs decided --session <session> p1
```

The reply draws a shell block with Copy and Run buttons. The last command prints `allow`. A permission that was answered draws an `allowed` mark on the row of its call.

### A real Claude turn

Boot with `--claude` when the proof needs what the CLI itself does, such as running a tool, writing a transcript or keeping file checkpoints. Click into the composer and type a prompt. The stand-in API reads the prompt as a script, one step per line, and answers each step with one tool call.

```
edit index.html: <h1>Your cart</h1> => <h1>Your basket</h1>
write notes.txt: first line\nsecond line
read index.html
bash: printf hi > notes.txt
tool mcp__preview__browser_batch {"actions":[{"tool":"snapshot"}]}
wait 20
say: All done.
```

Typed into the composer, the steps go on one line separated by ` ;; `, because `type` cannot put a newline in the composer: `edit index.html: <h1>Your cart</h1> => <h1>Your bag</h1> ;; wait 20`. `edit` reads the file first, because the CLI refuses to edit a file it has not read. `tool <name> <json>` calls any tool by its full name with that input, such as Conn's own browser tools. Its JSON cannot hold ` ;; `, which splits the line there, and a line whose JSON does not parse ends the script with a reply that names the line. `wait 20` holds the next reply 20 seconds, which keeps the turn running so you can press Stop. Paths are relative to the `shop` project the instance booted with, even when the chat runs in another folder such as a worktree. Use absolute paths there, and a `bash:` step (which runs in the CLI's real working directory) to prove where the chat runs. The turn ends with the `say` text, or `Done.`. A prompt with no steps gets `heard: <its last line>` back.

To show a plain prompt in the chat while the turn still follows a script, as for a screenshot, write the steps one per line to `<session>/script.txt` and type any prompt. The stand-in reads that file in place of every prompt until you delete it. The stand-in answers a step in milliseconds, so put a `wait` between steps when you want to catch the turn mid-way. `record` cannot draw the browser pane's page while the agent is driving it (those frames come out black), so for a GIF of a turn take `shot`s at each stage instead.

```
node .claude/skills/verify/drive.mjs boot --xvfb --claude
node .claude/skills/verify/drive.mjs js --session <session> "document.querySelector('#composer [contenteditable=\"true\"]').focus()"
node .claude/skills/verify/drive.mjs type --session <session> "edit index.html: <h1>Your cart</h1> => <h1>Your basket</h1>" --enter
node .claude/skills/verify/drive.mjs click --session <session> Allow
```

The last command answers the CLI's permission card, and `index.html` in the project now says `Your basket`. `decided` lists the answers you gave. `say`, `perm` and `invoke` refuse to run on a `--claude` instance. The CLI keeps its transcripts and checkpoints under `<session>/home/.claude`, and the stand-in API logs its port to `<session>/api.log`. `stop` ends the CLI and the stand-in API with the rest of the instance.

Two more files let you check what a session was told and drive a teammate's memory review. The stand-in appends every request's system text to `<session>/system.log`, one `---` line before each, so `tail` of that file shows what the newest session was told (a teammate's `<conn-memory>` block, its skills note, its instructions). A request whose system text has the line `Conn memory review` is Conn's review pass (`src/shared/memory.js`): the stand-in answers it with the contents of `<session>/review.txt` when that file exists, such as `{"add":["The shop sells loose-leaf tea."],"replace":[]}`, and with `{"add":[],"replace":[]}` when it does not, and appends `review model=<the model asked for>` to `<session>/api.log`. Delete `review.txt` when the test is done with it. It also appends each review's last user message (the turns it read) to `<session>/review.log`, one `---` line before each.

`<session>/request.log` shows what each request offered and carried, one `---` line before each: `tools:` with the names of the tools offered, `deferred:` with the ones the CLI holds behind ToolSearch (such as `TodoWrite`, `WebFetch` and most browser tools), `user:` with the start of the last user message, and one `reminder:` line per `<system-reminder>` in it. Claude lists the skills it loaded in a reminder, so `grep conn-skills:weekly-report <session>/request.log` tells whether a teammate's Conn skills reached the session (phase 6), and the `user:` line shows how a `/<skill>` message from the composer went out (`/conn-skills:<name> …` on Claude).

A step `ctx <tokens>` makes every request answering that prompt report `<tokens>` of input, so Conn's context watch and the CLI see a full window (`ctx 150000 ;; say: Long answer.`). A request whose last user message holds the CLI's compaction prompt (`Your task is to create a detailed summary of the conversation so far`) is answered with `<summary>Stand-in summary.</summary>` and logged as `compact model=<model>` in `api.log`, and the requests after it report 2,000 tokens of input until the next `ctx`.

## Evidence

A proof shows the action and the state it caused, not only the last screen. Follow these rules.

- Use the real path. Press the key, click the button. Do not set app state with `js` and call that a pass.
- Look at every PNG before you rely on it. Open it with the Read tool.
- Check side effects next to the pixels. `decided`, `bounds`, and the files in `project` say what the app did, and a screenshot may not.
- Save screenshots where your task says. `--out` creates any missing folders on the way. Without an instruction, `shot` writes to `/tmp/verify-evidence/`, which `stop` leaves alone. Name each file for the claim it proves.

Two things about pictures.

- The browser pane is a native view laid over the window, which a plain capture of the window leaves out. `shot` and `record` take the pane's page from the main process and lay it over the window at the pane's real bounds, using `sharp` from the checkout's `node_modules`, so one image or video shows the page above the terminal. Only the view the shell placed in the box counts, so a view the app borrows for a moment to screenshot a hidden tab is never drawn. They leave the page out when a person would not see it, which is when no pane is open, the shell has hidden it behind a menu (the shell paints its own still there), or it is parked off the window. Pass `--no-preview` to leave it out anyway. The floating chat box is drawn on top too, wherever it is. `invoke screenshot` returns the page alone and prints the PNG path.
- `record` blocks for the whole duration, so start it in the background and drive while it runs. Here `reply.txt` is any text file of about 1,500 characters, which at 250 ms per 40-character chunk streams for about 10 seconds.

```
node .claude/skills/verify/drive.mjs record --session <session> --seconds 10 --out /tmp/verify-evidence/run.mp4 &
node .claude/skills/verify/drive.mjs say --session <session> - --stream 250 < reply.txt
wait
```

The frames come from the page's screencast and are written to `ffmpeg` on a fixed clock, so the MP4 is as long as `--seconds`. While the browser pane is showing, `record` writes no frame until the first one with the pane's page in it is ready. If that takes longer than 15 seconds, or the recording's length when that is longer, it stops, deletes the partial file, exits 1 and names the cause. The same limit covers connecting to the window and starting the screencast, and `--bound <ms>` changes it. If `ffmpeg` dies, is killed or is missing, `record` exits 1 and prints no path. A busy machine can make a recording start a few seconds late. Check it with `ffprobe -v error -show_entries format=duration -of csv=p=0 run.mp4`. Pull a still from it with `ffmpeg -i run.mp4 -frames:v 1 first.png`.

## Cleanup

```
node .claude/skills/verify/drive.mjs stop --session <session>
```

It prints `stopped` and exits 0 when the instance is gone. If a process survives `SIGKILL` it exits 1 and names the process ids, and the session folder stays.

Run it when you finish and after every failed attempt. It ends every process that belongs to the instance and deletes the session folder, which holds the HOME, the user-data dir and the project copy. Screenshots and videos you saved elsewhere stay. For an instance booted with `--xvfb` it also removes the `xvfb-run.*` folder in the temp dir that the instance's own Xvfb names, which killing `xvfb-run` leaves behind.

`stop` works in two steps. It first signals the whole process group that `boot` started, `SIGTERM` and then `SIGKILL`, so Electron, its helpers and a terminal's jobs go together. It does that only while the group's leader has this session's `--user-data-dir` on its command line, so a hand-edited state file cannot aim the signal at another group. It then looks for stragglers and signals them by pid. The app launches provider agents into process groups of their own, and Codex starts a `git fetch` at startup that can outlive the app and keep a debug port bound, so a group kill alone misses them.

A process counts as a straggler only when the session's folders name it.

- `--user-data-dir=<session>/userdata` is on its command line, which marks Electron and its helpers.
- Its command line has a path under `<session>/home/`.
- It inherited `HOME=<session>/home`.
- Its working directory is inside the session.

`stop` refuses a session folder that is not a `conn-verify-*` folder directly under the temp dir, or whose state file names a home or user-data dir other than its own, or a pid that is not a real process id. It signals nothing and deletes nothing in that case. It never matches on a program name, and it never signals the shell or tool that ran `stop`, even when that shell stands in the project folder. Do not run `pkill` or `killall`, because the person who owns this machine runs Conn too.

If you lost the session path, run `node .claude/skills/verify/drive.mjs sessions`. It lists only the instances whose state file this checkout's driver wrote, so it never shows another checkout's lanes. If another agent shares your checkout, the start time tells your instances apart. Stop the ones you booted. Do not look for sessions in `ps` or under `/tmp`.

## Gotchas

- `perm` records the answer in the main process. Nothing runs the tool, so an allowed `Edit` does not change the file.
- `click` takes the first visible match, exact text before partial. If another element sits on top of the point, it prints a warning and the click lands on that element, as it would for a person.
- Boot turns off Chromium's throttling of covered and background windows, so instances that overlap on one screen still paint and tick.
- Ports come from the OS (`--inspect=0` and `--remote-debugging-port=0`). Read them from the `boot` output. They are in `<session>/session.json` as `inspect` and `cdp`, and the app's own log is `<session>/app.log`.
- The module exports the same commands, so a script can `import { boot, say, perm, invoke, click, key, type, shot, bounds, record, stop, sessions } from './drive.mjs'`. `boot()` returns the session object and every other function takes it first.
- When the checkout is a worktree, edits to `src/main` need a fresh `boot`. Edits to `src/renderer` need `npx vite build` and a fresh `boot`.
