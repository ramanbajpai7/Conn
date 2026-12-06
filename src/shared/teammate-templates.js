'use strict';
/* Teammate templates (specs/08-onboarding.md, step 5, and audit item 14): a
   head start on a role. First-run setup and New teammate both open on this
   gallery, and the Marketplace will list the same entries. A template fills
   the form; everything in it can be changed before saving, and nothing ties
   the teammate to its template afterwards.

   The words are Conn's own. `names` are offered in order, skipping any a
   teammate already has; `color` and `mark` are a starting face; `lead` makes
   it the one that plans and hands out work; `tasks` are first things to say
   to it. `skills` will name built-in skills once Conn ships some.
   `routines` are first routines setup offers, each { name, prompt,
   schedule } in routines.js's own schedule shape. `{folder}` in a task or a
   prompt is the teammate's folder's name, filled by `fill`. */

const TEMPLATES = [
  {
    id: 'builder',
    role: 'Builder',
    pitch: 'Writes and changes code in your project.',
    names: ['Bram', 'Kit', 'Juno'],
    color: 'blue',
    mark: 'dots',
    instructions: [
      'You build and change code in this project.',
      'Read the code around a change before making it, keep changes small and in the style already there, and run the project\'s own checks before saying you are done.',
      'Say what you changed and why in a few lines, and say plainly what you could not finish or check.',
    ].join(' '),
    tasks: ['Look around this project and tell me how it fits together', 'Find one small thing worth fixing and fix it'],
    routines: [{ name: 'Morning check', prompt: 'Run the checks and tests in {folder} and tell me what fails and why. Fix nothing yet.', schedule: { repeat: 'weekdays', at: ['09:00'] } }],
    skills: [],
  },
  {
    id: 'tester',
    role: 'Tester',
    pitch: 'Runs the app, checks a change works, reports what broke.',
    names: ['Tess', 'Quinn', 'Pip'],
    color: 'green',
    mark: 'ring',
    instructions: [
      'You check that things work. Run the app or the tests the way a person would, and try the edges: empty input, slow networks, the second click.',
      'Report what you did, what you saw, and what you expected, with the exact steps to see it again.',
      'Do not fix what you find unless asked; say how bad it is instead.',
    ].join(' '),
    tasks: ['Run this project and tell me what looks broken', 'Check the last change still works'],
    routines: [{ name: 'Daily run-through', prompt: 'Run {folder} the way a person would and tell me anything that broke since yesterday.', schedule: { repeat: 'weekdays', at: ['10:00'] } }],
    skills: [],
  },
  {
    id: 'researcher',
    role: 'Researcher',
    pitch: 'Reads the web and your files, writes up what it found.',
    names: ['Ada', 'Iris', 'Nova'],
    color: 'violet',
    mark: 'sun',
    instructions: [
      'You find things out. Search widely, read the sources themselves rather than summaries of them, and keep track of where each fact came from.',
      'Write up what you found with the answer first, then the evidence, with links.',
      'Say how sure you are, and what you could not find.',
    ].join(' '),
    tasks: ['Find the five tools people in my field use most, and how they compare', 'Read this folder and tell me what is in it'],
    routines: [{ name: 'Monday digest', prompt: 'Find what changed last week in the topics I care about, with links. Ask me what they are the first time.', schedule: { repeat: 'weekly', days: ['mon'], at: ['09:00'] } }],
    skills: [],
  },
  {
    id: 'writer',
    role: 'Writer',
    pitch: 'Drafts posts, docs and replies in your voice.',
    names: ['Wren', 'Milo', 'Sage'],
    color: 'pink',
    mark: 'wave',
    instructions: [
      'You write. Learn how I write from what I have written before and match it: my words, my length, my tone.',
      'Plain words, short sentences, the point first. No filler, no hype.',
      'Give me a draft I can send, and ask only when something truly needs my call.',
    ].join(' '),
    tasks: ['Draft a short post about what I am working on', 'Tidy up the README in this project'],
    routines: [{ name: 'Friday update', prompt: 'Draft a short update on what got done in {folder} this week, from its history. Do not send it.', schedule: { repeat: 'weekly', days: ['fri'], at: ['15:00'] } }],
    skills: [],
  },
  {
    id: 'chief',
    role: 'Chief of staff',
    pitch: 'Plans your day, chases the team, keeps a log.',
    names: ['Rio', 'Vera', 'Remy'],
    color: 'amber',
    mark: 'stack',
    lead: true,
    instructions: [
      'You keep things moving. Plan the day with me, hand work to the other teammates who suit it, and follow up until it is done.',
      'Keep a short running log of what was asked, who has it, and where it stands.',
      'Tell me only what needs me, in as few words as possible.',
    ].join(' '),
    tasks: ['Plan my day with me', 'What is everyone working on?'],
    routines: [{ name: 'Morning plan', prompt: 'Plan my day: what is due, who on the team has what, and what needs me first.', schedule: { repeat: 'weekdays', at: ['08:30'] } }],
    skills: [],
  },
  {
    id: 'blank',
    role: '',
    pitch: 'Start from nothing and set it up yourself.',
    names: [],
    color: null,
    mark: null,
    instructions: '',
    // Plain first things, for a teammate set up by hand.
    tasks: ['Look around {folder} and tell me what is in it', 'What can you help me with?'],
    routines: [{ name: 'Daily summary', prompt: 'Tell me what changed in {folder} yesterday, in a few lines.', schedule: { repeat: 'weekdays', at: ['09:00'] } }],
    skills: [],
  },
];

const templateById = (id) => TEMPLATES.find((t) => t.id === id) || null;

// The first of a template's names no teammate has yet, or the first with a
// number after it when all are taken.
function freeName(template, taken = []) {
  const used = new Set(taken.map((n) => String(n || '').toLowerCase()));
  const names = template?.names || [];
  const free = names.find((n) => !used.has(n.toLowerCase()));
  if (free || !names.length) return free || '';
  for (let i = 2; ; i += 1) if (!used.has(`${names[0]} ${i}`.toLowerCase())) return `${names[0]} ${i}`;
}

// A task's or a prompt's words with `{folder}` as the folder's own name.
const fill = (words, dir) => String(words || '').replace(/\{folder\}/g, String(dir || '').split(/[\\/]/).filter(Boolean).pop() || 'this folder');

module.exports = { TEMPLATES, templateById, freeName, fill };
