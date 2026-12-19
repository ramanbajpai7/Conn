'use strict';

const fs = require('fs');
const path = require('path');
const { plainText } = require('../shared/attachments');
const { typedText } = require('../shared/handoff');
const { splitInstructions } = require('../shared/teammate');
const { splitTeamMessage } = require('../shared/team-message');
const { splitRoutine } = require('../shared/routine');
const { splitAnswer } = require('../shared/action-tool');
const { splitTask, splitReport } = require('../shared/work-tool');
const { toolLabel, toolName, toolSummary } = require('../shared/tool-summary');
const { memoryTool, LINE_TOOLS: MEMORY_LINE_TOOLS } = require('../shared/memory-tool');
const { skillTool, savedOf, proposalOf } = require('../shared/skill-tool');
const { titleOf } = require('../shared/conn-skill');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const squash = (t) => String(t).replace(/\s+/g, ' ').trim();
const strip = (t) => t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();

function textOf(content) {
  if (typeof content === 'string') return strip(content);
  if (!Array.isArray(content)) return '';
  return strip(content.filter((b) => b.type === 'text').map((b) => b.text || '').join('\n'));
}

const OPEN = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?=\s|$)/;

function nestMessage(text) {
  let open = null;
  const lines = text.split('\n').map((line) => {
    if (open) {
      const close = OPEN.exec(line);
      if (close && close[1][0] === open[0] && close[1].length >= open.length && !line.slice(close[0].length).trim()) open = null;
      return line;
    }
    const fence = OPEN.exec(line);
    if (fence) {
      open = fence[1];
      return line;
    }
    const heading = HEADING.exec(line);
    return heading ? `${'#'.repeat(Math.min(6, heading[1].length + 2))}${line.slice(heading[0].length)}` : line;
  });
  if (open) lines.push(open);
  return lines.join('\n');
}

const TICK = { completed: 'x', in_progress: ' ', pending: ' ' };
const todoLine = (t) => `- [${TICK[t.status] || ' '}] ${t.content}${t.status === 'in_progress' ? ' (in progress)' : ''}`;

/* A note saved, changed or forgotten exports as its Memory line, never its
   words: an export leaves the machine, and the notes are kept on it. */
const memoryLine = (b, failed) => {
  if (failed) return '- Memory: not saved';
  if (memoryTool(b.name) === 'update_memory') return b.input?.delete ? '- Memory: 1 forgotten' : '- Memory: 1 updated';
  return '- Memory: 1 saved';
};

/* A teammate's save_skill exports as its line (phase 6): "Skill saved:
   Weekly report (v4)", or for a suggestion to the person, who made it and
   what became of it. */
function skillLine(b, failed, out, proposalState) {
  if (failed || skillTool(b.name) !== 'save_skill') return null;
  const saved = savedOf(out);
  if (saved) return `- Skill saved: ${titleOf(saved.name)} (v${saved.version})`;
  const id = proposalOf(out);
  if (!id) return null;
  const p = proposalState(id);
  const state = !p ? 'waiting' : p.state === 'saved' ? 'saved' : p.state === 'discarded' ? 'discarded' : 'waiting';
  return `- ${p?.teammateName || 'The teammate'} suggested a skill: ${p?.name || b.input?.name || 'a skill'} (${state})`;
}

const toolLine = (b, failed, out = '', proposalState = () => null) => {
  if (MEMORY_LINE_TOOLS.has(memoryTool(b.name))) return memoryLine(b, failed);
  const skill = skillLine(b, failed, out, proposalState);
  if (skill) return skill;
  const summary = toolSummary(toolLabel(b.name), b.input).replace(/`/g, "'");
  return `- ${toolName(toolLabel(b.name))}${summary ? ` \`${summary}\`` : ''}${failed ? ' (failed)' : ''}`;
};

function lastTodoPerTurn(messages) {
  const last = new Map();
  let turn = 0;
  for (const m of messages) {
    if (m.type === 'user' && textOf(m.message?.content)) turn += 1;
    if (m.type !== 'assistant' || !Array.isArray(m.message?.content)) continue;
    for (const b of m.message.content) if (b.type === 'tool_use' && b.name === 'TodoWrite') last.set(turn, b.id);
  }
  return new Set(last.values());
}

/* `instructionsIn(m)` says whether a stored message went to an ACP agent,
   the only kind sent a teammate's instructions ahead of a first message (see
   shared/teammate.js). Only those have the block taken out. To Claude or
   codex a message that looks like one is just what was typed. */
function toMarkdown({ title, project, messages, now = new Date(), instructionsIn = () => false, proposalState = () => null }) {
  const failed = new Set();
  // What each save_skill answered, for its line.
  const outs = new Map();
  for (const m of messages) {
    if (!Array.isArray(m.message?.content)) continue;
    for (const b of m.message.content) {
      if (b.type !== 'tool_result') continue;
      if (b.is_error) failed.add(b.tool_use_id);
      const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n') : '';
      if (text.length < 400) outs.set(b.tool_use_id, text);
    }
  }
  const todos = lastTodoPerTurn(messages);

  const out = [`# ${title || 'Conversation'}`, `Exported from Conn on ${now.toISOString().slice(0, 10)}${project ? ` · ${path.basename(project)}` : ''}`];
  let speaker = null;
  let calls = false;
  const say = (who, ...parts) => {
    if (who !== speaker || who === 'You') out.push(`## ${who}`);
    speaker = who;
    calls = false;
    out.push(...parts);
  };

  for (const m of messages) {
    const content = m.message?.content;
    if (m.type === 'user') {
      // What was typed, not the history a switch sent along with it.
      // Nor the instructions a teammate on an ACP agent was handed first.
      const typed = typedText(textOf(content));
      const said = plainText(instructionsIn(m) ? splitInstructions(typed).text : typed);
      // A teammate's message or reply is theirs, not the person's.
      const team = splitTeamMessage(said);
      if (team.team) {
        const who = team.team.terminal ? 'A terminal agent' : team.team.from;
        say(team.team.kind === 'reply' ? `Reply from ${who}` : `Message from ${who}`, nestMessage(team.text));
        continue;
      }
      // A routine supplies the prompt itself; the envelope's delivery
      // instructions are not part of the conversation a person exports.
      const run = splitRoutine(said);
      if (run.routine) {
        const r = run.routine;
        const name = squash(r.name);
        const timing = [r.manual ? 'Run now' : 'Scheduled run', r.manual ? r.at : r.due || r.at, r.schedule].filter(Boolean).map(squash).join(' · ');
        say(name ? `Routine: ${name}` : 'Routine', nestMessage(timing), nestMessage(run.text));
        if (run.rest) say('You', nestMessage(run.rest));
        continue;
      }
      // These arrive as user messages in provider transcripts, but only the
      // card answer is the person's. Keep the conversation, not the routing
      // envelope or the instructions that delivered it to the agent.
      const answer = splitAnswer(said);
      const task = splitTask(said);
      const report = splitReport(said);
      const message = answer.answer ? {
        who: 'You', title: answer.answer.title ? `Answer to: ${squash(answer.answer.title)}` : 'Answer', ...answer,
      } : task.task ? {
        who: `Task from ${squash(task.task.from) || 'a teammate'}`, title: squash(task.task.title), ...task,
      } : report.report ? {
        who: `Work back from ${squash(report.report.project) || 'a project'}`,
        title: [squash(report.report.title), squash(report.report.state)].filter(Boolean).join(' · '), ...report,
      } : null;
      if (message) {
        say(message.who, ...(message.title ? [`**${message.title}**`] : []), nestMessage(message.text));
        if (message.rest) say('You', nestMessage(message.rest));
        continue;
      }
      if (said) say('You', nestMessage(said));
      continue;
    }
    if (m.type !== 'assistant') continue;
    for (const b of Array.isArray(content) ? content : [{ type: 'text', text: content }]) {
      if (b.type === 'text' && b.text?.trim()) say('Assistant', nestMessage(b.text.trim()));
      if (b.type !== 'tool_use') continue;
      if (b.name === 'ExitPlanMode' && typeof b.input?.plan === 'string' && b.input.plan.trim()) {
        say('Assistant', '**Proposed plan**', nestMessage(b.input.plan.trim()));
      } else if (b.name === 'TodoWrite' && Array.isArray(b.input?.todos)) {
        if (todos.has(b.id)) say('Assistant', '**Checklist**', b.input.todos.filter((t) => typeof t?.content === 'string').map(todoLine).join('\n'));
      } else if (calls) {
        out[out.length - 1] += `\n${toolLine(b, failed.has(b.id), outs.get(b.id), proposalState)}`;
      } else {
        say('Assistant', toolLine(b, failed.has(b.id), outs.get(b.id), proposalState));
        calls = true;
      }
    }
  }
  return `${out.join('\n\n')}\n`;
}

const fileNameFor = (title) => {
  const slug = String(title || '').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '').replace(/^\.+|\.+$/g, '').slice(0, 60);
  return `${slug || 'conversation'}.md`;
};

const TAIL = 120;
const CLIPPED = '\n… truncated';
const COMMAND = /^\/[A-Za-z0-9][\w:.-]*(\s|$)/;

// Only claude's reader drops a slash-command prompt, so only there is it never
// coming. Codex and ACP keep "/tmp is full" as text like any other prompt.
function wanted(lastText, dropsCommands) {
  if (!lastText || (dropsCommands && COMMAND.test(lastText))) return '';
  const cut = lastText.indexOf(CLIPPED);
  return cut < 0 ? squash(lastText).slice(-TAIL) : squash(lastText.slice(0, cut)).slice(0, TAIL);
}

function landed(messages, want) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].error) continue;
    const said = squash(textOf(messages[i].message?.content));
    if (said) return said.includes(want);
  }
  return false;
}

async function readLanded({ read, want, landsWithin, every }) {
  const until = Date.now() + landsWithin;
  let { messages } = await read();
  while (want && !landed(messages, want) && Date.now() < until) {
    await sleep(every);
    ({ messages } = await read());
  }
  return messages;
}

async function exportChat({ title, project, lastText, dropsCommands = false, read, pick, landsWithin = 3000, every = 250, instructionsIn, proposalState }) {
  const file = await pick(fileNameFor(title));
  if (!file) return { canceled: true };

  const want = wanted(lastText, dropsCommands);
  const messages = await readLanded({ read, want, landsWithin, every });
  await fs.promises.writeFile(file, toMarkdown({ title, project, messages, instructionsIn, proposalState }));
  return want && !landed(messages, want) ? { path: file, incomplete: true } : { path: file };
}

module.exports = { exportChat, toMarkdown, fileNameFor };
