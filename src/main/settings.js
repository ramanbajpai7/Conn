'use strict';
// Everything the settings page changes, in one JSON file next to the recent
// projects list. Main owns it because the terminal font, the startup folder and
// which claude binary to run are all decided before the renderer exists.
//
// Reads never throw and never block on a missing file: a corrupt settings.json
// falls back to the defaults rather than taking the window down with it.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const { DIR } = require('./projects');
const { defaultKeybindings } = require('../shared/keybindings');
const { DEFAULT_ENGINE } = require('../shared/search-engines');
const { ACCENTS, DEFAULT_ACCENT } = require('../shared/accents');
const { ZOOM_BASE, nearestStep } = require('../shared/zoom');
const { PER_HOUR_MAX } = require('../shared/team-message');

const FILE = path.join(DIR, 'settings.json');

const DEFAULTS = {
  appearance: {
    theme: 'dark',          // system | light | dark
    accent: DEFAULT_ACCENT, // see shared/accents.js
    zoom: 1,
    // Grow the shell on a big window, on top of `zoom` (renderer app.js).
    // Off by default, so the zoom the menu shows is the zoom on screen.
    fitWindow: false,
    // Files written before the shell was drawn at ZOOM_BASE have no marker,
    // and their zoom was measured from a true 100%. See normalize.
    zoomBase: ZOOM_BASE,
  },
  terminal: {
    fontSize: 13,
    fontFamily: '"JetBrainsMono Nerd Font Mono", "JetBrainsMono NFM", "FiraCode Nerd Font Mono", ui-monospace, "Cascadia Code", monospace',
  },
  // The chat pane only: the transcript and the composer, not the rail, the
  // toolbar or the terminal. The size is what reply text is drawn at.
  chat: {
    fontSize: 15,
    // Files written before replies were drawn at 15px have no marker, and their
    // 13 was the old default rather than a choice. See normalize.
    sizeFrom: 15,
    fontFamily: '"Inter Variable", ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif',
  },
  agent: {
    model: '',              // empty means whatever the CLI picks
    // A Claude model saved by the picker. Releases before this one saved the
    // first model listed on every launch, as if it had been picked.
    modelPicked: false,
    // The person answered the notice about an ambiguous old Opus choice.
    defaultModelAcknowledged: false,
    mode: 'ask',
    // How hard the model thinks. Empty means whatever the CLI defaults to,
    // which is not the same as any level we could name here: naming one would
    // pin every chat to today's default and never move.
    effort: '',
    // Which CLI the panel drives. Both are the person's own install; neither
    // ships with Conn. See driver.js and codex-driver.js.
    provider: 'claude',
    // The model each one is set to. Kept apart because a name from one is
    // meaningless to the other, and switching provider should not lose the
    // choice you made on the one you switched away from.
    codexModel: '',
    cursorModel: '',
    grokModel: '',
    opencodeModel: '',
    copilotModel: '',
  },
  notifications: {
    enabled: true,
    // Off, a notification arrives without the system's sound.
    sound: true,
  },
  browser: {
    // DevTools opens in a window of its own rather than docked under the page.
    devtoolsDetached: false,
    // What a typed phrase searches with. See shared/search-engines.js.
    searchEngine: DEFAULT_ENGINE,
    // Ask that engine for suggestions while you type in the address bar. Off
    // sends nothing anywhere; history and bookmarks still complete locally.
    searchSuggestions: true,
    // Keep cookies: 'project' keeps one store per folder on disk, 'shared'
    // one on disk for every folder, 'none' one per folder in memory only.
    cookieMode: 'project',
  },
  startup: {
    reopenProject: true,
    checkUpdates: true,
  },
  // Teammates' computers (computers.js). `mode` is one computer the whole
  // team shares (with an input lock) or one each. One nobody is watching and
  // no agent has used for idleMinutes goes to sleep; its files stay.
  computers: {
    mode: 'shared',
    idleMinutes: 15,
  },
  // Teammates messaging each other (team-messages.js). Off turns the tool
  // away on every path; perHour is the team's budget of teammate-to-teammate
  // turns in any rolling hour, replies included.
  team: {
    messaging: true,
    perHour: 30,
  },
  // Project work (teammates phase 6c, delegations.js): teammates hand work
  // to sessions in the projects the person gave them. perBot is how many run
  // at once per teammate (1 to 4), perHour how many one may start an hour.
  work: {
    on: true,
    perBot: 2,
    perHour: 10,
  },
  // The messenger view of a teammate's chat and the notes that go with it
  // (phase 6c). Off gives a teammate's chat the developer view back.
  messenger: {
    on: true,
  },
  // Routines (routines.js, background.js). Background mode is off until the
  // person turns it on (the owner's decision), and so is starting at login.
  // `toldHidden` is whether the first close into the background was said.
  routines: {
    background: false,
    openAtLogin: false,
    paused: false,
    notifyDone: false,
    toldHidden: false,
  },
  // Teammates' memory (memory.js, memory-review.js). On for everyone; a
  // teammate's own switch can turn it off for that one. `every` is how many
  // finished turns in a chat make a review due, 3 to 20.
  memory: {
    on: true,
    every: 6,
  },
  // Conn skills (phase 6, skills/library.js). `on`: teammates are told about
  // and offered the skills they are given; off, they get no index, no tools
  // and no plugin view, and the library stays. `teammatesSave`: save_skill
  // is offered; off, list_skills and read_skill stay.
  // First-run setup (docs/plans/teammates/specs/08-onboarding.md). `step` is
  // the screen it was on, so a quit mid-way resumes there; `version` lets a
  // later release show only the steps added since.
  onboarding: {
    done: false,
    step: 0,
    version: 1,
    // The teammate setup made, so the steps after it (and a resume) are about
    // that one rather than making another.
    teammate: '',
    // The template it came from, for the hello step's first jobs, and the
    // one picked there: words waiting in its first chat.
    template: '',
    task: '',
  },
  skills: {
    on: true,
    teammatesSave: true,
  },
  // Guided tours (src/renderer/ui/tours). `off` stops tours starting on their
  // own; `done` and `skipped` map a tour's id to when that happened, and a
  // tour in either never starts on its own again. Replay always works.
  tours: {
    off: false,
    done: {},
    skipped: {},
  },
  // Recall (phase 5b): Conn's own copy of every teammate chat, searched on
  // this machine, and sessions kept small. `model` is the embedding model
  // (english, multilingual, or off for keyword search only). `shrinkAt` is
  // the share of the context window at which Conn compacts or starts fresh,
  // and `shrink` how: auto (compact where the agent can), fresh, or off
  // (Conn only watches). `reviewPauseAt` skips review passes while a plan
  // is at least that full; 0 means never. `indexPaused` holds the
  // embedding backlog.
  recall: {
    on: true,
    model: 'english',
    shrinkAt: 70,
    shrink: 'auto',
    idleFresh: true,
    reviewPauseAt: 90,
    indexPaused: false,
  },
  // Which editor the toolbar button opens. Empty until someone picks one, and
  // ignored if that editor is no longer installed.
  editor: {
    id: '',
  },
  codex: {
    // Same as claude.binary below: empty means PATH, or the copy inside the
    // ChatGPT desktop app. A path is for an install neither of those finds.
    binary: '',
    hidden: [],
  },
  claude: {
    // Where the claude the agent runs lives. Empty means whatever is on PATH,
    // which is the answer for anyone who installed it the usual way. A path
    // here is for an install PATH cannot see. See driver.js.
    binary: '',
    // Models the picker leaves out, as for every CLI but OpenCode.
    hidden: [],
  },
  cursor: {
    binary: '',
    hidden: [],
  },
  grok: {
    binary: '',
    hidden: [],
  },
  copilot: {
    binary: '',
    hidden: [],
  },
  opencode: {
    binary: '',
    // Which models the picker lists. Null until someone chooses, which means
    // the ones that run as things are: free, or paid for by an account here.
    shown: null,
    // Every model there was when they chose. One OpenCode adds after that is
    // not on it, and shows by the same rule as before anyone chose.
    seen: null,
  },
  // Optional replacement for Conn's own speech model. Empty uses that model.
  // A command reads a 16 kHz mono WAV at {file} and prints what was said.
  dictation: {
    command: '',
    // Conn's own model when no command is set: tiny, base or small.
    // See builtin-speech.js.
    model: 'base',
    // Respell project words Whisper gets wrong: skills, folder names, tools.
    fixWords: true,
  },
  // The last version each notice was dismissed for, the what's new dialog
  // included. A person who waved away the news about 0.6.0 should not be told
  // about 0.6.0 again every time they open a window; 0.6.1 is news again. Kept
  // here rather than in localStorage so it survives a cleared cache and can be
  // read back from the file.
  notices: {
    app: '',
    claude: '',
    codex: '',
    cursor: '',
    grok: '',
    opencode: '',
    copilot: '',
    whatsNew: '',
  },
  // One chord per command. Empty means the command has no shortcut until
  // someone records one. See shared/keybindings.js for what each id runs.
  keybindings: defaultKeybindings(),
};

const clone = (v) => JSON.parse(JSON.stringify(v));

// The chat font's default before the UI face was Inter. Every write saves the
// whole tree, so files carry it even for people who never picked a font.
const OLD_CHAT_SANS = 'ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif';

// One level deep is all this file is. A section in the file that is no longer a
// section here is dropped, and a key the defaults do not have is ignored, so an
// old file cannot smuggle junk into a new build.
function normalize(raw) {
  const out = clone(DEFAULTS);
  if (!raw || typeof raw !== 'object') return out;
  for (const [section, defaults] of Object.entries(DEFAULTS)) {
    const given = raw[section];
    if (!given || typeof given !== 'object') continue;
    for (const key of Object.keys(defaults)) {
      if (given[key] !== undefined && typeof given[key] === typeof defaults[key]) {
        out[section][key] = given[key];
      }
    }
  }
  // claude.binary named one of two builds back when Conn shipped its own.
  // It holds a path now, and either old word left in place would be shown as
  // one in the settings box and then written back on the next edit.
  if (out.claude.binary === 'bundled' || out.claude.binary === 'path') out.claude.binary = '';
  for (const id of ['claude', 'cursor', 'grok', 'codex', 'copilot']) {
    const hidden = out[id].hidden;
    out[id].hidden = Array.isArray(hidden) ? hidden.filter((v) => typeof v === 'string' && v) : [];
  }
  // The stop shortcut used to be stored as `stop`, empty by default, and the
  // full defaults map wrote that empty string into every settings file. A chord
  // someone recorded under the old id is carried over; the empty one is dropped
  // like any unknown key so the new default reaches them.
  const given = raw.keybindings;
  if (typeof given?.stop === 'string' && given.stop && given.stopTurn === undefined) out.keybindings.stopTurn = given.stop;
  if (!ACCENTS.some((a) => a.id === out.appearance.accent)) out.appearance.accent = DEFAULT_ACCENT;
  // The budget is a count, 0 to PER_HOUR_MAX, whatever a hand edit wrote.
  const perHour = Math.round(Number(out.team.perHour));
  out.team.perHour = Number.isFinite(perHour) ? Math.min(PER_HOUR_MAX, Math.max(0, perHour)) : DEFAULTS.team.perHour;
  const perBot = Math.round(Number(out.work.perBot));
  out.work.perBot = Number.isFinite(perBot) ? Math.min(4, Math.max(1, perBot)) : DEFAULTS.work.perBot;
  const workHour = Math.round(Number(out.work.perHour));
  out.work.perHour = Number.isFinite(workHour) ? Math.min(50, Math.max(0, workHour)) : DEFAULTS.work.perHour;
  const every = Math.round(Number(out.memory.every));
  out.memory.every = Number.isFinite(every) ? Math.min(20, Math.max(3, every)) : DEFAULTS.memory.every;
  if (!['english', 'multilingual', 'off'].includes(out.recall.model)) out.recall.model = DEFAULTS.recall.model;
  if (![50, 60, 70, 80, 90].includes(out.recall.shrinkAt)) out.recall.shrinkAt = DEFAULTS.recall.shrinkAt;
  if (!['auto', 'fresh', 'off'].includes(out.recall.shrink)) out.recall.shrink = DEFAULTS.recall.shrink;
  if (![0, 80, 90, 95].includes(out.recall.reviewPauseAt)) out.recall.reviewPauseAt = DEFAULTS.recall.reviewPauseAt;
  // Starting at login only means something while background mode is on.
  if (!out.routines.background) out.routines.openAtLogin = false;
  if (out.chat.fontFamily === OLD_CHAT_SANS) out.chat.fontFamily = DEFAULTS.chat.fontFamily;
  if (raw.chat && raw.chat.sizeFrom === undefined && out.chat.fontSize === 13) out.chat.fontSize = DEFAULTS.chat.fontSize;
  for (const key of ['done', 'skipped']) {
    const given = out.tours[key];
    const ok = given && typeof given === 'object' && !Array.isArray(given);
    out.tours[key] = ok ? Object.fromEntries(Object.entries(given).filter(([, at]) => typeof at === 'string')) : {};
  }
  // A size someone picked keeps looking the same on the new base; the old
  // default, 1, grows with it.
  const oldZoom = Number(raw.appearance?.zoom);
  if (raw.appearance && raw.appearance.zoomBase === undefined && oldZoom > 0 && oldZoom !== 1) {
    out.appearance.zoom = nearestStep(oldZoom / ZOOM_BASE);
  }
  out.appearance.zoomBase = ZOOM_BASE;
  const shown = out.opencode.shown;
  out.opencode.shown = Array.isArray(shown) ? shown.filter((v) => typeof v === 'string' && v) : null;
  const seen = out.opencode.seen;
  out.opencode.seen = out.opencode.shown && Array.isArray(seen) ? seen.filter((v) => typeof v === 'string' && v) : null;
  return out;
}

class Settings extends EventEmitter {
  constructor(file = FILE) {
    super();
    this.file = file;
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch {}
    this.data = normalize(raw);
    // A settings file from before first-run setup existed is someone already
    // using Conn: they are not walked through it on the update.
    if (raw && typeof raw === 'object' && !raw.onboarding) this.data.onboarding.done = true;
  }

  all() { return clone(this.data); }

  get(section) { return clone(this.data[section] || {}); }

  // Takes a partial tree ({ appearance: { theme: 'dark' } }) and returns the
  // whole thing back, which is what every IPC handler here answers with: the
  // panel never has to guess what the file ended up holding.
  patch(partial) {
    this.data = normalize({ ...this.data, ...merge(this.data, partial) });
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch {}
    this.emit('changed', this.all(), partial);
    return this.all();
  }

  reset() {
    // Resetting the settings is not a new install: setup stays done.
    this.data = { ...clone(DEFAULTS), onboarding: { ...DEFAULTS.onboarding, done: true } };
    try { fs.writeFileSync(this.file, JSON.stringify({ onboarding: this.data.onboarding }, null, 2)); } catch {}
    this.emit('changed', this.all(), null);
    return this.all();
  }
}

function merge(base, partial) {
  const out = {};
  for (const [section, values] of Object.entries(partial || {})) {
    if (!values || typeof values !== 'object') continue;
    out[section] = { ...(base[section] || {}), ...values };
  }
  return out;
}

module.exports = { Settings, DEFAULTS, FILE };
