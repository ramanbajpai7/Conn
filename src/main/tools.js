'use strict';
// The tool surface itself. The bridge, the MCP server and the agent panel all
// end up here.

const TOOLS = {
  navigate: { args: '{ url }', help: 'Load a URL in the preview pane. Bare ports and hostnames are expanded ("3000" -> http://localhost:3000).' },
  back: { args: '{}', help: 'Go back one entry in history.' },
  forward: { args: '{}', help: 'Go forward one entry in history.' },
  reload: { args: '{}', help: 'Reload the current page.' },
  snapshot: { args: '{ max? }', help: 'Accessibility-style outline of the page with [ref=eN] handles, including same-origin iframes. Start here: refs feed click/fill/hover.' },
  find: { args: '{ query, max? }', help: 'Elements anywhere on the page whose role, name, text, placeholder, value or href contain query, as snapshot lines with [ref=eN]. Cheaper than a whole snapshot.' },
  text: { args: '{ max? }', help: 'Visible text of the page.' },
  html: { args: '{ max? }', help: 'Raw outer HTML.' },
  click: { args: '{ target?, x?, y?, button?, clickCount?, modifiers? }', help: 'Click a ref from snapshot or a CSS selector, or the viewport point x,y, using a real mouse event. clickCount 2 or 3 double or triple clicks; modifiers holds any of shift, ctrl, alt, meta.' },
  drag: { args: '{ from, to, steps? }', help: 'Press at from, move to to in steps with the button held, release. Each end is a ref, a CSS selector or { x, y }.' },
  hover: { args: '{ target }', help: 'Move the mouse over an element.' },
  fill: { args: '{ target, value }', help: 'Set the value of an input, textarea, or contenteditable and fire input/change.' },
  select: { args: '{ target, value }', help: 'Pick an option in a <select>.' },
  type: { args: '{ text, target?, delay? }', help: 'Send real keystrokes, optionally focusing an element first.' },
  press: { args: '{ key }', help: 'Press a key or chord, e.g. "Enter", "ctrl+a", "Escape".' },
  scroll: { args: '{ dy?, dx? }', help: 'Scroll the page by a pixel delta.' },
  scrollTo: { args: '{ target }', help: 'Scroll an element into view.' },
  highlight: { args: '{ target }', help: 'Flash a magenta box around an element so the human can see what you mean.' },
  evaluate: { args: '{ code }', help: 'Run JavaScript in the page and return the result.' },
  waitFor: { args: '{ selector?, ms?, networkIdle?, timeout? }', help: 'Wait for a selector, a delay, or the network to go quiet.' },
  screenshot: { args: '{ fullPage?, target?, name? }', help: 'Capture a PNG and return its path on disk.' },
  record: { args: '{ action, name?, maxSeconds? }', help: 'Make a video of the preview pane. action "start" begins (maxSeconds defaults to 60, at most 120); "stop" ends it and returns the path, the length, and three stills (first, middle, last) saved beside it. No audio, and only the page, not the window.' },
  setViewport: { args: '{ width?, height?, device?, colorScheme?, reducedMotion?, network?, cpu? }', help: 'Emulate iphone-15, pixel-8, ipad or desktop; light/dark media, reduced motion, offline/slow-3g/fast-3g/none network and 1–100× CPU slowdown. Width and height override the preset.' },
  clearViewport: { args: '{}', help: 'Clear device, media, network and CPU overrides.' },
  console: { args: '{ level?, limit? }', help: 'Buffered console messages from the page.' },
  network: { args: '{ limit? }', help: 'Failed and 4xx/5xx requests seen since the last navigation.' },
  state: { args: '{}', help: 'Current url, title, loading state.' },
  devtools: { args: '{}', help: 'Toggle Chrome DevTools on the preview pane.' },
  preview: { args: '{ open? }', help: 'Show or hide the preview pane for the human. Omit open to toggle. Use it to say "look at this".' },
  tabs: { args: '{}', help: 'This chat\'s tabs: id, url, title, which one you drive and which one the human is looking at.' },
  tabNew: { args: '{ url? }', help: 'Open a tab in this chat and drive it from now on. Loads url when given.' },
  tabSelect: { args: '{ tab }', help: 'Drive one of this chat\'s tabs from now on. Ids come from tabs.' },
  tabClose: { args: '{ tab? }', help: 'Close one of this chat\'s tabs. Omit tab for the one you drive.' },
  previewList: { args: '{}', help: 'The dev servers this project lists in .claude/launch.json: name, port, url and whether each is running.' },
  previewStart: { args: '{ name }', help: 'Start a dev server from .claude/launch.json in a terminal tab (unless its port already answers), wait up to 60 s for it, then load its URL in your tab.' },
  batch: { args: '{ actions: [{ tool, ...args }] }', help: 'Run up to 15 of the tools above in order, each asked and run as if called alone. Stops at the first that fails or is refused.' },
};

// Tools that can change or load a page, or give it time to log something.
// Their results, when the caller asks, carry what the page reported after
// them, so checking the console and the network after each one is not a call
// of its own. tabNew reports too when it loads a url (see driveTool).
const CAUSES = new Set(['navigate', 'back', 'forward', 'reload', 'click', 'drag', 'hover', 'fill', 'type', 'press', 'select',
  'scroll', 'scrollTo', 'highlight', 'evaluate', 'waitFor', 'setViewport', 'clearViewport']);

// Input whose result also waits, inside the same report window, for the page
// to stop changing, so the agent's next read sees what the input did.
const SETTLES = new Set(['click', 'drag', 'fill', 'type', 'press', 'select']);

// Tools that act on the chat's set of tabs rather than on a page. They never
// need a pane, so runTool must not go looking for one.
const TAB_TOOLS = new Set(['tabs', 'tabNew', 'tabSelect', 'tabClose']);

// Tools on the project's dev servers in .claude/launch.json. previewStart
// ends on a page, through the navigate main runs for it.
const LAUNCH_TOOLS = new Set(['previewList', 'previewStart']);

async function runTool(name, a, ctx) {
  if (LAUNCH_TOOLS.has(name)) {
    if (!ctx.launch) throw new Error('no window');
    if (name === 'previewList') return ctx.launch.list();
    if (!a.name) throw new Error('name is required: one of the configurations browser_preview_list shows');
    return ctx.launch.start(String(a.name));
  }
  if (TAB_TOOLS.has(name)) {
    if (!ctx.tabs) throw new Error('no window');
    switch (name) {
      case 'tabs': return ctx.tabs.list();
      case 'tabNew': return ctx.tabs.open(a.url);
      case 'tabSelect': return ctx.tabs.select(a.tab);
      case 'tabClose': return ctx.tabs.close(a.tab);
    }
  }
  const pane = ctx.getPane();
  if (!pane) throw new Error('no preview pane is open');
  switch (name) {
    case 'navigate': return pane.navigate(a.url, a);
    case 'back': return pane.back();
    case 'forward': return pane.forward();
    case 'reload': return pane.reload();
    case 'snapshot': return pane.snapshot({ max: a.max });
    case 'find': return pane.find(a.query, a.max);
    case 'text': return pane.text(a.max);
    case 'html': return pane.html(a.max);
    case 'click': return pane.click(a.target ?? a.ref ?? a.selector, a);
    case 'drag': return pane.drag(a.from, a.to, a);
    case 'hover': return pane.hover(a.target ?? a.ref ?? a.selector);
    case 'fill': return pane.fill(a.target ?? a.ref ?? a.selector, a.value ?? a.text ?? '');
    case 'select': return pane.select(a.target ?? a.ref ?? a.selector, a.value);
    case 'type': return pane.type(a.text, a);
    case 'press': return pane.press(a.key, a);
    case 'scroll': return pane.scroll(a.dy, a.dx);
    case 'scrollTo': return pane.scrollTo(a.target ?? a.ref ?? a.selector);
    case 'highlight': return pane.highlight(a.target ?? a.ref ?? a.selector);
    case 'evaluate': return pane.evaluate(a.code ?? a.js ?? a.expression);
    case 'waitFor': return pane.waitFor(a);
    case 'screenshot': return pane.screenshot(a);
    case 'record': return pane.record({ action: a.action, name: a.name, maxSeconds: a.maxSeconds });
    case 'setViewport': return pane.setViewport(a.width, a.height, a);
    case 'clearViewport': return pane.clearViewport();
    case 'console': return pane.consoleLog(a);
    case 'network': return pane.networkLog(a);
    case 'state': return pane.state();
    case 'devtools': return pane.toggleDevTools();
    case 'preview': {
      if (!ctx.showPreview) throw new Error('no window');
      return ctx.showPreview(a.open);
    }
    default: throw new Error(`unimplemented tool ${name}`);
  }
}

module.exports = { TOOLS, TAB_TOOLS, LAUNCH_TOOLS, CAUSES, SETTLES, runTool };
