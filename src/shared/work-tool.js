'use strict';
/* Project work (teammates phase 6c, spec section 6): a teammate hands real
   engineering work to a project session, a plain project chat Conn starts in
   the background in a folder the person gave it. Three tools, one
   definition, read by every path the way team-message.js is.

   start_project_work returns at once. The session's result comes back to the
   teammate as a new message, a <conn-work> report, which main writes when the
   session's turn ends (main/delegations.js). */
const { wrapBlock, splitBlock } = require('./conn-block');

const START = 'start_project_work';
const STATUS = 'project_work_status';
const STOP = 'stop_project_work';
const NAMES = [START, STATUS, STOP];
const ROUTES = new Set(NAMES);
// `conn work [teammate]`, the terminal's read-only list.
const WORK_ROUTE = 'project_work';

const LIMITS = Object.freeze({
  task: 8000,
  title: 60,
  perBot: 2,
  perBotMax: 4,
  perHour: 10,
  perHourMax: 50,
  across: 4,
  followUps: 5,
  waitMs: 30 * 60 * 1000,
  projects: 12,
  report: 8000,
  last: 2000,
  statusText: 600,
});
const ID = /^dlg_[0-9a-f]{8}$/;

const DESCRIPTIONS = {
  [START]: 'Start engineering work in one of your projects: a separate session works in that project\'s folder with the task you give it. '
    + 'It returns at once; the session\'s result comes back to you as a new message. Give the whole task, with everything the session needs. '
    + 'Pass work (a dlg_ id) to send a follow-up to the same session instead.',
  [STATUS]: 'How your project work stands: one piece by its dlg_ id, or all your open and recent work.',
  [STOP]: 'Stop a piece of project work by its dlg_ id: its running turn stops, or it leaves the queue.',
};

function schema(name, z) {
  if (name === STATUS) return { work: z.string().optional().describe('A dlg_ id; leave out for all your work.') };
  if (name === STOP) return { work: z.string().describe('The dlg_ id of the work to stop.') };
  return {
    project: z.string().describe('One of your projects, by name.'),
    task: z.string().describe('Everything the session needs to do the work.'),
    title: z.string().optional().describe('A few words for the line the person sees, such as "Rename the heading".'),
    work: z.string().optional().describe('A dlg_ id to continue that work in the same session.'),
  };
}

const WORK_NAME = /^(?:mcp__(?:preview|conn)__|conn-|conn_)?(start_project_work|project_work_status|stop_project_work)$/;
const workTool = (name) => {
  const m = typeof name === 'string' ? WORK_NAME.exec(name) : null;
  return m ? m[1] : null;
};

// ------------------------------------------------------------- projects

// The folder's last part. No `path` here: the window reads this file too.
const baseName = (dir) => String(dir || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(dir || '');

/* The project a name stands for: its name, case and spaces aside, else the
   folder's last part. */
function matchProject(list, name) {
  const want = String(name || '').trim().toLowerCase();
  if (!want) return null;
  const all = Array.isArray(list) ? list : [];
  return all.find((p) => String(p.name || '').trim().toLowerCase() === want)
    || all.find((p) => baseName(p.dir).toLowerCase() === want)
    || null;
}

// ------------------------------------------------------------- results

const NOT_STARTED = 'Not started: ';
const NOT_SENT = 'Not sent: ';
const notStarted = (why) => `${NOT_STARTED}${why}`;
const isRefusal = (text) => /^Not (started|sent|stopped|found): /.test(String(text || ''));

const names = (list) => list.map((p) => p.name).join(', ');
const REFUSE = {
  notTeammate: () => notStarted('only a teammate\'s chat can start project work.'),
  terminal: () => notStarted('a terminal has no teammate to start work for.'),
  off: () => notStarted('project work is off in Conn\'s settings.'),
  plan: () => notStarted('plan mode does not start work.'),
  none: () => notStarted('the person has not given you any projects. Do it yourself if it is small, or tell the person what you would need.'),
  unknown: (name, list) => notStarted(`"${name}" is not one of your projects. Yours: ${names(list)}. Ask the person with ask_person if it is unclear.`),
  gone: (p) => notStarted(`the folder of ${p.name} (${p.dir}) is not there any more.`),
  empty: () => notStarted('the task is empty.'),
  tooLong: () => notStarted(`keep the task under ${LIMITS.task} characters; put long material in a file in the project and name it.`),
  hour: (n, at) => notStarted(`you have started ${n} pieces of work this hour.${at ? ` The next frees at ${at}.` : ''}`),
  followUps: (n) => `${NOT_SENT}you have continued this work ${n} times without the person. Tell them where it stands.`,
  unknownWork: (id) => `${NOT_SENT}there is no work ${id} of yours. project_work_status lists it.`,
  chatGone: () => `${NOT_SENT}that work's chat is gone; start new work.`,
  undelivered: (p, why) => notStarted(`Conn could not open ${p} (${why}).`),
};

const startedText = ({ id, project, title }) => `Started in ${project}: "${title}" [${id}]. A separate session is doing it; its result comes back to you as a new message. Tell the person briefly, then end your turn.`;
const queuedText = ({ id, project, title, running }) => `Queued in ${project}: "${title}" [${id}]. You have ${running} ${running === 1 ? 'piece' : 'pieces'} of work running; it starts when one finishes.`;
const continuedText = ({ id, project, title, busy }) => `Sent to the session working on "${title}" in ${project} [${id}].${busy ? ' It is busy, so this waits in its queue.' : ''}`;

const idOf = (text) => {
  const m = /\[(dlg_[0-9a-f]{8})\]/.exec(String(text || ''));
  return m ? m[1] : null;
};

const STATE_WORDS = {
  queued: 'queued', starting: 'starting', working: 'working', waiting: 'waiting for the person',
  idle: 'finished', failed: 'failed', stopped: 'stopped', removed: 'removed',
};

/* project_work_status's answer. */
function statusText(entries, now = Date.now()) {
  if (!entries.length) return 'You have no open or recent project work.';
  const ago = (t) => {
    const m = Math.max(0, Math.round((now - t) / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return `${h} h ago`;
  };
  return entries.map((e) => {
    const last = String(e.lastText || '').trim().slice(0, LIMITS.statusText);
    return [
      `- ${e.id} "${e.title}" in ${e.project?.name}: ${STATE_WORDS[e.state] || e.state}, started ${ago(e.at)}, ${e.turns?.length || 0} ${e.turns?.length === 1 ? 'turn' : 'turns'}`,
      ...(e.reason ? [`  ${e.reason}`] : []),
      ...(last ? [`  Last: ${last.replace(/\n+/g, ' ')}`] : []),
    ].join('\n');
  }).join('\n');
}

// ------------------------------------------------------------- the blocks

const TASK = 'conn-work-task';
const REPORT = 'conn-work';

function wrapTask({ id, from, title, task }) {
  return wrapBlock(TASK, { id, from, title }, `${from}, a teammate, handed you this task. Work in this folder as you normally would. `
    + `When you finish, end with a short summary of what changed and anything the person must do; it goes back to ${from}.`, task);
}

function splitTask(message) {
  const b = splitBlock(TASK, message);
  if (!b || !ID.test(b.attrs.id || '')) return { task: null, text: typeof message === 'string' ? message : '', rest: '' };
  return { task: { id: b.attrs.id, from: b.attrs.from || '', title: b.attrs.title || '' }, text: b.text, rest: b.rest };
}

/* The report the teammate gets when a turn its work started has ended. */
function reportBody({ state, project, text, files = [], error = '', by = 'person' }) {
  const said = String(text || '').trim();
  const cut = said.length > LIMITS.report ? `${said.slice(0, LIMITS.report)}\n… cut at ${LIMITS.report} characters.` : said;
  const filesLine = files.length ? `\nFiles changed: ${files.join(', ')}` : '';
  if (state === 'stopped') return `${by === 'bot' ? 'You stopped it.' : 'The person stopped it.'}${cut ? `\nIts last message:\n---\n${cut}` : ''}${filesLine}`;
  if (state === 'failed') return `It ended with an error: ${String(error || 'it broke off').trim()}${cut ? `\nIts last message:\n---\n${cut}` : ''}${filesLine}`;
  return `${cut || '(It finished without writing a summary.)'}${filesLine}`;
}

function wrapReport({ id, project, title, state, body }) {
  const lead = state === 'done'
    ? `The work you started in ${project} finished. Its last message:`
    : state === 'stopped' ? `The work you started in ${project} was stopped.` : `The work you started in ${project} did not finish.`;
  return wrapBlock(REPORT, { id, project, title, state }, lead, body);
}

function splitReport(message) {
  const b = splitBlock(REPORT, message);
  if (!b || !ID.test(b.attrs.id || '')) return { report: null, text: typeof message === 'string' ? message : '', rest: '' };
  return {
    report: { id: b.attrs.id, project: b.attrs.project || '', title: b.attrs.title || '', state: b.attrs.state || 'done' },
    text: b.text,
    rest: b.rest,
  };
}

// ------------------------------------------------------------- the note

const short = (dir) => String(dir || '').replace(/^\/home\/[^/]+/, '~').replace(/^\/Users\/[^/]+/, '~');

/* What a teammate is told about its projects, the same words on every
   channel (spec section 8). */
function workNote({ projects = [], prefix = '' } = {}) {
  if (!projects.length) {
    return 'You have no projects to hand work to; do small things yourself and tell the person when something needs a project.';
  }
  const list = projects.map((p) => `${p.name} (${short(p.dir)})`).join(', ');
  return `Your projects: ${list}. Any change to a project's files, however small (a README line, a config value, a one-line fix), `
    + `goes to a project session: call ${prefix}${START} with the project and the whole task, with everything the session needs. `
    + 'You do not write in a project yourself, and Conn refuses it if you try. '
    + 'Do these yourself: answer, read the code to understand it or plan, remember, set up routines. '
    + 'Once work has started, tell the person in one short line what you started. Conn shows them the session\'s progress live in this chat, '
    + `so do not call ${prefix}${STATUS} just to report progress. `
    + 'When the session needs the person (a permission or a question), its card appears in this chat for them to answer; you never approve anything. '
    + `When they ask for more on work that is under way or done, send it to the same session: ${prefix}${START} with work set to its dlg_ id. `
    + `If you can't tell which project a request is for, ask with ${prefix}ask_person (choice). `
    + 'When work comes back, tell the person in a sentence or two what changed and anything they need to do.';
}

module.exports = {
  START, STATUS, STOP, NAMES, ROUTES, WORK_ROUTE, LIMITS, ID, DESCRIPTIONS, schema, workTool, matchProject, baseName,
  NOT_STARTED, notStarted, isRefusal, REFUSE, startedText, queuedText, continuedText, idOf, STATE_WORDS, statusText,
  wrapTask, splitTask, reportBody, wrapReport, splitReport, workNote,
  TASK_TAG: TASK, REPORT_TAG: REPORT,
};
