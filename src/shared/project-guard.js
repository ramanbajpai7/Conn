'use strict';
/* A teammate never changes a project's files itself: that work goes to a
   project session with start_project_work, where the person can watch it and
   answer its cards. A teammate's chat is handed its projects' folders as
   `roots`, and every path a write tool names is checked against them here,
   by Claude's canUseTool, the ACP permission handler and codex's approvals
   alike. Reading is never stopped: the teammate reads the code to plan.

   Shell commands are not parsed. A command that writes into a project is
   left to the instructions, and codex runs a guarded chat read-only. */
const path = require('path');

const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit', 'write', 'multiedit', 'patch', 'apply_patch']);

// Every file a patch in codex's or OpenCode's envelope touches.
function patchPaths(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) out.push(m[1].trim());
  for (const m of String(text || '').matchAll(/^\*\*\* Move to: (.+)$/gm)) out.push(m[1].trim());
  return out;
}

/* The paths a write names: Claude's file_path and notebook_path, the ACP
   agents' path and filePath, a patch's files, codex's changes. */
function writePaths(input) {
  const a = input && typeof input === 'object' ? input : {};
  const out = [a.file_path, a.notebook_path, a.path, a.filePath, a.filepath].filter((p) => typeof p === 'string' && p);
  for (const key of ['patch', 'patchText', 'input', 'content_patch']) if (typeof a[key] === 'string') out.push(...patchPaths(a[key]));
  if (Array.isArray(a.edits)) for (const e of a.edits) if (typeof e?.file_path === 'string') out.push(e.file_path);
  // An ACP call's files (diffs) and locations.
  for (const list of [a.files, a.locations]) {
    if (Array.isArray(list)) for (const f of list) { const p = typeof f === 'string' ? f : f?.path || f?.file || f?.filePath; if (typeof p === 'string' && p) out.push(p); }
  }
  if (a.changes && typeof a.changes === 'object') {
    out.push(...(Array.isArray(a.changes) ? a.changes.map((c) => c?.path).filter(Boolean) : Object.keys(a.changes)));
  }
  return out;
}

const isWrite = (tool) => WRITE_TOOLS.has(String(tool || '').replace(/^mcp__[^_]+__/, ''));

function within(root, p) {
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

/* The project a path is in, or null. `roots` are { dir, name }. */
function projectOf(roots, p, cwd) {
  if (!p) return null;
  const full = path.isAbsolute(p) ? p : path.resolve(cwd || process.cwd(), p);
  return (roots || []).find((r) => r?.dir && within(r.dir, full)) || null;
}

/* Why a write may not go ahead, or null. A write naming no path at all, in a
   chat whose own folder is a project, is held to that folder. */
function refusal(roots, tool, input, cwd) {
  if (!roots?.length || !isWrite(tool)) return null;
  const paths = writePaths(input);
  const hit = paths.length
    ? paths.map((p) => projectOf(roots, p, cwd)).find(Boolean)
    : projectOf(roots, cwd, cwd);
  return hit ? refusalText(hit) : null;
}

const refusalText = (project) => `Not done: that file is in the project ${project.name}, and you do not change a project's files yourself. `
  + `Hand the whole change to a project session with start_project_work (project "${project.name}"), then tell the person in one line that it has started.`;

module.exports = { WRITE_TOOLS, isWrite, writePaths, patchPaths, projectOf, refusal, refusalText, within };
