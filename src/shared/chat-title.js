'use strict';

const { typedText } = require('./handoff');
const { splitTeamMessage } = require('./team-message');
const { splitRoutine, routineTitle } = require('./routine');
const { splitInstructions } = require('./teammate');
const { splitTask } = require('./work-tool');

const PASTE = /<pasted_content\b[^>]*>[\s\S]*?(<\/pasted_content[^>]*>|$)/g;
const PLACEHOLDER = /\[(Image #\d+|Pasted text #\d+|Attached )[^\]]*\]/g;

// What the composer puts ahead of the typed text for a picked element, a
// picture or a file: a bracketed head line, indented detail lines, a blank
// line. The agent needs all of it. A title needs none of it, except the note
// someone wrote against it, which is the message when nothing was typed.
const ATTACHED = /^\[(?:preview (?:element|area)|attached [a-z]+)\][^\n]*(?:\n {2}[^\n]*)*\n\n/;
const NOTE = /\n {2}note: ([^\n]+)/g;

function chatTitle(text) {
  // A routine run's chat is named for the routine: "Morning report · Mon 7
  // Dec", or the routine's own name for the one chat every run keeps.
  const run = splitRoutine(splitInstructions(String(text || '')).text).routine;
  if (run) return routineTitle(run);
  // Project work a teammate started is named by the task's title.
  const task = splitTask(String(text || '')).task;
  if (task) return task.title || 'Project work';
  // A teammate's message is named by what was asked, not by its wrapper.
  let raw = typedText(splitTeamMessage(String(text || '')).text);
  const notes = [];
  for (let m; (m = ATTACHED.exec(raw));) {
    for (const n of m[0].matchAll(NOTE)) notes.push(n[1]);
    raw = raw.slice(m[0].length);
  }
  const typed = raw
    .replace(PASTE, ' ')
    .replace(PLACEHOLDER, ' ')
    .replace(/```\w*/g, ' ')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A bare skill says which tool, not what about. The note says what about.
  if (notes.length && (!typed || /^\/\S+$/.test(typed))) return notes.join(' ').replace(/\s+/g, ' ').trim();
  if (typed) return typed;
  if (/<pasted_content|\[Pasted text #/.test(raw)) return 'Pasted text';
  if (/\[Image #/.test(raw)) return 'Image';
  return '';
}

const TITLE_MAX = 120;
const RENAME_MAX = 80;

module.exports = { chatTitle, TITLE_MAX, RENAME_MAX };
