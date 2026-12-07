'use strict';
/* create_teammate from the lead's chat (shared/hire-tool.js). Main hands in
   the team, what is installed and its models, so this reads nothing of its
   own and every refusal is in words the lead can act on: the agents and
   models it names are the ones this computer has. */
const os = require('os');
const T = require('../shared/hire-tool');

const HOUR = 60 * 60 * 1000;

// "Claude Opus 5.5", "opus-5.5" and "opus 5.5" are the same model.
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const short = (dir) => String(dir || '').replace(os.homedir(), '~');

/* The model a name stands for among one agent's models: by id, by the id an
   alias resolves to, by its shown name, else the one model whose name ends
   with what was asked ("opus 5.5" for "Claude Opus 5.5"). Null when none or
   more than one fits. */
function matchModel(models, want) {
  const w = squash(want);
  if (!w) return null;
  const exact = models.find((m) => squash(m.value) === w || squash(m.resolved) === w || squash(m.displayName) === w);
  if (exact) return exact;
  const ends = models.filter((m) => squash(m.displayName).endsWith(w) || squash(m.value).endsWith(w));
  return ends.length === 1 ? ends[0] : null;
}

/**
 * @param {object} deps
 * @param {{ list(): object[], create(input: object): object }} deps.teammates
 * @param {() => { id: string, installed: boolean }[]} deps.agents What is installed.
 * @param {() => { value: string, displayName?: string, resolved?: string, provider: string }[]} deps.models
 * @param {(id: string) => string} deps.labelOf An agent's name, as "Claude".
 * @param {(name: string) => string} deps.ownFolder A new teammate's own folder, made if missing.
 * @param {() => number} [deps.now]
 */
function createHire({ teammates, agents, models, labelOf, ownFolder, now = Date.now }) {
  // When each lead added its teammates, for the hourly brake. In memory:
  // a restart forgets, which only ever lets a person's request through.
  const added = new Map();

  function call({ mate, origin = 'person', args = {} }) {
    const no = (why) => ({ text: T.notAdded(why), isError: true });
    if (!mate) return no(T.REFUSE.notTeammate());
    if (!mate.lead && !mate.hires) return no(T.REFUSE.notLead());
    if (origin !== 'person') return no(T.REFUSE.notPerson());
    const recent = (added.get(mate.id) || []).filter((t) => now() - t < HOUR);
    if (recent.length >= T.PER_HOUR) return no(T.REFUSE.hour(recent.length));

    const a = args && typeof args === 'object' ? args : {};
    const installed = agents().filter((x) => x.installed).map((x) => x.id);
    const agent = typeof a.agent === 'string' && a.agent.trim() ? a.agent.trim().toLowerCase() : mate.provider || 'claude';
    if (!agents().some((x) => x.id === agent)) return no(T.REFUSE.agent(a.agent, installed));
    if (!installed.includes(agent)) return no(T.REFUSE.notInstalled(labelOf(agent), installed));

    let model = '';
    let modelLabel = 'default model';
    const wantModel = typeof a.model === 'string' ? a.model.trim() : '';
    if (wantModel && squash(wantModel) !== 'default') {
      const own = models().filter((m) => (m.provider || 'claude') === agent && m.value !== 'default');
      const hit = matchModel(own, wantModel);
      // An agent that lists nothing yet cannot be checked; its own CLI says
      // when the chat starts whether it knows the name.
      if (!hit && own.length) return no(T.REFUSE.model(wantModel, labelOf(agent), own.map((m) => (m.displayName && m.displayName !== m.value ? `${m.value} (${m.displayName})` : m.value))));
      model = hit ? hit.value : wantModel;
      modelLabel = hit?.displayName || model;
    }

    const effort = typeof a.effort === 'string' ? a.effort.trim().toLowerCase() : '';
    if (effort && !T.EFFORTS.includes(effort)) return no(T.REFUSE.effort(a.effort));
    const mode = typeof a.mode === 'string' && a.mode.trim() ? a.mode.trim().toLowerCase() : 'ask';
    if (!T.MODES.includes(mode)) return no(T.REFUSE.mode(a.mode));

    let teammate;
    try {
      // No folder named: a folder of its own, never the lead's, so what it
      // saves on its computer does not land in the lead's project.
      const dir = typeof a.folder === 'string' && a.folder.trim() ? a.folder.trim() : String(a.name || '').trim() ? ownFolder(a.name.trim()) : '';
      teammate = teammates.create({
        name: a.name,
        role: typeof a.role === 'string' ? a.role : '',
        instructions: typeof a.instructions === 'string' ? a.instructions : '',
        provider: agent,
        model,
        effort,
        mode,
        dir,
        lead: false,
      });
    } catch (e) {
      return no(e.message);
    }
    added.set(mate.id, [...recent, now()]);
    return { text: T.addedText({ teammate, agentLabel: labelOf(agent), modelLabel, folder: short(teammate.dir) }), isError: false };
  }

  return { call };
}

module.exports = { createHire, matchModel };
