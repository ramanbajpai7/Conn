# 08 — First-run onboarding

Status: settled 2026-12-06. PR 1 (frame and the setup steps) merged (PR #125); PR 2 (first teammate, what it can do, template gallery) merged (PR #126); PR 3 (keep it running, a first thing to do) merged. PR 4 (interactive pass: a guide that talks, Say hello, steps 6 to 8 folded into it) in review. Covers audit items 13 (first-run onboarding) and 14 (teammate
templates) from `docs/plans/ui-pass/audit.md`, PR 4 of that plan.

## Why

A fresh Conn opens as a developer workbench: an empty chat, "Pick a model", a folder rail. Nothing
says Conn is a place to build a team of bots that work for you, which agent CLI it found, whether
that CLI is signed in, or that routines only run while Conn is open. Each of those is set up
somewhere today, but across five settings pages. Onboarding puts them in one walk-through,
one step per screen, and ends with a teammate that is ready and a first thing for it to do.

## Shape

- **Full screen.** The rail, tabs and panes are hidden. The title bar's drag strip and the window
  buttons stay. The page sits on the window background, with a column about 560px wide in the
  middle.
- **One step per screen**, each with:
  - a bot at the top (see Guide);
  - a title of a few words;
  - one sentence;
  - the step's controls;
  - a footer with Back on the left and Continue on the right. Steps that can be skipped also
    get a quiet Skip beside Continue.
- **Progress:** a row of small dots under the title bar, one per step, with the current one
  wider and the step's name beside them ("Look · 3 of 7"). A small copy of the guide stands on
  the current dot and walks to the next one. Dots for finished steps can be clicked to jump back;
  later ones cannot.
- **Keyboard:** Enter continues when the step is complete, Alt+Left goes back, and Tab moves
  through the controls in order. Esc does nothing, so setup can't be dropped by accident.
- **Motion:** steps slide 24px and cross-fade over 220ms; with reduced motion they just
  cross-fade. The guide bot hops on each new step.
- **Leaving early:** "Skip setup" sits at the top right on every step but the last. It asks
  once ("Skip setup? You can run it again from Settings."), then marks setup done and opens Home.

### Guide

Conn's own bot shows the way: a `TeammateBot` with a body of its own (outside the twelve teammate
marks) in the brand colour, about 120px, lively. Its pose follows the step:
- it looks toward the list while agents are being detected;
- it bobs, working, while a check runs;
- it wiggles when a check passes;
- it droops when nothing was found.

From the teammate step on, the guide steps aside and the new teammate's own bot takes its place,
updating live as the name, colour and body change.

**It talks.** A bubble beside the bot, drawn like a tour bubble with its tail pointing at the bot,
carries one line per step and answers what you pick: the agent it found, "Dark it is" for a theme,
the accent's name, a folder added, and from the teammate step on the teammate speaking as itself
("Hi, I am Ada, your researcher"). Confetti bursts round the bot when a teammate is made, a first
job is picked and on Ready; with reduced motion there is none and the bubble only fades in.

## Steps

### 1. Welcome

- **Title:** "Meet Conn"
- **Sentence:** "Build a team of AI teammates that work in your folders, on schedules, and with
  each other."
- **Body:** three small rows with icons: "Teammates you talk to by name", "Routines that run on
  their own", "A computer and a browser they can use".
- **Footer:** Get started. Skip setup is at the top right.

### 2. Your agent

- **Title:** "Pick the agent your teammates run on"
- **Sentence:** "Conn drives the agent CLIs you already have. Your account stays with them."
- **Body:** one row per supported CLI (Claude, Codex, Cursor, Grok, opencode, Copilot), using
  `providerStates()`: logo, name, version, and the signed-in account label when there is one.
  Each row shows one of these states:
  - **Ready:** installed and signed in. Radio-selectable.
  - **Sign in:** installed, no account found. A button opens a small terminal sheet that runs the
    CLI's own login command. When the sheet closes, the row checks again.
  - **Not installed:** the install command in a copyable code chip, plus a "How to install" link
    to the CLI's docs.
- **Detection:** runs on entry, with the guide bobbing; a "Check again" button re-runs it.
- **Selection:** the first Ready row is picked. Continue saves it as `agent.provider`.
- **Model check:** after picking, the step lists the CLI's models ("6 models found"). It sends
  no prompt, so it costs nothing.
- **Nothing Ready:** Continue still works and says "Continue without an agent". The Home banner
  and the composer then point back to Settings › Agents.

### 3. Look

- **Title:** "Make it yours"
- **Body:**
  - a theme picker: System, Light or Dark, each with a small preview tile;
  - the accent colours;
  - a zoom stepper.
- **Applies live**, writing the `appearance.*` settings.
- **Skippable.** It could fold into Welcome (see Open questions).

### 4. Where you work

- **Title:** "Add the folders you work in"
- **Sentence:** "Teammates and project chats start in these. You can add more any time."
- **Body:** a list of added folders and "Add a folder…" (the system picker). Folders under the
  home directory that hold a `.git` folder and changed in the last 30 days are offered as one-click
  suggestions (at most 5, found in the background with a time limit).
- **Writes** to the projects list the rail shows.
- **Skippable.** With no folder, the first teammate gets its own folder (today's default).

### 5. Your first teammate

- **Title:** "Meet your first teammate"
- **Body, part one:** a gallery of templates. Each tile shows the template's bot, a role and a
  one-line pitch. The starting set:
  - **Builder:** writes and changes code in your project.
  - **Tester:** runs the app, checks a change works, reports what broke.
  - **Researcher:** reads the web and your files and writes up what it found.
  - **Writer:** drafts posts, docs and replies in your voice.
  - **Chief of staff:** plans your day, chases the other teammates, keeps a log.
  - **Blank:** start from nothing.
- **Body, part two:** picking a tile opens the face builder below it. It has:
  - name, prefilled from a short list per template (Ada, Milo, Rio…) and free to edit;
  - role;
  - colour (12);
  - body (12 bots);
  - folder, from step 4 (first one) or its own.

  Instructions come from the template and are folded under "What it is told", editable.
- **Bot preview:** the big teammate bot at the top reacts as the fields change. It hops when the
  body changes and looks at the name field while you type.
- **Continue** creates the teammate through the same `teammates.save` the editor uses, with the
  template's suggested skills attached. Conn ships no built-in skills yet, so every template's
  `skills` is empty for now; the field stays for when it does.
- Once a template is picked the gallery folds to one row of chips, so the face and the form stay
  on screen. Going back to this step edits the teammate made, never a second one; a rerun of
  setup clears it and starts from the gallery, with "Skip, I have a team".

### 6. Say hello

- **Title:** "Say hello to {name}"
- **Body:** the teammate's bubble greets you with its name, role and folder. An input ("Say hello
  to {name}") and a one-click "Hi {name}!" chip send a first message, which shows as your bubble.
  The teammate types (its laptop pose and three dots in its bubble) for about a second, then
  answers and offers its template's first jobs as chips. Picking one opens {name}'s chat after
  setup with the words in the composer, unsent.
- **The answer is written by Conn**, not asked of the agent: it comes at once, costs nothing and
  works before any CLI is signed in. The real first reply is the chat setup ends in.
- **Skippable** before the answer; after it, "Continue without a job".

### 7. Ready

- **Title:** "{name} is ready"
- **Body:** the teammate's bot twirls and confetti bursts, with a summary that slides in a row at a
  time (agent, look, folders, teammate, first job), each with a tick. The bubble says the tour is
  next.
- **Footer:** Open {name}'s chat (primary) and Go to Home.
- **Writes** `onboarding.done = true`. The Welcome tour (`src/renderer/ui/tours`) starts once the
  setup screen is gone.

What it can do (memory, learning, the messenger, a computer) and keeping Conn running in the
background were steps of their own until PR 4. Their defaults stand, and they live on the
teammate's Profile and in Settings › Startup and Notifications.

## When it shows

- **On first launch:** when `onboarding.done` is false and the HOME has no teammates and no
  saved projects.
- **Upgrades:** someone updating from a version without onboarding has a settings file, so it is
  marked done without being shown. Existing users are never interrupted.
- **Running it again:** "Run setup again" in Settings › General, and "Set up Conn" in the palette.
  It runs over the existing state. The teammate step offers "Skip, I have a team" when teammates
  exist.
- **Resuming:** quitting mid-way and reopening resumes at the step that was on screen (in
  `onboarding.step`). Anything already saved stays saved: each step writes when you continue,
  not at the end.

## Data

- `src/main/settings.js`: `onboarding: { done: false, step: 0, version: 1 }`. `version` lets a
  later release show only new steps to people who finished an older setup.
- `src/shared/teammate-templates.js` (new) holds the gallery. Audit item 14's New teammate gallery
  and the later Marketplace read the same file. Each template has:
  - `id`, `role`, `pitch`;
  - `names[]`, `color`, `mark`;
  - `instructions`;
  - `skills[]`;
  - `tasks[]`;
  - `routines[]`, each `{ name, prompt, schedule }`.

  `{folder}` in a task or a prompt becomes the teammate's folder name. Blank has plain tasks and
  a daily summary, so a teammate set up by hand still gets chips in step 6. The template picked is
  kept in `onboarding.template`, and the job picked in step 6 in `onboarding.task`.

  The words are Conn's own. Not copied from any other product's templates.
- No new IPC except `onboarding:recentRepos`, the folder suggestions, `onboarding:ownFolder`,
  which makes `~/Conn/<name>` for a teammate with a folder of its own. The folder walk lives in main and is
  capped at depth 3, 5 results and 1.5s. Everything else uses calls that exist today:
  - `settings:set`;
  - `teammates:save` and `teammates:pickFolder`;
  - the providers driver refresh.

## Testing

- **`drive.mjs boot`:** marks onboarding done in the throwaway HOME's settings, so existing test
  runs open where they do now. `boot --onboarding` leaves it off to test this flow.
- **Stand-in agents:** the stand-in CLI reports as installed and signed in. To test the empty
  state, a `--no-agents` flag hides every CLI from the PATH.
- **Drive each step:** in dark and light, at 1280 and 1920 wide, with reduced motion on. Also
  check:
  - Skip setup;
  - resuming after a reload;
  - the upgrade case (an existing settings file without `onboarding`).

## Delivery

Three PRs, each driven and merged before the next.

1. **Frame and the setup steps:** the full-screen shell, the guide bot, progress, Skip and resume,
   plus steps 1–4 and 9. Also the `onboarding` setting, the upgrade rule, "Run setup again", and the
   drive.mjs flags.
2. **Templates and the first teammate:** `teammate-templates.js`, steps 5 and 6, and the template
   gallery in front of New teammate (audit 14).
3. **Running and the first thing:** steps 7 and 8, the test notification, and routine creation
   from a template.
4. **Interactive pass:** the guide's bubble and confetti, the walking progress, Say hello in
   place of steps 6 to 8, and the hand-off to the Welcome tour.

## Decisions (2026-12-06)

1. Look stays its own step.
2. Conn's own bot in the brand colour guides steps 1–4, then the teammate's bot takes over.
3. Sign in runs the CLI's login in a terminal sheet inside the Agent step, then checks again.
4. New installs only. Existing users are marked done and can run setup from Settings or the
   palette.

## Decisions (2026-12-07)

5. Setup is a short journey, under two minutes: seven steps. What a teammate can do, keeping Conn
   running and a first routine leave setup; their defaults stand.
6. Say hello answers with Conn's own words, not the agent's, so it is instant and free and works
   with no CLI signed in.
