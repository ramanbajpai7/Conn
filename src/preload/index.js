'use strict';
const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');

/* With CONN_ROUND_CORNERS=1 the main window on Linux is transparent and draws
   its own round corners (main's ROUND_CORNERS, styles.css html[data-round]);
   without it the window is opaque and square. The corners go square while
   it is maximized or full screen, where a corner would show the desktop. */
if (process.argv.includes('--conn-round')) {
  // The preload runs before <html> exists; mark it the moment it does.
  let state = null;
  const paint = () => {
    const root = document.documentElement;
    if (!root) return;
    root.setAttribute('data-round', '');
    root.toggleAttribute('data-square', !!(state?.maximized || state?.fullScreen));
  };
  const square = (s) => { state = s; paint(); };
  if (document.documentElement) paint();
  else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); paint(); } }).observe(document, { childList: true });
  ipcRenderer.on('win:state', (_e, s) => square(s));
  ipcRenderer.invoke('win:state').then(square).catch(() => {});
}

/* The theme on <html> before the first paint, so the boot splash in
   index.html is drawn in it while the bundle still loads. app.js sets the
   same attribute again once it runs, and owns it from then on. */
{
  let theme = 'dark';
  try {
    const pref = ipcRenderer.sendSync('settings:sync')?.appearance?.theme;
    theme = pref === 'light' || pref === 'dark' ? pref : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  } catch {}
  const mark = () => { if (!document.documentElement.dataset.theme) document.documentElement.dataset.theme = theme; };
  if (document.documentElement) mark();
  else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); mark(); } }).observe(document, { childList: true });
}

const on = (channel) => (cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
};

contextBridge.exposeInMainWorld('conn', {
  bridgeInfo: () => ipcRenderer.invoke('bridge:info'),

  win: {
    action: (action) => ipcRenderer.send('win:action', { action }),
    // Scales the whole app shell: toolbar, rail, chat, files and the terminal
    // text. The preview pane is a separate web contents and keeps its own zoom.
    zoom: (factor) => { webFrame.setZoomFactor(factor); return webFrame.getZoomFactor(); },
    zoomFactor: () => webFrame.getZoomFactor(),
    state: () => ipcRenderer.invoke('win:state'),
    onState: on('win:state'),
  },

  // The Board: every chat in every window, and Claude Code outside Conn.
  board: {
    publish: (cards) => ipcRenderer.invoke('board:publish', { cards }),
    peers: () => ipcRenderer.invoke('board:peers'),
    openPeer: (pid, card) => ipcRenderer.invoke('board:openPeer', { pid, card }),
    outside: () => ipcRenderer.invoke('board:outside'),
    logs: (id) => ipcRenderer.invoke('board:logs', { id }),
    stop: (id) => ipcRenderer.invoke('board:stop', { id }),
    remove: (id) => ipcRenderer.invoke('board:remove', { id }),
    // Another window's Board asked this one to open a chat.
    onOpen: on('board:open'),
  },

  // Saved pipelines, and the runs of them this window may drive.
  pipelines: {
    list: (dir) => ipcRenderer.invoke('pipelines:list', { dir }),
    example: () => ipcRenderer.invoke('pipelines:example'),
    starter: () => ipcRenderer.invoke('pipelines:starter'),
    runs: () => ipcRenderer.invoke('runs:list'),
    saveRun: (run) => ipcRenderer.invoke('runs:save', { run }),
    removeRun: (id) => ipcRenderer.invoke('runs:remove', { id }),
    // The folders runs still need, kept open when the window is full.
    hold: (dirs) => ipcRenderer.invoke('pipelines:hold', { dirs }),
  },

  // First-run setup (specs/08-onboarding.md).
  onboarding: {
    recentRepos: () => ipcRenderer.invoke('onboarding:recentRepos'),
    ownFolder: (name) => ipcRenderer.invoke('onboarding:ownFolder', { name }),
  },
  project: {
    info: () => ipcRenderer.invoke('project:info'),
    // No dir means "ask with the system folder picker".
    open: (opts) => ipcRenderer.invoke('project:open', opts || {}),
    forget: (dir) => ipcRenderer.invoke('project:forget', { dir }),
    // Which of the open folders the right-hand column is showing. Cheap: no
    // chat stops and no shell dies, because the folder being looked at and the
    // folders doing work are different questions.
    focus: (dir) => ipcRenderer.invoke('project:focus', { dir }),
    close: (dir) => ipcRenderer.invoke('project:close', { dir }),
    reorder: (dirs) => ipcRenderer.invoke('project:reorder', { dirs }),
    branches: (dir) => ipcRenderer.invoke('project:branches', { dir }),
    checkout: (dir, name, create) => ipcRenderer.invoke('project:checkout', { dir, name, create: !!create }),
    worktree: (dir, name) => ipcRenderer.invoke('project:worktree', { dir, name }),
    worktrees: (dir) => ipcRenderer.invoke('project:worktrees', { dir }),
    removeWorktree: (dir, target, force) => ipcRenderer.invoke('project:worktree-remove', { dir, target, force: !!force }),
    mergeWorktree: (dir, target) => ipcRenderer.invoke('project:worktree-merge', { dir, target }),
    pushToMain: (dir, target) => ipcRenderer.invoke('project:worktree-push', { dir, target }),
    pushBase: (dir) => ipcRenderer.invoke('project:push-base', { dir }),
    onChanged: on('project:changed'),
  },

  rules: {
    list: (project) => ipcRenderer.invoke('rules:list', { project }),
    remove: (project, rule) => ipcRenderer.invoke('rules:remove', { project, ...rule }),
  },

  phone: {
    card: () => ipcRenderer.invoke('phone:card'),
    renew: () => ipcRenderer.invoke('phone:renew'),
    onCard: on('phone:card'),
  },

  term: {
    create: (opts) => ipcRenderer.invoke('term:create', opts),
    input: (id, data) => ipcRenderer.send('term:input', { id, data }),
    resize: (id, cols, rows) => ipcRenderer.send('term:resize', { id, cols, rows }),
    kill: (id) => ipcRenderer.send('term:kill', { id }),
    onData: on('term:data'),
    onExit: on('term:exit'),
    onUrl: on('term:url'),
  },

  // Dev servers from a project's .claude/launch.json.
  launch: {
    list: (project) => ipcRenderer.invoke('launch:list', { project }),
    start: (project, name) => ipcRenderer.invoke('launch:start', { project, name }),
    stop: (project, name) => ipcRenderer.invoke('launch:stop', { project, name }),
    ensure: (project) => ipcRenderer.invoke('launch:ensure', { project }),
    onChanged: on('launch:changed'),
    onOpen: on('launch:open'),
  },

  // The chat box floating over a full-width page: where its view goes, in
  // window pixels (null hides it), moving the keyboard into it, and closing it.
  composer: {
    float: (place) => ipcRenderer.send('composer:float', place),
    focus: () => ipcRenderer.send('composer:focus'),
    close: (name) => ipcRenderer.send('composer:close', name),
  },

  browser: {
    setBounds: (b) => ipcRenderer.send('browser:bounds', b),
    setVisible: (v) => ipcRenderer.send('browser:visible', v),
    // A preview belongs to a tab in the right column, and a folder can have
    // several. No tab named means the one in the box.
    // `project` is only a hint about who the tab belongs to, for the case where
    // main is making the page before the shell has said which strip it is in.
    action: (action, arg, tab, project) => ipcRenderer.invoke('browser:action', { action, arg, tab, project }),
    // Which preview belongs in the box. The shell owns the strip, so the shell
    // is what says; null means the column is shut or is showing something that
    // is not a preview. `chat` is the chat whose panel the tab is in, which is
    // the chat an agent has to be working for to drive it.
    show: (tab, project, chat) => ipcRenderer.send('browser:show', { tab, project, chat }),
    closeTab: (tab) => ipcRenderer.send('browser:closeTab', { tab }),
    onState: on('browser:state'),
    onConsole: on('browser:console'),
    onRecorded: on('browser:recorded'),
    // Which tab is in the browser's own window, or null once it is back.
    onPopout: on('browser:popout'),
    // An agent asked for a preview in a folder with no tab open for one, so
    // main made the page and minted the id. The shell draws the tab.
    onOpenTab: on('preview:tab'),
    // An agent closed one of its tabs, or main dropped the page behind one.
    // The shell takes the strip row down.
    onTabClosed: on('preview:closed'),
    // Which agent is driving that preview, and taking it back off them.
    driver: (tab) => ipcRenderer.invoke('preview:driver', { tab }),
    seize: (tab) => ipcRenderer.invoke('preview:seize', { tab }),
    handBack: (tab) => ipcRenderer.invoke('preview:handBack', { tab }),
    onDriver: on('preview:driver'),
  },

  // The project folder as a tree. Reads only: nothing here writes to disk.
  files: {
    list: (path, project) => ipcRenderer.invoke('files:list', { path, project }),
    read: (path, project) => ipcRenderer.invoke('files:read', { path, project }),
    search: (query, project) => ipcRenderer.invoke('files:search', { query, project }),
    // The full set of folders the tree currently has expanded, sent whenever it
    // changes so main can reconcile its watches in one go.
    watch: (dirs, project) => ipcRenderer.send('files:watch', { dirs, project }),
    reveal: (path) => ipcRenderer.invoke('files:reveal', { path }),
    openExternal: (path) => ipcRenderer.invoke('files:openExternal', { path }),
    absolute: (path) => ipcRenderer.invoke('files:absolute', { path }),
    onChanged: on('files:changed'),
  },

  // A link sent out of the app to the system browser or mail app.
  links: {
    openExternal: (url) => ipcRenderer.invoke('links:openExternal', { url }),
  },

  // Open, draft, merged or closed, for the PRs a chat opened.
  prs: {
    states: (prs) => ipcRenderer.invoke('prs:states', { prs }),
  },

  chat: {
    // `segments` is a switched chat's run of sessions, which export reads whole.
    export: (id, project, title, lastText, segments) => ipcRenderer.invoke('chat:export', { id, project, title, lastText, segments }),
  },

  // The agent writes what a frame contains. The board reads frames, moves,
  // sizes, copies and trashes whole ones, takes in the frames from before each
  // chat had a board, and saves the exports the person asks for. A board is
  // named by the folder its chat runs in and the chat's board id.
  canvas: {
    frames: (project, canvas) => ipcRenderer.invoke('canvas:frames', { project, canvas }),
    frame: (project, canvas, file) => ipcRenderer.invoke('canvas:frame', { project, canvas, file }),
    patch: (project, canvas, file, geometry) => ipcRenderer.invoke('canvas:patch', { project, canvas, file, geometry }),
    duplicate: (project, canvas, file, at) => ipcRenderer.invoke('canvas:duplicate', { project, canvas, file, at }),
    trash: (project, canvas, files) => ipcRenderer.invoke('canvas:trash', { project, canvas, files }),
    adopt: (project, canvas) => ipcRenderer.invoke('canvas:adopt', { project, canvas }),
    bind: (session, canvas) => ipcRenderer.invoke('canvas:bind', { session, canvas }),
    save: (name, text, project) => ipcRenderer.invoke('canvas:save', { name, text, project }),
  },

  // The editors this machine has, and opening the project folder in one.
  editors: {
    list: (fresh) => ipcRenderer.invoke('editors:list', { fresh: !!fresh }),
    open: (id) => ipcRenderer.invoke('editors:open', { id }),
  },

  // What has changed in the working tree and not been committed. The list is
  // one call, each file's patch is another, because a repo mid-refactor holds
  // more diff than is worth sending at once.
  changes: {
    list: (project, since) => ipcRenderer.invoke('changes:list', { project, since }),
    // context: 'full' for the whole file with the changes in place, 'hunks' for
    // the few lines around each one.
    // since: 'base' compares a worktree with where its branch left the base.
    patch: (path, context, project, since) => ipcRenderer.invoke('changes:patch', { path, context, project, since }),
  },

  // Everything that drives one conversation takes the panel's key for it, so
  // several can run at once and each event finds its way back.
  agent: {
    onActivity: on('agent:activity'),
    // `provider` is which CLI this chat runs on. It rides along on every send
    // because each chat has its own, whatever the picker last said elsewhere.
    // `handoff`, when the message carries one, is { text, items, whole }: see
    // sendTo in useAgent.js. `text` is then only what was typed.
    // `team` is { id } for a teammate's message or reply, so main knows which
    // turn this is (see main/team-messages.js).
    // `routine` is { id } for a routine run's message: its run id (see
    // main/routines.js).
    // `work` is { id } for a project work task (phase 6c): main tells its
    // turn from the person's by it.
    send: (chat, session, text, images, project, provider, handoff, team, routine, work) =>
      ipcRenderer.invoke('agent:send', { chat, session, text, images, project, provider, ...(handoff && { handoff }), ...(team && { team }), ...(routine && { routine }), ...(work && { work }) }),
    interrupt: (chat) => ipcRenderer.invoke('agent:interrupt', { chat }),
    // A Claude chat cut back to just before one of its messages, as a new
    // session. Null when nothing came before it.
    rewind: (chat, session, uuid, project) => ipcRenderer.invoke('agent:rewind', { chat, session, uuid, project }),
    editsSince: (chat, session, uuid, project, provider) =>
      ipcRenderer.invoke('agent:rewind-files', { chat, session, uuid, project, provider, dryRun: true }),
    undoEdits: (chat, session, uuid, project, provider) =>
      ipcRenderer.invoke('agent:rewind-files', { chat, session, uuid, project, provider, dryRun: false }),
    // One subagent, by the id task_started gave it.
    stopTask: (chat, id) => ipcRenderer.invoke('agent:stopTask', { chat, id }),
    background: (chat, toolUseId) => ipcRenderer.invoke('agent:background', { chat, toolUseId }),
    subagent: (session, agentId, project) => ipcRenderer.invoke('agent:subagent', { session, agentId, project }),
    mode: (chat, mode) => ipcRenderer.invoke('agent:mode', { chat, mode }),
    prefs: (chat, prefs) => ipcRenderer.invoke('agent:prefs', { chat, ...prefs }),
    models: (chat, provider) => ipcRenderer.invoke('agent:models', { chat, provider }),
    defaultModelNotice: () => ipcRenderer.invoke('agent:defaultModelNotice'),
    resolveDefaultModel: (keep) => ipcRenderer.invoke('agent:resolveDefaultModel', { keep: !!keep }),
    // `provider` is the CLI the model was picked under: two can share a name.
    setModel: (chat, model, provider) => ipcRenderer.invoke('agent:setModel', { chat, model, provider }),
    // Only what the chat will start its next session on, whatever is running.
    restoreModel: (chat, model, provider) => ipcRenderer.invoke('agent:restoreModel', { chat, model, provider }),
    setProvider: (chat, provider) => ipcRenderer.invoke('agent:setProvider', { chat, provider }),
    // How hard the model thinks. The CLI takes this when a session starts and
    // has no setter for it, so changing it parks this chat when idle and the
    // next message resumes at the new level.
    setEffort: (chat, effort) => ipcRenderer.invoke('agent:setEffort', { chat, effort }),
    // The million-token window is a different name for the same model rather
    // than a setting on it, so this swaps the name.
    setLongContext: (chat, on) => ipcRenderer.invoke('agent:setLongContext', { chat, on }),
    forgetModel: (model) => ipcRenderer.invoke('agent:forgetModel', { model }),
    // Re-reads the shell's PATH. force re-probes every CLI regardless (the
    // button); left off, only a driver whose binary moved or went missing is
    // re-probed (opening a CLI's page, the window regaining focus).
    recheck: (force) => ipcRenderer.invoke('agent:recheck', { force: !!force }),
    reset: (chat, opts = {}) => ipcRenderer.invoke('agent:reset', { chat, idleOnly: !!opts.idleOnly }),
    usage: (chat) => ipcRenderer.invoke('agent:usage', { chat }),
    // One chat's per-model totals, replaced whole, and every chat's summed.
    recordUsage: (chat, provider, models) => ipcRenderer.invoke('usage:record', { chat, provider, models }),
    allUsage: () => ipcRenderer.invoke('usage:all'),
    // Each signed-in plan's windows, and every change to them, for the rail.
    plans: () => ipcRenderer.invoke('usage:plans'),
    onPlans: on('usage:plans'),
    active: (chat, session) => ipcRenderer.send('agent:active', { chat, session }),
    history: () => ipcRenderer.invoke('agent:history'),
    search: (query) => ipcRenderer.invoke('agent:search', { query }),
    transcript: (id, project, { limit, end, provider, whole } = {}) => ipcRenderer.invoke('agent:transcript', { id, project, limit, end, provider, whole }),
    // The sessions a chat that changed agent is made of, oldest first.
    setSegments: (head, segments) => ipcRenderer.invoke('agent:setSegments', { head, segments }),
    // The switched chat a session id belongs to, as { head, segments }, or null.
    segmentsOf: (id) => ipcRenderer.invoke('agent:segmentsOf', { id }),
    resume: (chat, id, project) => ipcRenderer.invoke('agent:resume', { chat, id, project }),
    deleteSession: (id, project) => ipcRenderer.invoke('agent:deleteSession', { id, project }),
    // What deletes left on disk, kept out of the rail. See Settings › Chat.
    hidden: () => ipcRenderer.invoke('agent:hidden'),
    unhide: (session) => ipcRenderer.invoke('agent:unhide', { session }),
    deleteHidden: (session) => ipcRenderer.invoke('agent:deleteHidden', { session }),
    // Marking a chat done. Nothing is deleted: the rail folds it away and the
    // transcript stays exactly where it was.
    complete: (id, done) => ipcRenderer.invoke('agent:complete', { id, done }),
    // Holding a chat at the top of its folder. Same idea as marking one done:
    // the transcript stays where it is, and the mark is only an id.
    pin: (id, on) => ipcRenderer.invoke('agent:pin', { id, pinned: on }),
    // Holding a folder at the top of the rail, keyed by its path.
    pinProject: (dir, on) => ipcRenderer.invoke('agent:pinProject', { dir, pinned: on }),
    // A name the person typed, kept beside the transcript. The first message
    // stays the title until this is set, and deleting the chat drops it.
    rename: (id, title) => ipcRenderer.invoke('agent:rename', { id, title }),
    info: (chat) => ipcRenderer.invoke('agent:info', { chat }),
    decide: (chat, id, decision, input) => ipcRenderer.send('agent:decide', { chat, id, decision, input }),
    onMessage: on('agent:message'),
    onReady: on('agent:ready'),
    onPermission: on('agent:permission'),
    onMode: on('agent:mode'),
    onError: on('agent:error'),
    onClosed: on('agent:closed'),
    onEcho: on('agent:echo'),
    // A phone message for a chat whose handoff only this window holds.
    onPhoneTurn: on('agent:phoneTurn'),
    // Whether that message made it into the chat, so the phone can be told.
    phoneTurnTaken: (id, result) => ipcRenderer.send('agent:phoneTurnTaken', { id, ...result }),
    // The chats with a handoff waiting on their next message, as { head, key }.
    pendingHandoffs: (list) => ipcRenderer.send('agent:pendingHandoffs', { list }),
    // The sessions each open chat ran on, for conn_thread_read, as { key, segments }.
    threadSegments: (list) => ipcRenderer.send('agent:threadSegments', { list }),
    onDecided: on('agent:decided'),
    notify: (note) => ipcRenderer.send('agent:notify', note),
    onReveal: on('agent:reveal'),
    onStderr: on('agent:stderr'),
    onDriver: on('agent:driver'),
  },

  // Files the human hands to the chat. Pictures come back with their bytes so
  // the model can look at them; everything else comes back as a path.
  attach: {
    pick: () => ipcRenderer.invoke('attach:pick'),
    add: (paths) => ipcRenderer.invoke('attach:add', { paths }),
    paste: (dataUrl, name) => ipcRenderer.invoke('attach:paste', { dataUrl, name }),
    // Chromium stopped putting a path on dropped File objects, and this is the
    // sanctioned way back to one.
    pathFor: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  },

  // Speech to text through the command on the Chat settings page. The audio is
  // 16 kHz mono Int16 and never leaves the machine.
  dictation: {
    arm: () => ipcRenderer.invoke('dictation:arm'),
    transcribe: (audio) => ipcRenderer.invoke('dictation:transcribe', { audio }),
    status: () => ipcRenderer.invoke('dictation:status'),
    download: () => ipcRenderer.invoke('dictation:download'),
    onProgress: on('dictation:progress'),
  },

  // Skills and MCP servers, read off disk so the lists draw without a session.
  catalog: {
    info: () => ipcRenderer.invoke('catalog:info'),
    refresh: () => ipcRenderer.invoke('catalog:refresh'),
    skill: (name, enabled) => ipcRenderer.invoke('catalog:skill', { name, enabled }),
    connectors: (enabled) => ipcRenderer.invoke('catalog:connectors', { enabled }),
    mcpToggle: (name, enabled) => ipcRenderer.invoke('catalog:mcpToggle', { name, enabled }),
    mcpReconnect: (name) => ipcRenderer.invoke('catalog:mcpReconnect', { name }),
    mcpLogin: (name) => ipcRenderer.invoke('catalog:mcpLogin', { name }),
    mcpAuth: (name) => ipcRenderer.invoke('catalog:mcpAuth', { name }),
    mcpCliSignedIn: (name) => ipcRenderer.invoke('catalog:mcpCliSignedIn', { name }),
    mcpAddToken: (name, token) => ipcRenderer.invoke('catalog:mcpAddToken', { name, token }),
    mcpTokenPage: (name) => ipcRenderer.invoke('catalog:mcpTokenPage', { name }),
    mcpAdd: (server) => ipcRenderer.invoke('catalog:mcpAdd', server),
    mcpRemove: (name, scope) => ipcRenderer.invoke('catalog:mcpRemove', { name, scope }),
    onChanged: on('agent:catalog'),
  },

  // The one blocking read in the app: the shell needs the theme and the
  // terminal font before its first paint, and an async round trip would show a
  // frame of the wrong one. Everything else here is async.
  // Saved agents the rail lists first: create, edit and remove them, and the
  // tag that says which chat is whose. See main/teammates.js.
  teammates: {
    list: () => ipcRenderer.invoke('teammates:list'),
    create: (teammate) => ipcRenderer.invoke('teammates:create', { teammate }),
    update: (id, teammate) => ipcRenderer.invoke('teammates:update', { id, teammate }),
    remove: (id) => ipcRenderer.invoke('teammates:remove', { id }),
    pickFolder: (dir) => ipcRenderer.invoke('teammates:pickFolder', { dir }),
    tag: (session, teammate, reply, dir, at) => ipcRenderer.invoke('teammates:tag', { session, teammate, reply, dir, at }),
    onChange: on('teammates:changed'),
  },

  // Teammates messaging each other (main/team-messages.js). Main hands a
  // message over on onDeliver and hears back with taken; the window says
  // when a turn a message started ends, and when one leaves a queue unsent.
  team: {
    onDeliver: on('team:deliver'),
    taken: (id, result) => ipcRenderer.send('team:taken', { id, ...result }),
    turnEnded: (chat, id, result) => ipcRenderer.send('team:turnEnded', { chat, id, ...result }),
    removed: (id) => ipcRenderer.send('team:removed', { id }),
    carryOn: (id, go = true) => ipcRenderer.invoke('team:carryOn', { id, go }),
    stopAll: () => ipcRenderer.invoke('team:stopAll'),
    ledger: () => ipcRenderer.invoke('team:ledger'),
    onChanged: on('team:changed'),
    onPause: on('team:pause'),
    onPauseGone: on('team:pauseGone'),
  },

  // The messenger (teammates phase 6c). Cards a teammate showed the person
  // (main/actions.js), answered from any surface through main, and project
  // work (main/delegations.js), handed to the window to start like a run.
  actions: {
    list: (filter) => ipcRenderer.invoke('actions:list', filter || {}),
    answer: (id, answer) => ipcRenderer.invoke('actions:answer', { id, ...answer }),
    refresh: () => ipcRenderer.invoke('actions:refresh'),
    onChanged: on('actions:changed'),
    onDeliver: on('action:deliver'),
    taken: (id, result) => ipcRenderer.send('action:taken', { id, ...result }),
  },
  work: {
    list: (teammate) => ipcRenderer.invoke('work:list', { teammate }),
    stop: (id) => ipcRenderer.invoke('work:stop', { id }),
    tags: () => ipcRenderer.invoke('work:tags'),
    onChanged: on('work:changed'),
    onDeliver: on('work:deliver'),
    onAsk: on('work:ask'),
    onAskGone: on('work:askGone'),
    onTagged: on('work:tagged'),
    taken: (id, result) => ipcRenderer.send('work:taken', { id, ...result }),
  },

  // Routines and the schedule (main/routines.js). Main hands a run over on
  // onDeliver and hears back with taken; the window sends a finished run's
  // reply text, and says when a run's message leaves a queue unsent.
  routines: {
    list: (range) => ipcRenderer.invoke('routines:list', range || {}),
    history: (q) => ipcRenderer.invoke('routines:history', q || {}),
    create: (input) => ipcRenderer.invoke('routines:create', input),
    update: (id, patch) => ipcRenderer.invoke('routines:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('routines:remove', { id }),
    runNow: (id) => ipcRenderer.invoke('routines:runNow', { id }),
    skip: (id, at, undo = false) => ipcRenderer.invoke('routines:skip', { id, at, undo }),
    pause: (on) => ipcRenderer.invoke('routines:pause', { on }),
    counts: () => ipcRenderer.invoke('routines:counts'),
    taken: (id, result) => ipcRenderer.send('routines:taken', { id, ...result }),
    replied: (run, text) => ipcRenderer.send('routines:replied', { run, text }),
    unqueued: (run, why) => ipcRenderer.send('routines:unqueued', { run, ...(why && { why }) }),
    onDeliver: on('routine:deliver'),
    onChanged: on('routines:changed'),
    onEnded: on('routines:ended'),
    onMissed: on('routines:missed'),
    onOpen: on('routines:open'),
  },

  // Each teammate's memory (main/memory.js). onChanged hears { teammate,
  // ids, chat?, review? } whenever notes change.
  memory: {
    entries: (teammate) => ipcRenderer.invoke('memory:entries', { teammate }),
    counts: () => ipcRenderer.invoke('memory:counts'),
    add: (teammate, text) => ipcRenderer.invoke('memory:add', { teammate, text }),
    update: (id, text) => ipcRenderer.invoke('memory:update', { id, text }),
    remove: (id) => ipcRenderer.invoke('memory:remove', { id }),
    pin: (id, on) => ipcRenderer.invoke('memory:pin', { id, on }),
    undo: (items) => ipcRenderer.invoke('memory:undo', { items }),
    forgetAll: (teammate) => ipcRenderer.invoke('memory:forgetAll', { teammate }),
    note: (teammate, prefix) => ipcRenderer.invoke('memory:note', { teammate, prefix }),
    // The note and the blocks apart, so the window can put the teammate's
    // instructions between them (phase 5b, section 6.1).
    parts: (teammate, prefix) => ipcRenderer.invoke('memory:parts', { teammate, prefix }),
    review: (chat, session) => ipcRenderer.invoke('memory:review', { chat, session }),
    // Phase 5b: a note's tier (essential | searchable, which locks it there),
    // its end date (YYYY-MM-DD or '' to clear), restoring an ended note, and
    // the open-work list. work(teammate) lists; workDo acts.
    tier: (id, tier) => ipcRenderer.invoke('memory:tier', { id, tier }),
    until: (id, until) => ipcRenderer.invoke('memory:until', { id, until }),
    restore: (id) => ipcRenderer.invoke('memory:restore', { id }),
    work: (teammate) => ipcRenderer.invoke('memory:work', { teammate }),
    workDo: (teammate, action, { id, text } = {}) => ipcRenderer.invoke('memory:work', { teammate, action, id, text }),
    // Where the review stands for a teammate: { behind, paused: { why, resetsAt } | null, fellBack }.
    reviewState: (teammate) => ipcRenderer.invoke('memory:reviewState', { teammate }),
    onChanged: on('memory:changed'),
    onReviewed: on('memory:reviewed'),
  },

  // Conn's skill library (main/skills/, phase 6). list answers { skills,
  // proposals, undone, counts, settings }; onChanged hears { names,
  // usage?, removed? } and onProposal { id, name, chat, state }.
  skills: {
    list: () => ipcRenderer.invoke('skills:list'),
    get: (name) => ipcRenderer.invoke('skills:get', { name }),
    file: (name, file) => ipcRenderer.invoke('skills:file', { name, file }),
    save: (skill, { from = null, create = false, force = false } = {}) => ipcRenderer.invoke('skills:save', { skill, from, create, force }),
    rename: (from, to) => ipcRenderer.invoke('skills:rename', { from, to }),
    remove: (name) => ipcRenderer.invoke('skills:remove', { name }),
    // With a version: the Undo on a teammate's "Skill saved" line; without:
    // a deleted skill brought back.
    undo: (name, version) => ipcRenderer.invoke('skills:undo', { name, version }),
    enabled: (name, on) => ipcRenderer.invoke('skills:enabled', { name, on }),
    assign: (name, assign) => ipcRenderer.invoke('skills:assign', { name, assign }),
    assignTeammate: (teammate, names) => ipcRenderer.invoke('skills:assignTeammate', { teammate, names }),
    makeMine: (name) => ipcRenderer.invoke('skills:makeMine', { name }),
    versions: (name) => ipcRenderer.invoke('skills:versions', { name }),
    version: (name, version) => ipcRenderer.invoke('skills:versions', { name, version }),
    restore: (name, version) => ipcRenderer.invoke('skills:restore', { name, version }),
    duplicate: (name) => ipcRenderer.invoke('skills:duplicate', { name }),
    export: (name) => ipcRenderer.invoke('skills:export', { name }),
    importScan: (pick, path) => ipcRenderer.invoke('skills:importScan', { pick, path }),
    importApply: (choices) => ipcRenderer.invoke('skills:importApply', { choices }),
    pickFile: () => ipcRenderer.invoke('skills:pickFile'),
    open: (name, reveal = false) => ipcRenderer.invoke('skills:open', { name, reveal }),
    note: (teammate, { prefix = '', native = false } = {}) => ipcRenderer.invoke('skills:note', { teammate, prefix, native }),
    usage: (name) => ipcRenderer.invoke('skills:usage', { name }),
    given: (teammate) => ipcRenderer.invoke('skills:given', { teammate }),
    proposals: (filter = {}) => ipcRenderer.invoke('skills:proposals', filter),
    decide: (id, action, edits = null) => ipcRenderer.invoke('skills:decide', { id, action, edits }),
    search: (query) => ipcRenderer.invoke('skills:search', { query }),
    onChanged: on('skills:changed'),
    onProposal: on('skills:proposal'),
  },

  // Each teammate's history, kept by Conn (main/recall/, phase 5b). status
  // answers the whole picture (model, download, indexing, per teammate);
  // search runs what the teammate's search_history runs; chats pages the
  // kept chats; kept reads one as transcript items. onStatus hears the same
  // shape as status whenever it changes.
  recall: {
    status: () => ipcRenderer.invoke('recall:status'),
    search: (teammate, query, opts = {}) => ipcRenderer.invoke('recall:search', { teammate, query, ...opts }),
    chats: (teammate, { offset = 0, limit = 20 } = {}) => ipcRenderer.invoke('recall:chats', { teammate, offset, limit }),
    kept: (teammate, head) => ipcRenderer.invoke('recall:kept', { teammate, head }),
    // The rollover packet built from a kept chat, for Continue in a new chat.
    packet: (teammate, head) => ipcRenderer.invoke('recall:packet', { teammate, head }),
    wipe: (teammate) => ipcRenderer.invoke('recall:wipe', { teammate }),
    rebuild: (teammate) => ipcRenderer.invoke('recall:rebuild', { teammate }),
    // dry: true answers { turns, calls, model } for the confirm without running.
    reviewAll: (teammate, { dry = false } = {}) => ipcRenderer.invoke('recall:reviewAll', { teammate, dry }),
    download: () => ipcRenderer.invoke('recall:download'),
    pause: (paused) => ipcRenderer.invoke('recall:pause', { paused: !!paused }),
    usage: (days = 30) => ipcRenderer.invoke('recall:usage', { days }),
    onStatus: on('recall:status'),
    onProgress: on('recall:progress'),
  },

  // A chat's session size (main/context-watch.js, main/session-size.js,
  // phase 5b). state answers what the meter says next and the Session size
  // block; compact and fresh act now; manage turns Conn's management of this
  // chat on or off (kept in chat-prefs). onRollover hears { chat, why,
  // packet, carried, total }; onShrunk { chat, kind, ok, why, before, after }.
  session: {
    state: (chat) => ipcRenderer.invoke('session:state', { chat }),
    compact: (chat) => ipcRenderer.invoke('session:compact', { chat }),
    fresh: (chat) => ipcRenderer.invoke('session:fresh', { chat }),
    manage: (chat, on) => ipcRenderer.invoke('session:manage', { chat, on: !!on }),
    onRollover: on('agent:rollover'),
    onShrunk: on('session:shrunk'),
    onState: on('session:state'),
  },

  // Each teammate's computer, a desktop in a local container. See
  // main/computers.js. connectInfo answers { url, password } for a running one
  // and null otherwise; the password is new on every start.
  computers: {
    available: () => ipcRenderer.invoke('computers:available'),
    status: (id) => ipcRenderer.invoke('computers:status', { id }),
    start: (id) => ipcRenderer.invoke('computers:start', { id }),
    stop: (id) => ipcRenderer.invoke('computers:stop', { id }),
    restart: (id) => ipcRenderer.invoke('computers:restart', { id }),
    remove: (id, opts) => ipcRenderer.invoke('computers:remove', { id, volume: !!opts?.volume }),
    size: (id) => ipcRenderer.invoke('computers:size', { id }),
    connectInfo: (id) => ipcRenderer.invoke('computers:connectInfo', { id }),
    viewer: (id, on) => ipcRenderer.invoke('computers:viewer', { id, on: !!on }),
    control: (id, on) => ipcRenderer.invoke('computers:control', { id, on: !!on }),
    thumb: (id) => ipcRenderer.invoke('computers:thumb', { id }),
    checkFolder: (dir) => ipcRenderer.invoke('computers:checkFolder', { dir }),
    library: (id) => ipcRenderer.invoke('computers:library', { id }),
    libraryImage: (id, item, size) => ipcRenderer.invoke('computers:libraryImage', { id, item, size }),
    libraryOpen: (id, item, opts) => ipcRenderer.invoke('computers:libraryOpen', { id, item, reveal: !!opts?.reveal }),
    libraryDelete: (id, item) => ipcRenderer.invoke('computers:libraryDelete', { id, item }),
    // Settings: by computer (`shared` or a teammate's id), not by teammate.
    inventory: () => ipcRenderer.invoke('computers:inventory'),
    setMode: (mode) => ipcRenderer.invoke('computers:setMode', { mode }),
    update: () => ipcRenderer.invoke('computers:update'),
    restartKey: (key) => ipcRenderer.invoke('computers:restartKey', { key }),
    removeKey: (key, opts) => ipcRenderer.invoke('computers:removeKey', { key, volume: !!opts?.volume }),
    onStatus: on('computers:status'),
    onComputer: on('computers:computer'),
    onLibrary: on('computers:library'),
    onBuild: on('computers:build'),
  },

  gmailApp: {
    status: () => ipcRenderer.invoke('gmail-app:status'),
    connect: (connection) => ipcRenderer.invoke('gmail-app:connect', connection),
    cancelConnect: () => ipcRenderer.invoke('gmail-app:cancel-connect'),
    disconnect: (id) => ipcRenderer.invoke('gmail-app:disconnect', id),
    setAccess: (grant) => ipcRenderer.invoke('gmail-app:set-access', grant),
  },
  githubApp: {
    status: () => ipcRenderer.invoke('github-app:status'),
    connect: (connection) => ipcRenderer.invoke('github-app:connect', connection),
    onConnectProgress: on('github-app:connect-progress'),
    cancelConnect: () => ipcRenderer.invoke('github-app:cancel-connect'),
    disconnect: (id) => ipcRenderer.invoke('github-app:disconnect', id),
    setAccess: (grant) => ipcRenderer.invoke('github-app:set-access', grant),
  },
  vault: {
    list: () => ipcRenderer.invoke('vault:list'),
    save: (entry) => ipcRenderer.invoke('vault:save', entry),
    remove: (id) => ipcRenderer.invoke('vault:remove', id),
  },
  // Saves and removes resolve once OpenCode has listed its models again.
  openrouter: {
    status: () => ipcRenderer.invoke('openrouter:status'),
    save: (key) => ipcRenderer.invoke('openrouter:save', key),
    remove: () => ipcRenderer.invoke('openrouter:remove'),
  },
  settings: {
    snapshot: () => ipcRenderer.sendSync('settings:sync'),
    get: () => ipcRenderer.invoke('settings:get'),
    set: (partial) => ipcRenderer.invoke('settings:set', partial),
    reset: () => ipcRenderer.invoke('settings:reset'),
    paths: () => ipcRenderer.invoke('settings:paths'),
    reveal: () => ipcRenderer.invoke('settings:reveal'),
    onChanged: on('settings:changed'),
  },

  keys: {
    // The settings page asks for this while it is listening for a new chord,
    // so the menu does not run the shortcut being replaced.
    capture: (on) => ipcRenderer.send('keys:capture', { on: !!on }),
  },

  // Whether a newer Conn or a newer Claude CLI exists, and fetching the one
  // that matches how this copy was installed.
  updates: {
    info: () => ipcRenderer.invoke('updates:info'),
    check: () => ipcRenderer.invoke('updates:check'),
    whatsNew: () => ipcRenderer.invoke('updates:whatsNew'),
    download: () => ipcRenderer.invoke('updates:download'),
    install: (path) => ipcRenderer.invoke('updates:install', { path }),
    openPage: () => ipcRenderer.invoke('updates:openPage'),
    relaunch: () => ipcRenderer.invoke('updates:relaunch'),
    onProgress: on('updates:progress'),
    onChanged: on('updates:changed'),
  },

  onCommand: on('app:command'),
});
