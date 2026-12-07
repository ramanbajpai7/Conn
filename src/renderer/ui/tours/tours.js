/* Every guided tour, by id. A tour is { id, title, summary, trigger, steps }.

   `trigger` says when it starts on its own, once: 'first-run-done' (setup is
   finished and the boot splash is gone) or { area } (the first time that
   part of the app is shown; see tourArea in tour-store.js).

   A step is { id, target, title, body, placement, advance, prepare }.
   - `target` is a data-tour name, found as [data-tour="<name>"], or null for
     a step in the middle of the window with no spotlight.
   - `advance` is 'next' (the Next button), { on: 'click' } (waits for a click
     on the target, which goes through to it), or { until(ctx), hint } (waits
     until it holds; ctx.since('sent') counts messages sent since the step
     began, ctx.has(name) says whether an anchor is on screen).
   - `around` (optional) is an anchor the bubble sits beside instead of the
     target, so a step inside a dialog keeps its bubble off the dialog.
   - `prepare` runs first, to bring the target on screen with the app's own
     commands.

   Anchors are the contract: point only at data-tour names, never at class
   names or words on screen. */
import { setLayout, layout } from '../shell/layout-store.js';
import { setRailFilter } from '../shell/rail-store.js';
import { teammatesState } from '../shell/teammates-store.js';
import { openTeammate } from '../shell/Rail.jsx';
import { runCommand } from '../../app.js';

// The chat in the sheet, with the conversation list beside it.
const showChat = () => {
  window.connChat?.home?.();
  if (!layout.railOpen) setLayout({ railOpen: true });
};

const showTeammates = () => {
  setRailFilter('teammates');
  showChat();
};

// Pipelines, the modal, over whatever is up.
const showPipelines = () => window.connChat?.pipelines?.(true);

export const TOURS = {
  welcome: {
    id: 'welcome',
    title: 'Welcome to Conn',
    summary: 'The spaces, your chats, the side panel and where to find more.',
    trigger: 'first-run-done',
    steps: [
      {
        id: 'hello',
        target: null,
        title: 'Hi, I am Conn’s guide',
        body: 'Let me show you around. It takes about a minute, and you can stop any time.',
        advance: 'next',
        prepare: showChat,
      },
      {
        id: 'lists',
        target: 'spaces-lists',
        placement: 'right',
        title: 'Home, Teammates and Projects',
        body: 'Home shows your whole team at a glance. Teammates and Projects switch the list beside it.',
        advance: 'next',
      },
      {
        id: 'work',
        target: 'spaces-work',
        placement: 'right',
        title: 'Board, Pipelines and Schedule',
        body: 'The Board shows every agent at once. Pipelines run work in steps, and Schedule holds jobs that run on their own.',
        advance: 'next',
      },
      {
        id: 'list',
        target: 'chat-list',
        placement: 'right',
        title: 'Your conversations',
        body: 'Every chat and teammate is listed here. Click one to pick up where you left off.',
        advance: 'next',
        prepare: showChat,
      },
      {
        id: 'composer',
        target: 'composer',
        placement: 'top',
        title: 'Ask your teammate something',
        body: 'Type a question here and send it. I will wait until you do.',
        advance: { until: (ctx) => ctx.since('sent') > 0, hint: 'Send a message to carry on' },
        prepare: showChat,
      },
      {
        id: 'pill',
        target: 'chat-pill',
        placement: 'bottom',
        title: 'Who you are talking to',
        body: 'This says who the chat is with and which folder it works in. In a teammate’s chat, click it to edit them.',
        advance: 'next',
      },
      {
        id: 'panel',
        target: 'side-panel-toggle',
        placement: 'bottom',
        title: 'The side panel',
        body: 'This opens the side panel, where you see what the agent works with. Click it now.',
        advance: { on: 'click' },
        prepare: () => { if (layout.rightOpen) runCommand('hideRight'); },
      },
      {
        id: 'tabs',
        target: 'side-panel-tabs',
        placement: 'bottom',
        title: 'Tabs in the side panel',
        body: 'The browser, files, changes and terminals each open as a tab. The plus opens another.',
        advance: 'next',
        prepare: () => { if (!layout.rightOpen) runCommand('sidePanel'); },
      },
      {
        id: 'marketplace',
        target: 'marketplace',
        placement: 'right',
        title: 'The Marketplace',
        body: 'New teammates, apps to connect and skills to add are all in here.',
        advance: 'next',
      },
      {
        id: 'more',
        target: 'app-menu',
        placement: 'right',
        title: 'That is the tour',
        body: 'Take it again, or another one, from Take a tour in this menu, in Help or in the palette.',
        advance: 'next',
      },
    ],
  },

  teammates: {
    id: 'teammates',
    title: 'Teammates',
    summary: 'What a teammate is, making one, and where its profile lives.',
    trigger: { area: 'teammates' },
    steps: [
      {
        id: 'what',
        target: null,
        title: 'Meet your teammates',
        body: 'A teammate is an agent you talk to by name. It has a job, a folder to work in, and it remembers what you tell it.',
        advance: 'next',
        prepare: showTeammates,
      },
      {
        id: 'new',
        target: 'new-teammate',
        placement: 'right',
        title: 'Make a teammate',
        body: 'Click the plus to start a new one. Nothing is saved until you add it.',
        advance: { on: 'click' },
        prepare: showTeammates,
      },
      {
        id: 'start',
        target: 'teammate-gallery',
        around: 'teammate-editor',
        placement: 'left',
        title: 'Start from a role',
        body: 'Pick a role that is close to what you need, or start from nothing.',
        advance: { until: (ctx) => ctx.has('teammate-who'), hint: 'Pick one to carry on' },
      },
      {
        id: 'who',
        target: 'teammate-who',
        around: 'teammate-editor',
        placement: 'left',
        title: 'A name and a job',
        body: 'Give it a name, and a role that says what it is for. You can change both later.',
        advance: 'next',
      },
      {
        id: 'setup',
        target: 'teammate-full-setup',
        around: 'teammate-editor',
        placement: 'left',
        title: 'Full Claude setup',
        body: 'On, it gets your own Claude setup: plugins, skills and every tool. Off, it starts light and quick.',
        advance: 'next',
      },
      {
        id: 'close',
        target: 'teammate-editor-footer',
        around: 'teammate-editor',
        placement: 'left',
        title: 'Add it, or not yet',
        body: 'Add your teammate now, or close this and come back later.',
        advance: { until: (ctx) => !ctx.has('teammate-editor-footer'), hint: 'Add it or close it to carry on' },
      },
      {
        id: 'row',
        target: 'teammate-row',
        placement: 'right',
        title: 'Your team',
        body: 'Each teammate gets a row here. It shows what they are up to, and a click opens your chat.',
        advance: 'next',
        prepare: showTeammates,
      },
      {
        id: 'profile',
        target: 'teammate-profile',
        placement: 'left',
        title: 'Their profile',
        body: 'The side panel shows who they are, what they remember and the skills they have.',
        advance: 'next',
        prepare: async () => {
          const { active, list } = teammatesState();
          if (!active && list.length) await openTeammate(list[0]);
          if (teammatesState().active) runCommand('teammate', true);
        },
      },
    ],
  },

  pipelines: {
    id: 'pipelines',
    title: 'Your first pipeline',
    summary: 'Run a small pipeline: two bots, one gate, one click each.',
    // Only offered before a first run: the Pipelines page asks for it then.
    trigger: { area: 'pipelines' },
    steps: [
      {
        id: 'what',
        target: 'pipelines-intro',
        placement: 'bottom',
        title: 'Work, passed along',
        body: 'Each bot does one stage in its own chat and hands its reply to the next. Let us run a small one together.',
        advance: 'next',
        prepare: showPipelines,
      },
      {
        id: 'open',
        target: 'pipelines-run',
        placement: 'bottom',
        title: 'Run a pipeline',
        body: 'I saved a small starter in your pipelines folder. It only reads, so nothing changes. Click Run pipeline.',
        advance: { on: 'click' },
        prepare: async () => {
          showPipelines();
          await window.conn.pipelines.starter();
        },
      },
      {
        id: 'pick',
        target: 'pipeline-starter-option',
        around: 'pipeline-dialog',
        placement: 'right',
        title: 'Look around, then Suggest',
        body: 'The first stage stops at a gate, so you read its reply before the second one starts. Click it to choose it.',
        advance: { on: 'click' },
      },
      {
        id: 'start',
        target: 'pipeline-start',
        around: 'pipeline-dialog',
        placement: 'right',
        title: 'Start it',
        body: 'It runs in the folder above. Every stage opens a chat of its own.',
        advance: { until: (ctx) => ctx.since('pipeline-run') > 0, hint: 'Click Start to carry on' },
      },
      {
        id: 'run',
        target: 'pipeline-run',
        placement: 'bottom',
        title: 'There it goes',
        body: 'This is the run. Click a stage any time to watch its chat work.',
        advance: 'next',
        prepare: showPipelines,
      },
      {
        id: 'gate',
        target: 'pipeline-run',
        placement: 'bottom',
        title: 'Your turn at the gate',
        body: 'When Look around is done the run stops here. Read its reply, then press Continue to hand it to Suggest.',
        advance: { until: (ctx) => ctx.since('pipeline-continued') > 0, hint: 'Press Continue when it stops' },
        prepare: showPipelines,
      },
      {
        id: 'done',
        target: 'pipelines-run',
        placement: 'bottom',
        title: 'That is a pipeline',
        body: 'Run it again any time, or write your own as a YAML file in .conn/pipelines/ in a project. This tour stays in Take a tour.',
        advance: 'next',
        prepare: showPipelines,
      },
    ],
  },

  apps: {
    id: 'apps',
    title: 'Connect apps',
    summary: 'Finding an app, connecting it and reading its page.',
    trigger: { area: 'apps' },
    steps: [
      {
        id: 'search',
        target: 'apps-search',
        placement: 'bottom',
        title: 'Find an app',
        body: 'Search by name, or by what you want it to do.',
        advance: 'next',
        prepare: () => window.connChat?.customize?.('apps'),
      },
      {
        id: 'chips',
        target: 'apps-chips',
        placement: 'bottom',
        title: 'Browse by kind',
        body: 'Or narrow the list to one kind of app.',
        advance: 'next',
      },
      {
        id: 'connect',
        target: 'app-connect',
        placement: 'bottom',
        title: 'Connect',
        body: 'This links the app to Conn so your teammates can use it. You sign in on the app’s own page.',
        advance: 'next',
      },
      {
        id: 'open',
        target: 'app-row',
        placement: 'bottom',
        title: 'Look closer',
        body: 'Click an app to open its page.',
        advance: { on: 'click' },
      },
      {
        id: 'info',
        target: 'app-info',
        placement: 'bottom',
        title: 'What it is',
        body: 'Who makes it, how you sign in and what it can do.',
        advance: 'next',
      },
      {
        id: 'back',
        target: 'apps-back',
        placement: 'right',
        title: 'Back to the list',
        body: 'This takes you back to every app. Click it, and you are all set.',
        advance: { on: 'click' },
      },
    ],
  },
};
