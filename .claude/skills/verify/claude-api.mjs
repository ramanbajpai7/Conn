#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const J = JSON.stringify;

export function plan(text, project) {
  const at = (p) => path.resolve(project, p.trim());
  const steps = [];
  let delay = 0;
  let said = null;
  // `ctx <tokens>`: every request answering this prompt reports that much
  // input, so Conn's context watch and the CLI both see a full window.
  let ctx = null;
  const push = (tool, input) => { steps.push({ tool, input, delay }); delay = 0; };
  for (const line of text.split(/\n| ;; /).map((l) => l.trim())) {
    let m;
    // `edit` reads the file first, because the CLI refuses an edit to a file it has not read.
    if ((m = /^edit (.+?): (.*) => (.*)$/.exec(line))) {
      push('Read', { file_path: at(m[1]) });
      push('Edit', { file_path: at(m[1]), old_string: m[2], new_string: m[3] });
    } else if ((m = /^write (.+?): (.*)$/.exec(line))) push('Write', { file_path: at(m[1]), content: m[2].replaceAll('\\n', '\n') });
    else if ((m = /^read (.+)$/.exec(line))) push('Read', { file_path: at(m[1]) });
    else if ((m = /^bash: (.+)$/.exec(line))) push('Bash', { command: m[1], description: 'Run a shell command' });
    // Any tool by its full name, such as an MCP tool: `tool mcp__preview__browser_batch {"actions":[...]}`.
    // A line that does not parse ends the script there, with a reply saying so.
    else if ((m = /^tool (\S+) (.*)$/.exec(line))) {
      try { push(m[1], JSON.parse(m[2])); } catch (e) {
        said = `the JSON on this line does not parse (${e.message}): ${line}`;
        break;
      }
    } else if ((m = /^wait (\d+(?:\.\d+)?)$/.exec(line))) delay += Number(m[1]) * 1000;
    else if ((m = /^ctx (\d+)$/.exec(line))) ctx = Number(m[1]);
    else if ((m = /^say: (.+)$/.exec(line))) said = m[1];
  }
  if (!steps.length && said === null && !delay && ctx === null) return null;
  const tag = (step) => (ctx === null ? step : { ...step, ctx });
  return { steps: steps.map(tag), end: tag({ text: said ?? 'Done.', delay }) };
}

const textOf = (content) => (typeof content === 'string' ? content
  : (content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));

// A `script.txt` beside the project stands in for whatever was typed, so a
// chat can show a plain prompt while the turn still follows a script. It is
// read on every request, so it applies until it is deleted.
function override(project) {
  try { return fs.readFileSync(path.join(path.dirname(project), 'script.txt'), 'utf8'); } catch { return null; }
}

// The system text of a request, whichever shape the CLI sent it in.
const systemOf = (body) => (typeof body?.system === 'string' ? body.system
  : (body?.system || []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n'));

// Conn's memory review starts its system text with this line
// (src/shared/memory.js). The CLI may put its own lines ahead of it.
const REVIEW_MARKER = 'Conn memory review';
const isReview = (system) => system.split('\n').some((l) => l.trim() === REVIEW_MARKER);

/* A memory review is answered with `<session>/review.txt` when it exists, so
   a test can say what the review proposes, else with nothing to save. */
function review(project) {
  try { return fs.readFileSync(path.join(path.dirname(project), 'review.txt'), 'utf8').trim(); } catch { return '{"add":[],"replace":[]}'; }
}

/* The CLI's own compaction prompt (claude-agent-sdk's bundled CLI, checked in
   its binary): a `/compact` or an auto-compaction sends a request whose last
   user message starts with this. It is answered with a stand-in summary and
   logged as `compact model=…`, and the requests after it report a small
   window until the next `ctx`. */
export const COMPACT_MARKER = 'Your task is to create a detailed summary of the conversation so far';
const lastUserText = (body) => {
  const msgs = body?.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') return textOf(msgs[i].content);
  return '';
};
const isCompaction = (body) => lastUserText(body).includes(COMPACT_MARKER);

function requestNote(body) {
  const msgs = body?.messages || [];
  let last = null;
  for (let i = msgs.length - 1; i >= 0 && !last; i--) if (msgs[i].role === 'user') last = msgs[i];
  const texts = !last ? [] : typeof last.content === 'string' ? [last.content]
    : (last.content || []).filter((b) => b.type === 'text').map((b) => b.text || '');
  const all = texts.join('\n');
  const reminders = [...all.matchAll(/<system-reminder>([\s\S]*?)<\/system-reminder>/g)].map((m) => m[1].trim());
  const said = all.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  // The CLI defers some built-in tools behind ToolSearch and names them in a
  // reminder of the first user message, not in `tools`.
  const deferred = /deferred tools are now available[^\n]*\n([\s\S]*?)(?:<\/system-reminder>|\n\n)/.exec(JSON.stringify(msgs).replace(/\\n/g, '\n'))?.[1]
    .split('\n').map((l) => l.trim()).filter(Boolean) || [];
  return [
    `tools: ${(body?.tools || []).map((t) => t.name).filter(Boolean).join(', ')}`,
    `deferred: ${deferred.join(', ')}`,
    `user: ${said.slice(0, 500)}`,
    ...reminders.map((r) => `reminder: ${r}`),
  ].join('\n');
}

function note(project, name, line) {
  try { fs.appendFileSync(path.join(path.dirname(project), name), line); } catch {}
}

export function reply(body, project) {
  const system = systemOf(body);
  if (isReview(system)) {
    note(project, 'api.log', `review model=${body?.model || ''}\n`);
    // What the review read, so a test can check it saw tool output and
    // started after the last pass.
    note(project, 'review.log', `---\n${lastUserText(body)}\n`);
    return { text: review(project), delay: 0 };
  }
  if (isCompaction(body)) {
    note(project, 'api.log', `compact model=${body?.model || ''}\n`);
    return { text: '<summary>Stand-in summary.</summary>', delay: 0, compacted: true };
  }
  const messages = body?.messages || [];
  let done = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const blocks = typeof m.content === 'string' ? [] : m.content || [];
    if (m.role !== 'user') continue;
    const text = textOf(m.content);
    const prompt = blocks.some((b) => b.type === 'tool_result') ? text : override(project) ?? text;
    const script = body?.tools?.length ? plan(prompt, project) : null;
    // After Stop the CLI sends the next prompt in the same message as the
    // stopped turn's last tool result, and that prompt's script starts afresh.
    if (blocks.some((b) => b.type === 'tool_result') && !script) { done += 1; continue; }
    if (!script) return { text: `heard: ${text.trim().split('\n').at(-1) || ''}`, delay: 0 };
    return script.steps[done] ?? script.end;
  }
  return { text: 'heard nothing', delay: 0 };
}

const sse = (model, step, n, input = 10) => {
  const ev = (type, data) => `event: ${type}\ndata: ${J({ type, ...data })}\n\n`;
  const block = step.tool
    ? { type: 'tool_use', id: `toolu_verify_${n}_${Date.now().toString(36)}`, name: step.tool, input: {} }
    : { type: 'text', text: '' };
  const delta = step.tool ? { type: 'input_json_delta', partial_json: J(step.input) } : { type: 'text_delta', text: step.text };
  return [
    ev('message_start', { message: { id: `msg_verify_${n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { input_tokens: input, output_tokens: 1 } } }),
    ev('content_block_start', { index: 0, content_block: block }),
    ev('content_block_delta', { index: 0, delta }),
    ev('content_block_stop', { index: 0 }),
    ev('message_delta', { delta: { stop_reason: step.tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }),
    ev('message_stop', {}),
  ].join('');
};

export function serve({ project, port = 0 } = {}) {
  let n = 0;
  // What a request reports as its input when its prompt set no `ctx`: 10 at
  // first, 2,000 once a compaction has run, until the next `ctx`.
  let base = 10;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(raw); } catch {}
      if (!/^\/v1\/messages(\?|$)/.test(req.url)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(/count_tokens/.test(req.url) ? J({ input_tokens: 10 }) : '{}');
      }
      // What every session was told, so a test can read it back.
      if (body) note(project, 'system.log', `---\n${systemOf(body)}\n`);
      // What each request offered and carried, for what the CLI loaded: the
      // tools' names, the start of the last user message, and every
      // <system-reminder> in it, where Claude lists its skills (so a test
      // can grep conn-skills:<name>).
      if (body) note(project, 'request.log', `---\n${requestNote(body)}\n`);
      const step = reply(body, project);
      n += 1;
      let input = base;
      if (step.compacted) base = 2000;
      else if (Number.isFinite(step.ctx)) { input = step.ctx; base = 10; }
      const send = () => {
        if (res.destroyed) return;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(sse(body?.model, step, n, input));
      };
      if (step.delay) setTimeout(send, step.delay); else send();
    });
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ server, port: server.address().port })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const project = process.argv[2];
  if (!project) { console.error('usage: claude-api.mjs <project dir>'); process.exit(2); }
  const { port } = await serve({ project });
  console.log(`listening ${port}`);
}
