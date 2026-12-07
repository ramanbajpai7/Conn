'use strict';
const { AgentSession } = require('../agent');
const { Driver, claudeBinary, preferBinary } = require('../driver');
const { Catalog } = require('../catalog');
const history = require('../history');

function create({ cacheDir, settings }) {
  const driver = new Driver({ cacheDir });
  const catalog = new Catalog({ cacheDir });
  preferBinary(settings?.get?.('claude')?.binary);
  return {
    id: 'claude',
    label: 'Claude',
    cli: 'claude',
    modelKey: 'model',
    settingsKey: 'claude',
    catalogKind: 'claude',
    hasHistory: true,
    driver,
    catalog,
    history,
    preferBinary,
    binary: claudeBinary,
    createSession: (opts) => new AgentSession({
      cwd: opts.cwd,
      invoke: opts.invoke,
      resume: opts.resume,
      model: opts.model,
      mode: opts.mode,
      effort: opts.effort,
      settings: opts.settings,
      mcpOff: opts.mcpOff,
      shared: opts.shared,
      instructions: opts.instructions,
      computer: opts.computer,
      team: opts.team,
      routines: opts.routines,
      hire: opts.hire,
      pane: opts.pane,
      guard: opts.guard,
      memory: opts.memory,
      recall: opts.recall,
      skills: opts.skills,
      github: opts.github,
      gmail: opts.gmail,
      plugins: opts.plugins,
      actions: opts.actions,
      work: opts.work,
      light: opts.light,
      // The driver's cached probe, so a session costs no second `--version`
      // spawn. A version read off another binary says nothing about this one.
      cliVersion: driver.snapshot.binaryPath === claudeBinary() ? driver.snapshot.version : null,
    }),
    has: () => true,
    install: 'npm install -g @anthropic-ai/claude-code',
    login: 'claude auth login',
    update: 'claude update',
    missing: 'No claude on your PATH. Install the Claude CLI and the models appear.',
    npmPackage: '@anthropic-ai/claude-code',
  };
}

module.exports = { create };
