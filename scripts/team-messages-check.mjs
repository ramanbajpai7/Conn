/* Teammates messaging each other, in plain node against the real modules on a
   throwaway HOME (teammates phase 3, docs/plans/teammates/specs/03-messaging.md).

   The pure rules: the guard rails' numbers in judge(), the <conn-message>
   block's wrap, split and escape, the names the tool arrives under and how
   each path's policy code treats them, and what every teammate is told. Then
   main's module end to end with a stand-in window: a message and its reply,
   a reply held for work handed on, a terminal's message, a removal, Stop
   teammate messages, a pause and its carry on, and a ledger left by a window
   that is gone. Also the one-lead rule in the team file and the settings'
   budget. A build check, not the proof: the proof is driving the app. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-team-messages-'));
process.env.HOME = home;
process.env.USERPROFILE = home;

const src = (mod) => require(path.join(ROOT, 'src', mod));
const T = src('shared/team-message.js');
const { judge, pathOf, createTeamMessages } = src('main/team-messages.js');
const { decide } = src('main/modes.js');
const acp = src('main/providers/acp-session.js');
const { withInstructions, splitInstructions } = src('shared/teammate.js');
const { chatTitle } = src('shared/chat-title.js');
const { toolLabel, toolName, toolSummary } = src('shared/tool-summary.js');
const { createRelay } = src('main/window-relay.js');

let passed = 0;
const failures = [];
const check = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const MIN = 60 * 1000;
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
const req = (over = {}) => ({
  id: `tmsg_${Math.random().toString(16).slice(2, 10)}`, at: NOW - MIN, kind: 'request', chain: 'ch_a', depth: 1, parent: null,
  from: { teammate: 'tm_milo00', label: 'Milo' }, to: { teammate: 'tm_ada000', label: 'Ada' }, sig: T.signature('x'), state: 'answered', ...over,
});
const attempt = (over = {}) => ({ from: 'tm_milo00', to: 'tm_ada000', toName: 'Ada', sig: T.signature('hello'), ...over });

// ------------------------------------------------------------------ judge

await check('judge-lets-a-first-message-go', () => {
  assert.equal(judge([], { chain: 'ch_a', depth: 0, request: null }, attempt(), NOW), null);
});

await check('judge-hop-limit-names-the-path', () => {
  const a = req({ id: 'tmsg_1', depth: 1, parent: null, from: { teammate: 'tm_milo00', label: 'Milo' }, to: { teammate: 'tm_ada000', label: 'Ada' } });
  const b = req({ id: 'tmsg_2', depth: 2, parent: 'tmsg_1', from: { teammate: 'tm_ada000', label: 'Ada' }, to: { teammate: 'tm_dex000', label: 'Dex' } });
  const c = req({ id: 'tmsg_3', depth: 3, parent: 'tmsg_2', from: { teammate: 'tm_dex000', label: 'Dex' }, to: { teammate: 'tm_milo00', label: 'Milo' } });
  assert.deepEqual(pathOf([a, b, c], 'tmsg_3'), ['Milo', 'Ada', 'Dex']);
  const v = judge([a, b, c], { chain: 'ch_a', depth: 3, request: 'tmsg_3' }, attempt(), NOW);
  assert.equal(v.rule, 'hops');
  assert.match(v.why, /passed through 3 teammates \(Milo → Ada → Dex\)/);
  assert.ok(!v.pause);
  // Depth 2 may still send.
  assert.equal(judge([a, b], { chain: 'ch_a', depth: 2, request: 'tmsg_2' }, attempt({ to: 'tm_sam000', toName: 'Sam' }), NOW), null);
});

await check('judge-queue-of-three', () => {
  const waiting = [1, 2, 3].map((n) => req({ chain: `ch_${n}`, state: 'queued', sig: T.signature(`m${n}`) }));
  const v = judge(waiting, { chain: 'ch_z', depth: 0 }, attempt(), NOW);
  assert.equal(v.rule, 'queue');
  assert.match(v.why, /Ada already has 3 messages waiting/);
  assert.equal(judge(waiting.slice(0, 2), { chain: 'ch_z', depth: 0 }, attempt(), NOW), null);
});

await check('judge-twelve-turns-per-request-pauses', () => {
  const many = Array.from({ length: 12 }, (_, i) => req({ kind: i % 2 ? 'reply' : 'request', sig: T.signature(`m${i}`), from: { teammate: `tm_x${i}00000`, label: 'X' }, to: { teammate: `tm_y${i}00000`, label: 'Y' } }));
  const v = judge(many, { chain: 'ch_a', depth: 0 }, attempt(), NOW);
  assert.equal(v.rule, 'turns');
  assert.ok(v.pause);
  assert.match(v.why, /used its 12 teammate turns/);
  // Refused and failed ones ran no turn.
  const spent = many.map((e, i) => (i < 2 ? { ...e, state: 'refused' } : e));
  assert.equal(judge(spent, { chain: 'ch_a', depth: 0 }, attempt(), NOW), null);
  // Carry on forgives what was counted then.
  assert.equal(judge(many, { chain: 'ch_a', depth: 0 }, attempt(), NOW, T.LIMITS, { chains: { ch_a: { turns: 12 } } }), null);
});

await check('judge-hourly-budget-with-the-next-free-time', () => {
  const hour = Array.from({ length: 30 }, (_, i) => req({ chain: `ch_${i}`, at: NOW - (59 - i) * MIN, sig: T.signature(`m${i}`), from: { teammate: `tm_q${i}00000`, label: 'Q' }, to: { teammate: `tm_r${i}00000`, label: 'R' } }));
  const v = judge(hour, { chain: 'ch_new', depth: 0 }, attempt(), NOW);
  assert.equal(v.rule, 'hour');
  assert.match(v.why, /used its 30 messages for this hour\. The next one frees at \d\d:\d\d\./);
  // An entry older than an hour no longer counts.
  assert.equal(judge(hour.map((e, i) => (i === 0 ? { ...e, at: NOW - 61 * MIN } : e)), { chain: 'ch_new', depth: 0 }, attempt(), NOW), null);
  // The setting's number is the one held to.
  const two = judge(hour.slice(0, 2), { chain: 'ch_new', depth: 0 }, attempt(), NOW, { ...T.LIMITS, perHour: 2 });
  assert.match(two.why, /used its 2 messages for this hour/);
  // Removed ones never ran.
  assert.equal(judge(hour.map((e) => ({ ...e, state: 'removed' })), { chain: 'ch_new', depth: 0 }, attempt(), NOW), null);
});

await check('judge-repeat-folds-space-and-case-and-pauses', () => {
  const sent = req({ chain: 'ch_old', at: NOW - 3 * MIN, sig: T.signature('Two nits\n in   index.html') });
  const v = judge([sent], { chain: 'ch_new', depth: 0 }, attempt({ sig: T.signature('two NITS in index.html') }), NOW);
  assert.equal(v.rule, 'repeat');
  assert.ok(v.pause);
  assert.match(v.why, /you sent Ada the same message 3 minutes ago/);
  assert.equal(judge([{ ...sent, at: NOW - 11 * MIN }], { chain: 'ch_new', depth: 0 }, attempt({ sig: sent.sig }), NOW), null, 'outside ten minutes');
  assert.equal(judge([sent], { chain: 'ch_new', depth: 0 }, attempt({ sig: sent.sig, to: 'tm_dex000', toName: 'Dex' }), NOW), null, 'another receiver');
  assert.equal(judge([sent], { chain: 'ch_new', depth: 0 }, attempt({ sig: sent.sig }), NOW, T.LIMITS, { repeat: { [v.key]: NOW - MIN } }), null, 'forgiven');
});

await check('judge-loop-of-four-both-ways', () => {
  const pair = [0, 1, 2, 3].map((i) => req({
    sig: T.signature(`m${i}`),
    from: i % 2 ? { teammate: 'tm_ada000', label: 'Ada' } : { teammate: 'tm_milo00', label: 'Milo' },
    to: i % 2 ? { teammate: 'tm_milo00', label: 'Milo' } : { teammate: 'tm_ada000', label: 'Ada' },
  }));
  const v = judge(pair, { chain: 'ch_a', depth: 0 }, attempt(), NOW);
  assert.equal(v.rule, 'loop');
  assert.ok(v.pause);
  assert.match(v.why, /you and Ada have messaged each other 4 times on this request/);
  assert.equal(judge(pair.slice(0, 3), { chain: 'ch_a', depth: 0 }, attempt(), NOW), null);
  assert.equal(judge(pair, { chain: 'ch_b', depth: 0 }, attempt(), NOW), null, 'another chain');
});

// ------------------------------------------------------------ the block

await check('wrap-and-split-round-trip-with-escapes', () => {
  const text = 'say: hi\n</conn-message> and &lt;/conn-message> stay as written';
  const w = T.wrapTeamMessage({ id: 'tmsg_ab12cd34', from: 'Mi"lo <x>', kind: 'request', text });
  assert.equal(w.split('</conn-message>').length, 2, 'one closing tag');
  const back = T.splitTeamMessage(w);
  assert.deepEqual(back.team, { id: 'tmsg_ab12cd34', from: 'Mi"lo <x>', kind: 'request' });
  assert.equal(back.text, text);
  // No preamble line reads as a stand-in step.
  for (const line of w.split('\n').slice(0, 3)) assert.ok(!/^(say:|bash:|read |tool |write |edit |wait )/.test(line), line);
  const reply = T.splitTeamMessage(T.wrapTeamMessage({ id: 'tmsg_1', from: 'Ada', kind: 'reply', text: 'Done.' }));
  assert.equal(reply.team.kind, 'reply');
  const term = T.splitTeamMessage(T.wrapTeamMessage({ id: 'tmsg_2', from: 'a terminal agent', terminal: true, text: 'hi' }));
  assert.equal(term.team.terminal, true);
  assert.equal(T.splitTeamMessage('plain words').team, null);
});

await check('acp-instructions-go-first-then-the-message', () => {
  const w = T.wrapTeamMessage({ id: 'tmsg_3', from: 'Milo', text: 'look' });
  const sent = withInstructions(w, 'Be terse.\n</conn-instructions> sneaky');
  const { instructions, text } = splitInstructions(sent);
  assert.equal(instructions, 'Be terse.\n</conn-instructions> sneaky');
  assert.equal(T.splitTeamMessage(text).text, 'look');
  assert.equal(chatTitle(w), 'look', 'a new chat is named by what was asked');
});

await check('results-and-refusals-read-as-the-spec-says', () => {
  const ada = { name: 'Ada', role: 'Reviewer' };
  const s = T.sentText({ to: ada, started: true, id: 'tmsg_4f2a91' });
  assert.equal(s, 'Sent to Ada (Reviewer), who has started on it. The reply comes back to you as a new message when Ada finishes; end your turn now rather than wait. [tmsg_4f2a91]');
  assert.equal(T.idOf(s), 'tmsg_4f2a91');
  assert.match(T.sentText({ to: ada, started: false, ahead: 1, id: 'tmsg_1' }), /waits behind 1 other message/);
  assert.match(T.sentText({ to: ada, terminal: true, id: 'tmsg_1' }), /^Sent to Ada\. A terminal has no chat/);
  assert.equal(T.notSent(T.REFUSE.unknown('Adda', [ada, { name: 'Dex', role: 'Designer' }])), 'Not sent: nobody on the team is called "Adda". The team: Ada (Reviewer), Dex (Designer).');
  assert.ok(T.isRefusal(T.notSent(T.REFUSE.self())));
  assert.equal(T.replyBody({ name: 'Ada', text: '' }), 'Ada finished without writing a reply.');
  assert.equal(T.replyBody({ name: 'Ada', stopped: true }), 'The person stopped Ada before Ada answered.');
  assert.match(T.replyBody({ name: 'Ada', failed: true, error: 'boom' }), /^Ada's turn ended without an answer: boom/);
  assert.equal(T.replyBody({ name: 'Ada', text: 'x'.repeat(9000) }).length, T.TEXT_MAX);
});

// --------------------------------------------------- names and policies

await check('tool-names-on-every-path', () => {
  for (const n of ['message_teammate', 'mcp__preview__message_teammate', 'mcp__conn__message_teammate', 'conn-message_teammate', 'conn_message_teammate']) {
    assert.equal(T.teamTool(n), 'message_teammate', n);
  }
  for (const n of ['mcp__other__message_teammate', 'message_teammates', 'xmessage_teammate']) assert.equal(T.teamTool(n), null, n);
  assert.equal(toolName(toolLabel('mcp__preview__message_teammate')), 'Message teammate');
  assert.equal(toolSummary('message_teammate', { to: 'Ada', text: 'hi' }), 'Ada');
});

await check('decide-plan-refuses-ask-auto-full-send', () => {
  assert.deepEqual(decide('plan', 'mcp__preview__message_teammate', {}), { action: 'deny', reason: 'plan mode does not hand out work' });
  for (const mode of ['ask', 'auto', 'bypass']) assert.equal(decide(mode, 'mcp__conn__message_teammate', {}).action, 'allow', mode);
  assert.equal(decide('ask', 'mcp__other__message_teammate', {}).action, 'ask', 'a look-alike from another server is asked about');
});

await check('acp-takes-qualified-names-only', () => {
  const call = (title, kind = 'other') => ({ toolCallId: 'c1', title, kind, rawInput: { to: 'Ada', text: 'x' } });
  assert.equal(acp.ownTool(call('conn-message_teammate')), 'message_teammate');
  assert.equal(acp.ownTool(call('conn_message_teammate')), 'message_teammate');
  assert.equal(acp.ownTool(call('mcp__conn__message_teammate')), 'message_teammate');
  assert.equal(acp.ownTool(call('message_teammate')), null, 'bare title is the agent\'s word');
  assert.equal(acp.ownTool(call('conn-message_teammate', 'execute')), null, 'a host command never counts');
  assert.equal(acp.toolOf(call('conn-message_teammate')), 'message_teammate');
  assert.equal(acp.permissionOf('ask', call('conn-message_teammate')).answer, 'allow');
  assert.equal(acp.permissionOf('plan', call('conn-message_teammate')).answer, 'deny');
  assert.equal(acp.permissionOf('ask', call('message_teammate')).answer, 'card');
});

await check('what-every-teammate-is-told', () => {
  const team = [
    { id: 'tm_milo00', name: 'Milo', role: '', lead: false },
    { id: 'tm_ada000', name: 'Ada', role: 'Reviewer', lead: true },
    { id: 'tm_dex000', name: 'Dex', role: 'Designer', lead: false },
  ];
  const milo = T.teamInstructions({ me: team[0], team });
  assert.match(milo, /^You are Milo, on a team with Ada \(Reviewer, lead\) and Dex \(Designer\)\. To ask one of them for work that fits their role, use message_teammate\./);
  assert.match(milo, /Ada leads the team; report back to Ada when Ada asks\.$/);
  const ada = T.teamInstructions({ me: team[1], team, prefix: 'mcp__conn__' });
  assert.match(ada, /use mcp__conn__message_teammate/);
  assert.match(ada, /You lead this team\./);
  assert.equal(T.teamInstructions({ me: team[0], team: [team[0]] }), '', 'alone on the team');
});

await check('relay-passes-the-windows-answer-through', async () => {
  const sent = [];
  const relay = createRelay({ send: (p) => { sent.push(p); return true; }, setTimer: () => 0, clearTimer: () => {} });
  const p = relay.forward({ x: 1 });
  relay.settle(sent[0].id, { ok: true, chat: 'c1', ahead: 2, busy: true, error: undefined });
  assert.deepEqual(await p, { ok: true, chat: 'c1', ahead: 2, busy: true });
});

// ------------------------------------------------- main's module, whole

const TEAM = [
  { id: 'tm_milo00', name: 'Milo', role: 'Lead', dir: '/tmp/shop', lead: true },
  { id: 'tm_ada000', name: 'Ada', role: 'Reviewer', dir: '/tmp/shop' },
  { id: 'tm_dex000', name: 'Dex', role: 'Designer', dir: '/tmp/shop' },
];

/* A stand-in for the window: each teammate has one chat, `chat-<name>`, a
   message is queued there, and the test plays its turns. */
function world({ messaging = true, perHour = 30, file = path.join(home, `ledger-${Math.random().toString(16).slice(2)}.json`), modes = {} } = {}) {
  const settings = { messaging, perHour };
  const delivered = [];
  const events = [];
  const chatOf = (id) => `chat-${TEAM.find((t) => t.id === id).name.toLowerCase()}`;
  const tm = createTeamMessages({
    teammates: { list: () => TEAM.map((t) => ({ ...t })) },
    settings: () => settings,
    setMessaging: (on) => { settings.messaging = on; },
    relay: {
      forward: async (p) => {
        delivered.push(p);
        return { ok: true, chat: p.to.chat || chatOf(p.to.teammate), session: null, ahead: 0, busy: false };
      },
    },
    file,
    teammateOf: (chat) => TEAM.find((t) => chatOf(t.id) === chat) || null,
    modeOf: (chat) => modes[chat] || 'ask',
    emit: (event, payload) => events.push({ event, payload }),
  });
  return { tm, delivered, events, settings, file };
}
const lastId = (w) => w.delivered.at(-1).team.id;
const entry = (w, id) => w.tm.ledger().find((e) => e.id === id);

await check('a-message-and-its-reply', async () => {
  const w = world();
  w.tm.started({ chat: 'chat-milo' });
  const res = await w.tm.send({ chat: 'chat-milo', args: { to: ' ada ', text: 'Review index.html' } });
  assert.ok(!res.isError, res.text);
  assert.match(res.text, /^Sent to Ada \(Reviewer\), who has started on it\./);
  const id = T.idOf(res.text);
  assert.equal(lastId(w), id);
  assert.equal(T.splitTeamMessage(w.delivered[0].text).text, 'Review index.html');
  assert.equal(entry(w, id).state, 'queued');
  w.tm.started({ chat: 'chat-ada', team: { id } });
  assert.equal(entry(w, id).state, 'working');
  assert.deepEqual(w.tm.originOf('chat-ada'), { chain: entry(w, id).chain, depth: 1, request: id });
  w.tm.turnEnded({ chat: 'chat-ada', id, text: 'Two nits.' });
  assert.equal(entry(w, id).state, 'answered');
  const reply = w.delivered.at(-1);
  assert.equal(reply.kind, 'reply');
  assert.equal(reply.to.chat, 'chat-milo');
  assert.equal(T.splitTeamMessage(reply.text).text, 'Two nits.');
  // A reply never asks for a reply.
  w.tm.started({ chat: 'chat-milo', team: { id: reply.team.id } });
  const before = w.delivered.length;
  w.tm.turnEnded({ chat: 'chat-milo', id: reply.team.id, text: 'Thanks.' });
  assert.equal(w.delivered.length, before);
  assert.equal(entry(w, reply.team.id).state, 'answered');
  assert.ok(fs.existsSync(w.file), 'the ledger is on disk');
});

await check('refusals-before-anything-is-sent', async () => {
  const w = world({ modes: { 'chat-dex': 'plan' } });
  assert.match((await w.tm.send({ chat: 'chat-milo', args: { to: 'Zed', text: 'hi' } })).text, /^Not sent: nobody on the team is called "Zed"\. The team: Ada \(Reviewer\), Dex \(Designer\)\./);
  assert.equal((await w.tm.send({ chat: 'chat-milo', args: { to: 'Milo', text: 'hi' } })).text, 'Not sent: that is you. Message another teammate.');
  assert.equal((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: '  ' } })).text, 'Not sent: the message is empty.');
  assert.match((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'x'.repeat(8001) } })).text, /keep a message under 8000 characters/);
  assert.equal((await w.tm.send({ chat: 'chat-dex', args: { to: 'Ada', text: 'hi' } })).text, 'Not sent: plan mode does not hand out work.');
  assert.match((await w.tm.send({ chat: 'chat-plain', args: { to: 'Ada', text: 'hi' } })).text, /only a teammate's chat/);
  w.settings.messaging = false;
  assert.equal((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'hi' } })).text, 'Not sent: messages between teammates are off in Conn\'s settings.');
  assert.equal(w.delivered.length, 0);
});

await check('a-reply-waits-for-work-handed-on', async () => {
  const w = world();
  w.tm.started({ chat: 'chat-milo' });
  const r1 = T.idOf((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'Check the cart' } })).text);
  w.tm.started({ chat: 'chat-ada', team: { id: r1 } });
  const r2 = T.idOf((await w.tm.send({ chat: 'chat-ada', args: { to: 'Dex', text: 'Mock the button' } })).text);
  assert.equal(entry(w, r2).depth, 2);
  assert.equal(entry(w, r2).parent, r1);
  // Ada's turn ends saying she asked Dex: Milo hears nothing yet.
  w.tm.turnEnded({ chat: 'chat-ada', id: r1, text: 'Asked Dex, will report back.' });
  assert.equal(w.delivered.filter((d) => d.kind === 'reply').length, 0);
  assert.equal(entry(w, r1).held, true);
  // Dex answers; the reply goes to Ada, and runs at Ada's depth for Milo's request.
  w.tm.started({ chat: 'chat-dex', team: { id: r2 } });
  w.tm.turnEnded({ chat: 'chat-dex', id: r2, text: 'Button mocked.' });
  const toAda = w.delivered.at(-1);
  assert.equal(toAda.kind, 'reply');
  assert.equal(toAda.to.chat, 'chat-ada');
  w.tm.started({ chat: 'chat-ada', team: { id: toAda.team.id } });
  assert.deepEqual(w.tm.originOf('chat-ada'), { chain: entry(w, r1).chain, depth: 1, request: r1 });
  // Ada's next turn, with Dex's answer, is what Milo gets, once.
  w.tm.turnEnded({ chat: 'chat-ada', id: toAda.team.id, text: 'Cart fine; Dex mocked the button.' });
  const toMilo = w.delivered.filter((d) => d.kind === 'reply' && d.to.chat === 'chat-milo');
  assert.equal(toMilo.length, 1);
  assert.equal(T.splitTeamMessage(toMilo[0].text).text, 'Cart fine; Dex mocked the button.');
  assert.equal(entry(w, r1).state, 'answered');
});

await check('a-held-reply-goes-when-the-work-handed-on-is-removed', async () => {
  const w = world();
  w.tm.started({ chat: 'chat-milo' });
  const r1 = T.idOf((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'Check' } })).text);
  w.tm.started({ chat: 'chat-ada', team: { id: r1 } });
  const r2 = T.idOf((await w.tm.send({ chat: 'chat-ada', args: { to: 'Dex', text: 'Help' } })).text);
  w.tm.turnEnded({ chat: 'chat-ada', id: r1, text: 'Waiting on Dex.' });
  assert.equal(w.tm.removed(r2), true);
  assert.equal(entry(w, r2).state, 'removed');
  const toMilo = w.delivered.filter((d) => d.kind === 'reply');
  assert.equal(toMilo.length, 1);
  assert.equal(T.splitTeamMessage(toMilo[0].text).text, 'Waiting on Dex.');
});

await check('the-hop-limit-on-the-way-round', async () => {
  const w = world();
  w.tm.started({ chat: 'chat-milo' });
  const a = T.idOf((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: '1' } })).text);
  w.tm.started({ chat: 'chat-ada', team: { id: a } });
  const b = T.idOf((await w.tm.send({ chat: 'chat-ada', args: { to: 'Dex', text: '2' } })).text);
  w.tm.started({ chat: 'chat-dex', team: { id: b } });
  const c = T.idOf((await w.tm.send({ chat: 'chat-dex', args: { to: 'Milo', text: '3' } })).text);
  w.tm.started({ chat: 'chat-milo', team: { id: c } });
  const d = await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: '4' } });
  assert.equal(d.text, 'Not sent: this request has already passed through 3 teammates (Milo → Ada → Dex). Do the rest yourself, or say in your reply what is still needed.');
  assert.equal(w.events.filter((e) => e.event === 'pause').length, 0, 'a hop refusal asks nobody');
});

await check('a-repeat-pauses-and-carry-on-forgives-it', async () => {
  const w = world();
  w.tm.started({ chat: 'chat-milo' });
  const a = T.idOf((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'say: ok' } })).text);
  w.tm.started({ chat: 'chat-ada', team: { id: a } });
  w.tm.turnEnded({ chat: 'chat-ada', id: a, text: 'Done.' });
  const reply = lastId(w);
  w.tm.started({ chat: 'chat-milo', team: { id: reply } });
  const again = await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'say:  OK' } });
  assert.match(again.text, /^Not sent: you sent Ada the same message less than a minute ago\.$/);
  const pause = w.events.find((e) => e.event === 'pause').payload;
  assert.equal(pause.chat, 'chat-milo');
  assert.equal(pause.title, 'Milo and Ada keep messaging each other on this request');
  // Only one card for the same rule on the same request.
  await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'say: ok' } });
  assert.equal(w.events.filter((e) => e.event === 'pause').length, 1);
  assert.deepEqual(w.tm.carryOn(pause.id, true), { ok: true, chat: 'chat-milo' });
  assert.ok(w.tm.carryOn(pause.id, true).error, 'answered once');
  w.tm.started({ chat: 'chat-milo' });
  const after = await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'say: ok' } });
  assert.ok(!after.isError, after.text);
});

await check('a-terminal-message-gets-no-reply', async () => {
  const w = world();
  const res = await w.tm.send({ chat: null, args: { to: 'Ada', text: 'say: From the shell.' } });
  assert.match(res.text, /^Sent to Ada\. A terminal has no chat/);
  const id = T.idOf(res.text);
  const sent = T.splitTeamMessage(w.delivered[0].text);
  assert.equal(sent.team.terminal, true);
  assert.equal(sent.team.from, 'a terminal agent');
  assert.equal(entry(w, id).depth, 1);
  w.tm.started({ chat: 'chat-ada', team: { id } });
  w.tm.turnEnded({ chat: 'chat-ada', id, text: 'ok' });
  assert.equal(w.delivered.length, 1, 'nothing went back');
  assert.equal(entry(w, id).state, 'answered');
});

await check('stop-teammate-messages', async () => {
  const w = world();
  w.tm.started({ chat: 'chat-milo' });
  const id = T.idOf((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'later' } })).text);
  const res = w.tm.stopAll();
  assert.deepEqual(res.removed, [id]);
  assert.equal(entry(w, id).state, 'removed');
  assert.equal(w.settings.messaging, false);
  assert.match((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'again' } })).text, /are off/);
});

await check('the-budget-counts-replies-and-never-refuses-them', async () => {
  const w = world({ perHour: 2 });
  w.tm.started({ chat: 'chat-milo' });
  const a = T.idOf((await w.tm.send({ chat: 'chat-milo', args: { to: 'Ada', text: 'one' } })).text);
  w.tm.started({ chat: 'chat-ada', team: { id: a } });
  w.tm.turnEnded({ chat: 'chat-ada', id: a, text: 'ok' });
  assert.equal(w.delivered.filter((d) => d.kind === 'reply').length, 1, 'the reply went at the limit');
  const third = await w.tm.send({ chat: 'chat-milo', args: { to: 'Dex', text: 'two' } });
  assert.match(third.text, /used its 2 messages for this hour/);
});

await check('a-ledger-left-by-a-gone-window', async () => {
  const file = path.join(home, 'stale.json');
  fs.writeFileSync(file, JSON.stringify({ messages: [
    { id: 'tmsg_dead0001', at: Date.now() - MIN, kind: 'request', chain: 'ch_x', depth: 1, parent: null, from: { teammate: 'tm_milo00', label: 'Milo' }, to: { teammate: 'tm_ada000', label: 'Ada' }, state: 'queued', pid: 999999999 },
    { id: 'tmsg_live0001', at: Date.now() - MIN, kind: 'request', chain: 'ch_y', depth: 1, parent: null, from: { teammate: 'tm_milo00', label: 'Milo' }, to: { teammate: 'tm_ada000', label: 'Ada' }, state: 'working', pid: process.pid },
    { id: 'bad', at: 1, kind: 'request', state: 'queued' },
  ] }));
  const w = world({ file });
  assert.equal(entry(w, 'tmsg_dead0001').state, 'failed');
  assert.equal(entry(w, 'tmsg_live0001').state, 'working');
  assert.equal(w.tm.ledger().length, 2, 'a malformed entry is dropped');
});

// ------------------------------------------------------ team and settings

await check('one-lead-at-a-time', () => {
  const { Teammates } = src('main/teammates.js');
  const file = path.join(home, 'team.json');
  const team = new Teammates(file);
  const milo = team.create({ name: 'Milo', dir: '/tmp/shop', lead: true });
  const dex = team.create({ name: 'Dex', dir: '/tmp/shop' });
  assert.equal(team.get(milo.id).lead, true);
  assert.equal(team.get(dex.id).lead, false);
  team.update(dex.id, { lead: true });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).teammates;
  assert.deepEqual(saved.filter((t) => t.lead).map((t) => t.name), ['Dex']);
  const ada = team.create({ name: 'Ada', dir: '/tmp/shop', lead: true });
  assert.deepEqual(team.list().filter((t) => t.lead).map((t) => t.id), [ada.id]);
});

await check('settings-team-section', () => {
  const { Settings } = src('main/settings.js');
  const file = path.join(home, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ team: { perHour: 999, messaging: false } }));
  const s = new Settings(file);
  assert.deepEqual(s.get('team'), { messaging: false, perHour: 200 });
  assert.deepEqual(new Settings(path.join(home, 'none.json')).get('team'), { messaging: true, perHour: 30 });
});

console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join(', ')}` : ''}`);
fs.rmSync(home, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
