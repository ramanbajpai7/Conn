import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useStickToBottomContext } from 'use-stick-to-bottom';
import { ArrowLeftIcon, ArrowUpCircleIcon, CheckIcon, ChevronRightIcon, CircleCheckIcon, FolderIcon, PinIcon, FileDownIcon, HistoryIcon, MessagesSquareIcon, PencilIcon, PlusIcon, RepeatIcon, RotateCcwIcon, SquareIcon, Undo2Icon } from 'lucide-react';

import { AgentPeek } from '@/components/agent-peek';
import { Conversation, ConversationContent, useTurnPin } from '@/components/ai-elements/conversation';
import { Message, MessageAction, MessageActions, MessageContent, MessageResponse } from '@/components/ai-elements/message';
import { DiffView, FileDiffs } from '@/components/diff-view';
import { RawOutput, TestResults, TestSummary } from '@/components/test-results';
import { BatchSteps, BrowserStrip, InputFields, InputFold, PermMark, ShownShot, Thumb, ToolOutput, ToolRow, ToolStrip } from '@/components/tool-row';
import { browserSentence, browserShots, isBrowser } from '@/lib/browser-steps';
import { AgentRow } from '@/components/agent-row';
import { PlanRow } from '@/components/plan-row';
import { ReasoningRow } from '@/components/reasoning-row';
import { FleetStrip } from '@/components/fleet-strip';
import { CARRY_ON, HandBackStrip } from '@/components/hand-back-strip';
import { SubagentSheet } from '@/components/subagent-sheet';
import { ChatFloor } from '@/components/working-panel';
import { ChatOverview } from '@/components/chat-overview';
import { ChatOutline, SHOW_TURN } from '@/components/chat-outline';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { Composer } from '@/components/composer';
import { QuestionCard } from '@/components/question-card';
import { MarketplaceDialog, marketplaceModal } from '@/components/customize-page';
import { SettingsDialog, settingsModal } from '@/components/settings-page';
import { ReleaseNotesText, PROVIDERS } from '@/components/settings-panel';
import { openUsage, UsageDialog } from '@/components/usage-page';
import { TokenInput } from '@/components/token-input';
import { StarterPrompts } from '@/components/starter-prompts';
import { TeammateWelcome } from '@/components/teammate-welcome';
import { NextSteps } from '@/components/next-steps';
import { nextSteps } from '@/lib/next-steps';
import { fixWords, vocabulary } from '@/lib/speech-fixes';
import { TokenText } from '@/components/token-text';
import { Sources, SourceList } from '@/components/sources';
import { TurnEdits } from '@/components/turn-edits';
import { CopyButton } from '@/components/copy-button';
import { fileCount, UndoEditsDialog, undoneCaption, useEditsOffer } from '@/components/undo-edits';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

import { clock, useTick } from '@/lib/clock';
import { useDictation } from '@/lib/dictation';
import { editHunks, hunkStats } from '@/lib/diff';
import { permPreview } from '@/lib/perm-preview';
import { DECISION_CARD, KeyHint, NeedsYou, PermPreview, chipClass } from '@/components/perm-preview';
import { MemoryLine, MessagedLine, MetaLine, RoutineLine, SeamLine, SkillLine } from '@/components/meta-line';
import { dropDraft, ownedStorageKey, readDraft, storageKeyOfRow, writeDraft } from '@/lib/drafts';
import { inTerminal, matches } from '@/lib/keys';
import { BROWSER_FOLD_AT_CALLS, FOLD_AT_CALLS, runs } from '@/lib/runs';
import { linksOf, turnSources, withoutLinks } from '@/lib/sources';
import { isLive, subagentsIn } from '@/lib/subagents';
import { parseTestRun } from '@/lib/test-runs';
import { historyTitle, imageSrc, threadReadTitle, toolImages, toolLabel, toolName, toolRecording, toolSummary, toolText } from '@/lib/tools';
import { attachPerms, turnEdits } from '@/lib/turns';

import { useAgent } from './useAgent';
import { useCatalog } from './useCatalog';
import { useProject } from './useProject';
import { useSettings, useUpdates } from './useSettings';
import { enterFullPage, leaveFullPage, runCommand, toast } from '../app.js';
import { BoardPage, ChatSheetHead } from '@/components/board-page';
import { PipelinesDialog, pipelinesModal } from '@/components/pipelines-page';
import { PipelineDialog } from '@/components/pipeline-dialog';
import { ScheduleDialog, scheduleModal } from '@/components/schedule-page';
import { HomePage } from '@/components/home-page';
import { RoutineDialog } from '@/components/routine-dialog';
import { SkillProposalCard } from '@/components/skill-proposal-card';
import { boardState, getBoardVersion, lastSpace, rememberSpace, setPage, showPage, subscribeBoard } from './shell/board-store.js';
import { closeSheet, getSheet, openSheet, publish, subscribeAgents, toggleSheetFull } from './shell/agents-store.js';
import { setLayout } from './shell/layout-store.js';
import { Activity, OpenIn, PanelToggle, SessionToggle, SidebarButton } from './shell/HeaderTools';
import { ComposerFloat, focusFloat } from './shell/composer-float.js';
import { PortalHost } from './lib/portal-host.js';
import { canvasState, onSelection, select, setBoard } from './shell/canvas-store.js';
import { nextSlot, selectionBrief } from './shell/canvas-schema.js';
import { MENTIONS, mentionBlocks } from './lib/conn-mentions.js';
import { mentionsIn } from './lib/tokens.js';
import { imageHead, plainText } from '../../shared/attachments.js';
import { markUp } from '@/lib/attachments';
import { withAnswers } from '../../shared/ask-answers.js';
import { isInternalAnswerArtifact } from '../../shared/assistant-output.js';
import { splitInstructions, takesInstructions } from '../../shared/teammate.js';
import { activityLine, blockedIn, daySeparators, deniedIn, doingNow, failedIn, turnFolds } from '@/lib/turn-fold';
import { cn } from '@/lib/utils';
import { ProviderLogo } from '@/components/provider-logo';
import { TeammateAvatar } from '@/components/teammate-avatar';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  getTeammatesVersion, openEditor, providerLabel, setActiveTeammate, subscribeTeammates, teammateById, teammatesState,
} from './shell/teammates-store.js';
import { getRailVersion, isDone, isPinned, keptChats, liveChats, relative, subscribeRail, teammateChats } from './shell/rail-store.js';
import { chatsOf as recallChatsOf, getRecallVersion, loadChats, openKept, startRecall, subscribeRecall } from './shell/recall-store.js';
import KeptChat from './shell/KeptChat.jsx';
import { getTeamVersion, loadTeam, subscribeTeam, teamEntry } from './shell/team-store.js';
import { SHOW_ROW, openRow, openSent } from './shell/team-jump.js';
import { idOf, isRefusal, splitTeamMessage, teamTool } from '../../shared/team-message.js';
import { splitRoutine, shortTime } from '../../shared/routine.js';
import { routineTool, idOf as routineIdOf, isRefusal as routineRefused, CREATE as CREATE_ROUTINE, UPDATE as UPDATE_ROUTINE } from '../../shared/routine-tool.js';
import { skillTool, savedOf as skillSavedOf, proposalOf as skillProposalOf, isRefusal as skillRefused, SAVE as SAVE_SKILL } from '../../shared/skill-tool.js';
import { titleOf as skillTitleOf } from '../../shared/conn-skill.js';
import {
  getSkillsVersion, openProposals, openSkills, proposalById, startSkills, subscribeSkills, undoSave as undoSkillSave, wasUndone as skillUndone,
} from './shell/skills-store.js';
import {
  editRoutine, getRoutinesVersion, loadHistory, loadRoutines, openRoutineDialog, pauseRoutines, routineById, setRoutineOn, startRoutines, subscribeRoutines,
} from './shell/routines-store.js';
import { memoryTool, idsOf as memoryIdsOf, isRefusal as memoryRefused, LINE_TOOLS as MEMORY_LINE_TOOLS } from '../../shared/memory-tool.js';
import { recallTool } from '../../shared/recall-tool.js';
import {
  entriesOf, focusProfile, getMemoryVersion, loadMemory, reviewChat, startMemory, subscribeMemory, undoMemory,
} from './shell/memory-store.js';
import { openTab } from './shell/tabs-store';
import { project as focusedDir } from '../project.js';
// The messenger (teammates phase 6c).
import { ActionCard, actionChip } from '@/components/action-card';
import { WorkLine } from '@/components/work-line';
import { TypingBubble } from '@/components/typing-bubble';
import { StepsSheet } from '@/components/steps-sheet';
import { messengerRows, plainAsk, presenceOf, PRESENCE_WORD, activityOf, hiddenTarget } from '@/lib/messenger';
import { actionCard, answerCard, getActionsVersion, loadActions, subscribeActions } from './shell/actions-store.js';
import { getWorkVersion, loadWork, openWork as openWorkList, subscribeWork, workEntry, delegatedBy } from './shell/work-store.js';
import { openWork, openWorkLine } from './shell/team-jump.js';
import { actionTool, idOf as actionIdOf, isRefusal as actionRefused, problems as actionProblems, splitAnswer } from '../../shared/action-tool.js';
import { splitReport, splitTask, workTool } from '../../shared/work-tool.js';
import { tourSignal } from './tours/tour-store.js';

// Everything clipped to a message becomes a preamble above what was typed. An
// element picked out of the preview is described in full; a picture travels as
// real image bytes and only needs naming here; any other file is named by its
// path, because the agent can open it itself and a pasted-in log is a waste of
// the context window.
// What the person wrote against the attachment, folded onto one line. A block
// is a head line and its indented continuations, so a note with a newline in it
// would end the block early and leave the rest as loose prose.
const noteLine = (a) => (a.note ? `  note: ${String(a.note).replace(/\s+/g, ' ').trim()}` : null);

// Frames picked on the board are a $canvas mention nobody had to type.
function mentionNames(list, body) {
  const names = mentionsIn(body);
  if (list.some((a) => a.kind === 'frames')) names.add('canvas');
  return names;
}

function attachmentText(list, body, names, { provider, canvas }) {
  const lines = [];

  for (const a of list) {
    if (a.kind === 'element' && a.hit.area) {
      const { hit, shotPath } = a;
      const named = (c) => `${c.role === 'generic' ? c.tag : c.role} ${JSON.stringify(c.name)}${c.ref ? ` (${c.ref})` : ''}`;
      lines.push([
        '[preview area]',
        `  area: ${hit.rect.w}x${hit.rect.h} at ${hit.rect.x},${hit.rect.y} in the viewport, page scrolled to ${hit.scroll.x},${hit.scroll.y}`,
        hit.contains.length ? `  contains: ${hit.contains.map(named).join(', ')}` : null,
        shotPath ? `  screenshot: ${shotPath}` : null,
        noteLine(a),
      ].filter(Boolean).join('\n'));
    } else if (a.kind === 'element') {
      const { hit, shotPath } = a;
      lines.push([
        '[preview element]',
        `  css: ${hit.css}`,
        `  element: ${hit.role === 'generic' ? hit.tag : hit.role} ${JSON.stringify(hit.name || hit.text || '')}`,
        `  ref: ${hit.ref}   size: ${hit.rect.w}x${hit.rect.h} at ${hit.rect.x},${hit.rect.y}`,
        shotPath ? `  screenshot: ${shotPath}` : null,
        noteLine(a),
      ].filter(Boolean).join('\n'));
    } else if (a.kind === 'image') {
      lines.push([
        imageHead(a.name),
        a.path ? `  file: ${a.path}` : null,
        noteLine(a),
      ].filter(Boolean).join('\n'));
    } else if (a.kind === 'file') {
      lines.push([
        `[attached file] ${a.name}`,
        `  path: ${a.path}`,
        noteLine(a),
        '  Read it before answering.',
      ].filter(Boolean).join('\n'));
    } else if (a.kind === 'frames') {
      lines.push(selectionBrief(a.frames, canvas));
    }
  }
  lines.push(...mentionBlocks(names, body, { provider, canvas, slot: nextSlot(canvasState.board) }));

  return lines.length ? lines.join('\n\n') + '\n\n' : '';
}

const EMPTY_DRAFT = { text: '', attachments: [] };
const restoredDraft = (storageKey) => ({ ...EMPTY_DRAFT, text: readDraft(storageKey) });

// Between a message going out and the first row coming back, and again between
// one tool finishing and the next starting, the transcript holds still. A held
// transcript and a hung agent look identical, so a shimmering "Thinking" fills
// those gaps. It is only up when nothing else on screen is already moving:
// streaming text, a tool mid-call and a subagent still running in the
// foreground all say the same thing on their own, and a question is waiting on
// the human, not the model. A backgrounded subagent is the exception, its
// shimmer is about its own work and the main turn is off waiting on something
// else, so the gap here still needs filling.
function stalled(items) {
  const last = items[items.length - 1];
  if (!last) return true;
  if (last.kind === 'assistant' || last.kind === 'reasoning') return !last.streaming;
  if (last.kind === 'tool') return last.state !== 'input-available' && last.state !== 'input-streaming';
  if (last.kind === 'agent') return last.status !== 'running' || !!last.background;
  if (last.kind === 'perm') return !!last.decided;
  return true;
}

// When `on` has been true for a whole `ms`, the moment it went true. Zero the
// rest of the time. The gap between one tool finishing and the next starting
// is usually a couple of hundred milliseconds of wire, and a line that flashes
// up in every one of those gaps is worse than no line: it turns a turn that is
// going fine into a strobe.
function useSettled(on, ms) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!on) {
      setAt(0);
      return undefined;
    }
    const began = Date.now();
    const t = setTimeout(() => setAt(began), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return at;
}

// The word on its own was the whole answer for a while, and it is not enough.
// A shimmer sweeps at the same rate after ninety seconds as after two, so a
// long tool call and a dead socket look identical, and the person sits there
// deciding whether to reload. A number that goes up cannot be faked by a stuck
// render. It waits a couple of seconds first, because a clock reading 0:00 on
// a wait nobody had noticed yet only invents the worry.
function ThinkingLine({ since }) {
  useTick(true);
  const held = Date.now() - since;

  return (
    <div className="conn-in flex h-7 items-center gap-1.5 px-1.5">
      {/* Same two columns the tool rows spend on the chevron and the icon,
          so "Thinking" starts where "Edit" does instead of hanging off the
          left of the list. */}
      <span className="w-3 shrink-0" />
      <span className="w-3.5 shrink-0" />
      <Shimmer className="text-[13px]">Thinking</Shimmer>
      {held >= 2500 && (
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground/70">{clock(held)}</span>
      )}
    </div>
  );
}

// The turn's own clock, up in the header beside the chat's name. Deliberately
// not a second shimmer: two things pulsing at once read as two separate states
// and the reader goes looking for the difference. A dot and a number, and the
// number is the point. This one runs the whole turn, including the stretches
// where a tool row or a subagent is already saying its own piece, so there is
// never a moment with nothing on screen moving.
function TurnClock({ since, className }) {
  useTick(true);

  return (
    <span className={cn('conn-in ml-3 flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs', className)}>
      <span className="size-1.5 animate-pulse rounded-full bg-working" />
      working
      {since > 0 && <span className="font-mono tabular-nums">{clock(Date.now() - since)}</span>}
    </span>
  );
}

// Shown at most once per launch for a given installed version. `open` is
// computed by the caller from state lifted to App itself: the Updates page
// and the chat both mount and unmount this component as navigation toggles
// between them, so state kept here would forget a dismissal on every trip
// back to the chat. "Later" leaves `restart.ready` alone, so the dot on the
// Updates nav item (updatesBehind, in settings-panel.jsx) and the row in the
// Updates page keep the offer around for whenever the person gets to it.
function RestartDialog({ updates, busy, open, onDismiss }) {
  const { restart } = updates;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onDismiss(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Conn {restart.installed} is installed</DialogTitle>
          <DialogDescription>
            Restart to use it.
            {busy && ' An agent turn is running in a chat. Restarting stops it, the same as quitting would.'}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onDismiss}>Later</Button>
          <Button onClick={updates.relaunch}>Restart now</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The first launch on a new version, once. The version is recorded as seen
// only when this is closed, so a launch that quits before anyone reads it asks
// again next time.
function WhatsNewDialog({ release, onDismiss }) {
  return (
    <Dialog open={!!release} onOpenChange={(next) => { if (!next) onDismiss(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>What's new in Conn {release?.version}</DialogTitle>
          <DialogDescription>
            {release?.publishedAt
              ? `You are now on ${release.version}, released ${new Date(release.publishedAt).toLocaleDateString()}.`
              : `You are now on ${release?.version}.`}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto text-sm">
          <ReleaseNotesText notes={release?.notes} />
        </div>
        <DialogFooter>
          <Button onClick={onDismiss}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const PERM_KEYS = { y: 'allow', a: 'always', n: 'deny' };

// A card may take focus from nowhere, the transcript or an empty message box,
// never from a draft, a terminal or a dialog. With the box floating, focus is
// read across both documents, so nowhere is either one's body.
function focusIsIdle() {
  const el = document.activeElement;
  if (!el || el === el.ownerDocument.body) return true;
  if (el.closest('[role="log"]')) return true;
  return el.matches('#composer [contenteditable="true"]') && !el.textContent.trim();
}

const allowButton = (doc, id) => doc.querySelector(`[data-perm-allow="${CSS.escape(id)}"]`);

const permAnnouncement = (item) =>
  item.tool === 'AskUserQuestion' ? 'Question from the agent' : `Permission needed: ${toolName(toolLabel(item.tool))}`;

const permTitleId = (id) => `perm-title-${id}`;

/* An empty chat holds its box in the middle of the sheet. The first message
   sends it to the bottom, and rather than jump it slides from where it was:
   its last place while empty is kept, and on the render that fills the chat it
   is drawn back there and let go (FLIP). Switching to another chat is not a
   send, so that jumps. */
function useDropToBottom(empty, key, float) {
  const last = useRef(null);
  useLayoutEffect(() => {
    const el = !float && document.getElementById('composer');
    if (!el) { last.current = null; return; }
    if (empty) { last.current = { key, top: el.getBoundingClientRect().top }; return; }
    const was = last.current;
    last.current = null;
    if (!was || was.key !== key || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dy = was.top - el.getBoundingClientRect().top;
    if (Math.abs(dy) < 2) return;
    const css = getComputedStyle(el);
    // The token may come back as 200ms or as .2s.
    const dur = css.getPropertyValue('--dur-base').trim();
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
      duration: (parseFloat(dur) * (dur.endsWith('ms') ? 1 : 1000)) || 200,
      easing: css.getPropertyValue('--ease-snap').trim() || 'ease-out',
    });
  });
}

export default function App() {
  const agent = useAgent();
  const float = useContext(ComposerFloat);
  // The chat's transcript, moved over the page above the floating box. Open
  // only for this run of the app, and only while there is a box to sit on.
  const [peekOpen, setPeekOpen] = useState(false);
  const peeking = !!float && peekOpen;
  // The document the transcript is drawn in, read by everything that looks
  // for its rows or listens for keys and focus in it.
  const chatDoc = peeking ? float.ownerDocument : document;
  const chatDocRef = useRef(chatDoc);
  chatDocRef.current = chatDoc;
  // The Agents tab draws from this chat's state but mounts in the right column.
  useEffect(() => publish(agent));
  // Which teammate the chat on screen is with, for the rail's highlight and
  // the right column's label.
  const teammatesVersion = useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const teammate = teammateById(agent.teammate);
  useEffect(() => { setActiveTeammate(teammate?.id || null); }, [teammate?.id]);
  // The ledger of teammates' messages, which the lines read their state from.
  useEffect(() => { loadTeam(); }, []);
  // The messenger's cards and project work (phase 6c).
  useEffect(() => { loadActions(); loadWork(); }, []);
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
  // The Steps sheet of a teammate's message, read-only.
  const [stepsOf, setStepsOf] = useState(null);
  useEffect(() => {
    const show = (e) => setStepsOf(e.detail || null);
    window.addEventListener(OPEN_STEPS, show);
    return () => window.removeEventListener(OPEN_STEPS, show);
  }, []);
  useEffect(() => { setStepsOf(null); }, [agent.activeKey]);
  // The Canvas shows the chat on screen's board, in the folder that chat runs in.
  useEffect(() => { setBoard(agent.project, agent.canvas); }, [agent.project, agent.canvas]);
  const sheet = useSyncExternalStore(subscribeAgents, getSheet, getSheet);
  const subagents = useMemo(() => subagentsIn(agent.items), [agent.items]);
  const working = useMemo(() => subagents.filter(isLive), [subagents]);
  const sheetItem = sheet ? subagents.find((a) => a.id === sheet.id) || null : null;
  const catalog = useCatalog();
  const project = useProject();
  const { settings, set, reset } = useSettings();
  // A teammate's chat draws as a messenger unless Settings turned it off.
  const messenger = !!teammate && settings?.messenger?.on !== false;
  const view = messenger ? 'messenger' : 'developer';
  const presence = messenger ? presenceOf({ busy: agent.busy, items: agent.items }, { work: openWorkList(teammate.id) }) : 'idle';
  // A project chat a teammate started: its header links back (phase 6c).
  const delegated = !teammate ? delegatedBy({ key: agent.activeKey, head: agent.head }) : null;
  const delegator = delegated ? teammateById(delegated.teammate) : null;
  const updates = useUpdates();
  const [restartDismissedFor, setRestartDismissedFor] = useState(null);
  const dismissRestart = useCallback(
    () => setRestartDismissedFor(updates.restart.installed),
    [updates.restart.installed],
  );
  const restartOpen = !!(updates.restart.ready && updates.restart.installed !== restartDismissedFor);
  const [whatsNew, setWhatsNew] = useState(null);
  useEffect(() => { window.conn.updates.whatsNew().then(setWhatsNew).catch(() => {}); }, []);
  const dismissWhatsNew = useCallback(() => {
    set({ notices: { whatsNew: whatsNew.version } });
    setWhatsNew(null);
  }, [whatsNew, set]);
  // Home or the Board, in the chat's place, with the rail left up. Settings,
  // the Marketplace, Pipelines, Schedule and Usage are modals over whichever
  // is up.
  useSyncExternalStore(subscribeBoard, getBoardVersion, getBoardVersion);
  const page = boardState().page;
  useLayoutEffect(() => {
    if (page) enterFullPage();
    else leaveFullPage();
  }, [page]);
  /* Where the window opens: the space it was last on, Home or the chats.
     A first launch with a team opens on Home, the place to see it at a
     glance; with no teammates the chats stay first, as they always were.
     Decided once, when the team has loaded, and never over a page something
     else asked for in the meantime (the tray's Schedule, say). */
  const launched = useRef(false);
  useEffect(() => {
    if (launched.current || !teammatesState().loaded) return;
    launched.current = true;
    const last = lastSpace();
    if (teammatesState().list.length && last !== 'chats' && !boardState().page) setPage('home');
  }, [teammatesVersion]);
  // Remembered from then on; the other pages are visits, not a space to
  // come back to.
  useEffect(() => {
    if (!launched.current) return;
    if (page === 'home') rememberSpace('home');
    else if (!page) rememberSpace('chats');
  }, [page]);
  // Picking a chat, from the rail, the palette or a run's stage, means you want
  // to read it, so whichever full page or modal is up gives the window back.
  const showChat = useCallback(() => {
    setPage(null);
    marketplaceModal.close();
    settingsModal.close();
    pipelinesModal.close();
    scheduleModal.close();
  }, []);
  // Routines: the rail's counts, the Profile's section and the chat's lines
  // read them. Main asks for Schedule from the tray or a
  // notification, on History filtered to what it said.
  useEffect(() => {
    startRoutines();
    // Conn skills (phase 6): the suggestion cards, the rail's Needs you and
    // the palette read the library, so it is followed from the start.
    startSkills();
    return window.conn.routines?.onOpen?.(({ filter } = {}) => {
      scheduleModal.open();
      loadHistory(filter ? { filter } : {});
    });
  }, []);
  const agentRef = useRef(agent);
  agentRef.current = agent;
  const exporting = useRef(false);
  const [exportBusy, setExportBusy] = useState(false);
  const exportChat = useCallback(async () => {
    const now = agentRef.current;
    if (!now.session) return toast('Nothing to export yet', 'Send a message first.');
    if (now.busy) return toast('Export when the reply ends', 'The transcript on disk does not have this turn yet.');
    if (exporting.current) return undefined;
    exporting.current = true;
    setExportBusy(true);
    const last = now.items.findLast((it) => !it.parent && (it.kind === 'user' || it.kind === 'assistant') && it.text);
    const res = await window.conn.chat.export(now.head || now.session, now.project, now.title, last?.text, now.segments).catch((e) => ({ error: e.message }));
    exporting.current = false;
    setExportBusy(false);
    if (res?.error) toast('Could not export the chat', res.error);
    else if (res?.incomplete) toast('Chat exported without its last message', `The transcript on disk did not have it yet. ${res.path}`);
    else if (res?.path) toast('Chat exported', res.path);
    return undefined;
  }, []);
  const copyLastReply = useCallback(async () => {
    const reply = agentRef.current.items.findLast((it) =>
      !it.parent && it.kind === 'assistant' && it.text && !it.streaming && !isInternalAnswerArtifact(it.text));
    if (!reply) return toast('Nothing to copy yet', 'The assistant has not replied.');
    try {
      await navigator.clipboard.writeText(reply.text);
    } catch (e) {
      return toast('Could not copy the reply', e.message);
    }
    return toast('Copied the last reply', '');
  }, []);
  // A half-typed message belongs to the chat it was typed in, so drafts are
  // kept per chat rather than following you around the rail.
  const [drafts, setDrafts] = useState({});
  const key = agent.activeKey;
  const chatsRef = useRef(agent.chats);
  chatsRef.current = agent.chats;
  const activeKeyRef = useRef(key);
  activeKeyRef.current = key;
  const activeChat = agent.chats.find((c) => c.key === key);
  const storageKey = activeChat ? ownedStorageKey(agent.chats, activeChat) : null;
  const draft = drafts[key] || restoredDraft(storageKey);
  const text = draft.text;
  const attachments = draft.attachments;
  useEffect(() => writeDraft(storageKey, text), [storageKey, text]);

  // The bridge below hands these to the vanilla half once and never rebinds,
  // so they read the chat that is open now rather than the one that was open
  // when the bridge was installed. Keyed off a ref for that reason.
  const keyRef = useRef(key);
  keyRef.current = key;
  const storageKeyRef = useRef(storageKey);
  storageKeyRef.current = storageKey;

  // Held here rather than in the composer because the dictation chord works
  // from anywhere in the window, and its words go through this box.
  const input = useRef(null);
  // Project words Whisper cannot know, respelled after each take: the skills
  // in the catalog and the names of the open folders.
  const folderNames = (project.projects || []).map((p) => p.name).join('\n');
  const vocab = useMemo(
    () => vocabulary([...(catalog.skills || []).map((s) => s.name), ...folderNames.split('\n').filter(Boolean)]),
    [catalog.skills, folderNames],
  );
  const fixDictated = useCallback((t) => fixWords(t, vocab), [vocab]);
  const dictation = useDictation({
    input,
    chat: key,
    command: settings?.dictation?.command,
    model: settings?.dictation?.model,
    fix: settings?.dictation?.fixWords === false ? null : fixDictated,
  });

  const editDraft = useCallback((field, next) => {
    const k = keyRef.current;
    setDrafts((all) => {
      const cur = all[k] || restoredDraft(storageKeyRef.current);
      return { ...all, [k]: { ...cur, [field]: typeof next === 'function' ? next(cur[field]) : next } };
    });
  }, []);
  const setText = useCallback((next) => editDraft('text', next), [editDraft]);
  const setAttachments = useCallback((next) => editDraft('attachments', next), [editDraft]);
  const setNote = useCallback(
    (id, note) => setAttachments((list) => list.map((a) => (a.id === id ? { ...a, note } : a))),
    [setAttachments],
  );
  // The marks drawn on a picture, burnt into the copy the agent gets.
  const setMarks = useCallback(async (item, marks) => {
    const next = await markUp(item, marks);
    setAttachments((list) => list.map((a) => (a.id === item.id ? { ...a, ...next } : a)));
  }, [setAttachments]);

  // The frames selected on the canvas ride along as one chip, so "make this
  // darker" reaches the agent with the files it means.
  useEffect(() => onSelection((frames) => setAttachments((list) => {
    const rest = list.filter((a) => a.kind !== 'frames');
    if (!frames.length) return rest;
    return [...rest, { id: 'frames', kind: 'frames', frames: frames.map((f) => ({ file: f.file, name: f.name })) }];
  })), [setAttachments]);

  // Bridge to the vanilla half: the picker pushes here, the preview's error
  // card sends straight through.
  useEffect(() => {
    // The note was written in the page, on a bar anchored to the element, so it
    // arrives with the hit rather than being asked for once it gets here.
    window.addAttachment = (hit, shotPath) =>
      setAttachments((a) => [
        ...a,
        { id: `el${Date.now()}`, kind: 'element', hit, shotPath, note: hit.note || '' },
      ]);
    window.sendToAgent = (t) => agent.send(t);
    window.connChat = {
      // `keepPage` is the Board's sheet: the chat opens beside the lanes and
      // the Board stays. Everything else opening a chat wants it on screen.
      open: (chat, { keepPage = false } = {}) => { if (!keepPage) showChat(); return agent.open(chat); },
      // The spaces rail's Chats: back from whichever page is up.
      home: showChat,
      newChat: (dir) => { showChat(); return agent.reset(dir); },
      // A new conversation with a teammate, from the rail or the editor.
      startTeammate: (tm) => { showChat(); return agent.startTeammate(tm); },
      // A new chat owes the rollover packet of a kept chat (phase 5b).
      owePacket: (key, packet) => agent.owePacket?.(key, packet),
      // The folder changed under us, so every chat here goes with it.
      clearChats: agent.clear,
      // Deleting one, transcript and all. The draft goes with it: half a
      // message typed into a chat that no longer exists is nobody's to keep.
      remove: async (chat) => {
        const stored = storageKeyOfRow(chatsRef.current, chat);
        const res = await agent.removeChat(chat);
        if (chat.key) setDrafts(({ [chat.key]: _gone, ...rest }) => rest);
        if (!res?.error) dropDraft(stored);
        return res;
      },
      rename: (chat, title) => {
        if (chat?.key) return agent.renameChat(chat.key, title);
        if (!chat?.id) return { error: 'That chat has not been saved yet.' };
        return window.conn.agent.rename(chat.id, title)
          .then((res) => { if (!res?.error) window.connRail?.refresh(); return res; })
          .catch((e) => ({ error: e.message }));
      },
      settings: (at) => {
        if (typeof at === 'string') return settingsModal.open(at);
        return settingsModal.get() === null ? settingsModal.open('appearance') : settingsModal.close();
      },
      customize: (at) => marketplaceModal.open(typeof at === 'string' ? at : 'templates'),
      // Conn skills (phase 6): Marketplace › Skills at the Conn tab, the editor
      // on a new skill, or the oldest suggestion waiting for the person.
      skills: ({ create = false, review = false } = {}) => {
        const first = review ? openProposals()[0] : null;
        return openSkills(first ? { proposal: first.id } : { create });
      },
      // Usage, a modal over whatever is up, on one CLI's tab when a plan
      // meter in the rail asks for it.
      usage: (id) => openUsage(typeof id === 'string' ? id : null),
      // What a pipeline run needs from the chats: start one off screen, send to
      // it, read it back.
      spawn: agent.spawn,
      sendTo: agent.sendTo,
      chatOf: agent.chatOf,
      board: (show) => showPage('board', show),
      // Home: the whole team at a glance, the spaces rail's first item.
      // (`home` above is the rail's Chats, named before Home existed.)
      teamHome: (show) => showPage('home', show),
      /* A permission answered away from its chat, from Home's Needs you.
         Only Allow and Deny: a question or a pause opens its chat, where the
         full card is. */
      decide: (key, id, decision) => agent.decide(id, decision, undefined, key),
      pipelines: (show) => pipelinesModal.show(show),
      // Schedule, a new routine and Pause routines: the rail, the
      // palette, the tray and a notification all come through here.
      schedule: (show) => scheduleModal.show(show),
      newRoutine: (teammate) => openRoutineDialog({ teammate: typeof teammate === 'string' ? teammate : null }),
      pauseRoutines: () => pauseRoutines(),
      /* A teammate's Profile, at a section of its Library: the editor's
         counts link and the palette's Open Ada's memory. */
      profile: (id, section = 'memory') => {
        showChat();
        focusProfile(id, section);
        openTab(focusedDir.focused, 'teammate');
      },
      // The palette's Review this chat for memories.
      reviewMemory: () => {
        const chat = chatsRef.current.find((c) => c.key === activeKeyRef.current);
        const mate = chat?.teammate ? teammateById(chat.teammate) : null;
        if (!mate) return toast('Not a teammate\'s chat', 'Only a teammate keeps a memory. Open a chat with one first.');
        return reviewChat({ key: chat.key, session: chat.session }, { name: mate.name });
      },
      exportChat,
      copyLastReply,
      dictate: dictation.toggle,
      // In the peek, the keyboard is moved into the box's view as well.
      jumpPermission: () => {
        const doc = chatDocRef.current;
        const oldest = doc.querySelector('[data-perm-card]');
        const target = oldest?.querySelector('[data-perm-allow]') || oldest?.querySelector('button, input, [tabindex]');
        if (!target) return;
        if (doc !== document) focusFloat();
        target.focus();
      },
      // A shortcut for typing $canvas, and the canvas opens to show what comes back.
      design: () => {
        setText((t) => (mentionsIn(t).has('canvas') ? t : `${t}${t && !/\s$/.test(t) ? ' ' : ''}$canvas `));
        runCommand('canvas', true);
        runCommand('focusComposer');
      },
      // Removing the chip lets go of the frames on the board as well.
      deselectFrames: () => select([]),
      // The palette's and the app menu's Stop teammate messages.
      stopTeamMessages: agent.stopTeamMessages,
      // The chat box, wherever it is: in the chat or floating at full width,
      // where the keyboard has to be moved into its view as well. With no
      // float up, main has nothing to focus and does nothing.
      focusComposer: () => {
        focusFloat();
        input.current?.focus();
      },
      // A suggestion from the teammate panel: the words replace the draft,
      // the caret goes after them, and nothing is sent.
      prefill: (words) => {
        showChat();
        focusFloat();
        if (input.current?.replaceText) input.current.replaceText(words);
        else setText(words);
        input.current?.focus();
      },
    };
    return () => { window.addAttachment = null; window.sendToAgent = null; window.connChat = null; };
  }, [agent.send, agent.sendTo, agent.spawn, agent.chatOf, agent.open, agent.reset, agent.startTeammate, agent.clear, agent.removeChat, agent.renameChat, agent.stopTeamMessages, agent.decide, showChat, dictation.toggle, exportChat, copyLastReply]);

  // Escape also stops the turn when focus is nowhere or in the transcript,
  // wherever the transcript is drawn. On the Board, Escape closes the sheet
  // and then the Board, so a turn in the sheet is stopped from its composer.
  useEffect(() => {
    if (!agent.busy || page) return undefined;
    const onKey = (e) => {
      const t = e.target;
      if (e.defaultPrevented || !matches(e, 'stopTurn') || inTerminal(t)) return;
      const idle = !(t instanceof Element) || t === t.ownerDocument.body || t === t.ownerDocument.documentElement
        || (!!t.closest('[role="log"]') && !t.closest('input, textarea, [contenteditable="true"]'));
      if (!idle) return;
      e.preventDefault();
      agent.interrupt();
    };
    const wins = [...new Set([window, chatDoc.defaultView])];
    for (const w of wins) w.addEventListener('keydown', onKey);
    return () => { for (const w of wins) w.removeEventListener('keydown', onKey); };
  }, [agent.busy, agent.interrupt, page, chatDoc]);

  // A card that arrives in the chat on screen is announced, and takes focus
  // when focus is idle. An answered card passes focus to the next one, then to
  // the composer.
  const waiting = useMemo(() => agent.items.filter((it) => it.kind === 'perm' && !it.decided), [agent.items]);
  const cards = useMemo(() => waiting.filter((it) => it.tool !== 'AskUserQuestion').map((it) => it.id), [waiting]);
  const waitingKey = waiting.map((it) => it.id).join('\n');
  const seenCards = useRef({ chat: null, ids: [], waiting: [] });
  const cardFocus = useRef(null);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const track = (e) => { cardFocus.current = e.target.closest?.('[data-perm-card]')?.dataset.permCard ?? null; };
    chatDoc.addEventListener('focusin', track);
    return () => chatDoc.removeEventListener('focusin', track);
  }, [chatDoc]);
  useEffect(() => {
    const prev = seenCards.current;
    seenCards.current = { chat: agent.activeKey, ids: cards, waiting: waiting.map((it) => it.id) };
    const switchedChat = prev.chat !== agent.activeKey;
    const arrived = switchedChat ? undefined : waiting.findLast((it) => !prev.waiting.includes(it.id));
    const next = arrived ? permAnnouncement(arrived) : '';
    // A live region speaks only when its text changes, so a second card for the
    // same tool flips a trailing no-break space to be heard at all.
    setAnnouncement((said) => (next && said === next ? `${next} ` : next));
    if (switchedChat) return;
    const answered = prev.ids.includes(cardFocus.current) && !cards.includes(cardFocus.current);
    const focused = document.activeElement;
    if (answered && (!focused || focused === focused.ownerDocument.body)) {
      cardFocus.current = null;
      if (cards.length) allowButton(chatDoc, cards[0])?.focus();
      else runCommand('focusComposer');
    } else if (cards.some((id) => !prev.ids.includes(id)) && focusIsIdle()) {
      allowButton(chatDoc, cards[0])?.focus();
    }
  }, [agent.activeKey, waitingKey]);

  // A release that landed while the window was open, said where the person
  // already is. Update starts the download; Install is a second toast once the
  // file is here. An agent update runs in a terminal, which is the same command
  // the settings page would have run. Later is the only button that stops the
  // news coming back for this version.
  const AGENTS = ['claude', 'codex', 'cursor', 'grok', 'opencode', 'copilot'];
  useEffect(() => {
    if (settings?.startup.checkUpdates) updates.check();
  }, [settings?.startup.checkUpdates, updates.check]);

  useEffect(() => {
    if (!settings?.startup.checkUpdates) return;
    const told = settings.notices || {};
    const { app } = updates;
    const fetching = updates.progress && !updates.progress.done;

    if (app.behind && told.app !== app.latest && !updates.file && !fetching) {
      const canFetch = updates.kind !== 'dev' && app.asset;
      toast(`Conn ${app.latest} is out`, `You are on ${app.current}.`, [
        ...(canFetch ? [{
          label: 'Update',
          primary: true,
          run: async () => {
            const path = await updates.download();
            if (!path) toast('Could not update Conn', 'The download did not finish.', [{ label: 'OK', primary: true }]);
          },
        }] : []),
        { label: 'Later', run: () => set({ notices: { app: app.latest } }) },
      ], { id: `update-app-${app.latest}`, duration: Infinity });
    }

    for (const id of AGENTS) {
      const cli = updates[id];
      const command = PROVIDERS[id]?.update;
      if (!cli?.behind || !command || told[id] === cli.latest) continue;
      toast(`${PROVIDERS[id].label} ${cli.latest} is out`, `You are running ${cli.running?.version}.`, [
        {
          label: 'Update',
          primary: true,
          run: () => {
            runCommand('runInTerminal', command);
            set({ notices: { [id]: cli.latest } });
          },
        },
        { label: 'Later', run: () => set({ notices: { [id]: cli.latest } }) },
      ], { id: `update-${id}-${cli.latest}`, duration: Infinity });
    }
  }, [
    updates.app.behind, updates.app.latest, updates.app.current, updates.app.asset,
    updates.kind, updates.file, updates.progress,
    updates.claude, updates.codex, updates.cursor, updates.grok, updates.opencode, updates.copilot,
    updates.download, updates.check,
    settings?.startup.checkUpdates, settings?.notices,
    set,
  ]);

  useEffect(() => {
    if (!updates.file || updates.installing || updates.installed) return;
    const name = updates.app.latest ? `Conn ${updates.app.latest}` : 'Conn';
    toast(`${name} is downloaded`, 'Ready to install.', [
      {
        label: 'Install',
        primary: true,
        run: async () => {
          const res = await updates.install();
          if (res?.error) toast('Could not install Conn', res.error, [{ label: 'OK', primary: true }]);
        },
      },
    ], { id: `install-app-${updates.app.latest || 'conn'}`, duration: Infinity });
  }, [updates.file, updates.installing, updates.installed, updates.app.latest, updates.install]);

  useEffect(() => {
    if (!updates.restart?.ready) return;
    toast(`Conn ${updates.restart.installed} is installed`, 'Restart to use it.', [
      { label: 'Restart', primary: true, run: () => updates.relaunch() },
    ], { id: 'restart-conn', duration: Infinity });
  }, [updates.restart?.ready, updates.restart?.installed, updates.relaunch]);

  // Enter while the agent is working parks the message. It goes out on its
  // own after this turn finishes, and the one behind it waits for that
  // follow-up to finish too. Enter on an empty box sends the one at the front
  // now, stopping the turn for it.
  const submit = useCallback((_message, e) => {
    e?.preventDefault?.();
    const body = text.trim();
    // An attachment with nothing typed is still a message: a screenshot and a
    // note say plenty. An empty box with nothing clipped to it is nothing to send.
    if (!body && !attachments.length) {
      agent.sendNow();
      return;
    }
    const names = mentionNames(attachments, body);
    const full = attachmentText(attachments, body, names, agent) + body;
    const images = attachments.filter((a) => a.kind === 'image');
    if (agent.busy) agent.enqueue(full, images);
    else agent.send(full, images);
    tourSignal('sent');
    // The part the message is about goes on screen, so the person watches the work land.
    for (const name of names) runCommand(MENTIONS[name].pane, true);
    setText('');
    // The frames stay selected on the board, so the next message is about them too.
    setAttachments((a) => a.filter((x) => x.kind === 'frames'));
  }, [text, attachments, agent, setAttachments]);

  const empty = agent.items.length === 0;
  useDropToBottom(empty, agent.activeKey, !!float);
  // Offered once the turn has ended and the box is empty: typing anything means
  // the person already knows what comes next.
  const steps = useMemo(
    () => (empty || agent.busy || agent.queued.length ? [] : nextSteps(agent.items, { mode: agent.mode })),
    [empty, agent.busy, agent.queued.length, agent.items, agent.mode],
  );
  const shownSteps = text.trim() ? [] : steps;
  const takeStep = (step) => {
    if (!step) return false;
    if (step.mode && step.mode !== agent.mode) agent.changeMode(step.mode);
    input.current?.insertText(step.text);
    input.current?.focus();
    return true;
  };
  // A gap the transcript is not already explaining, once it has lasted long
  // enough to be a gap rather than the wire.
  const thinkingSince = useSettled(agent.busy && stalled(agent.items), 400);
  // Any chat, not just the one on screen: a turn running in a background chat
  // is just as real a reason to think before restarting.
  const anyTurnRunning = agent.chats.some((c) => c.busy);

  // One composer either way, so a half-typed message, its attachments and the
  // queue are the same whether the chat or the float is showing it.
  const composer = (
    <Composer
      onSuggest={() => takeStep(shownSteps[0])}
      agent={agent}
      settings={settings}
      catalog={catalog}
      text={text}
      setText={setText}
      attachments={attachments}
      setAttachments={setAttachments}
      onNote={setNote}
      onMarks={setMarks}
      onSubmit={submit}
      inputRef={input}
      dictation={dictation}
      float={!!float}
      peek={peeking}
      peekLive={agent.busy || working.length > 0}
      onPeek={() => { setPeekOpen((v) => !v); input.current?.focus(); }}
      messenger={messenger} />
  );

  // One transcript either way too, drawn in the chat or in the peek.
  const transcript = (
    <Conversation className={!empty ? 'min-h-0 flex-1' : peeking ? 'my-auto min-h-0 flex-initial' : 'mt-auto flex-none'}>
      <ConversationContent data-chat-column className="conn-seat mx-auto w-full max-w-[792px] gap-3 pt-5 pb-6">
        {empty && teammate ? (
          <TeammateWelcome mate={teammate} onPick={(t) => { input.current?.insertText(t); input.current?.focus(); }} />
        ) : empty ? (
          // One line over the box; the starters sit under it.
          <h1 className="truncate pt-6 pb-1 text-center font-[450] text-[28px] tracking-tight">
            {agent.folderless ? 'What is on your mind?' : 'What should change?'}
          </h1>
        ) : (
          <Transcript key={agent.activeKey} items={agent.items} agent={agent} who={speaker(teammate, agent.provider)} view={view} />
        )}
        {messenger && !empty && <WorkAskCards agent={agent} who={speaker(teammate, agent.provider)} />}
        {messenger
          ? agent.busy && <TypingBubble avatar={<TeammateAvatar teammate={teammate} size={40} state="working" />} word={agent.busy ? activityOf(agent.items) : PRESENCE_WORD[presence] || 'working…'} since={agent.busy ? agent.startedAt : 0} />
          : thinkingSince > 0 && <ThinkingLine since={thinkingSince} />}
      </ConversationContent>
      {!empty && <ChatOutline items={agent.items} />}
      {!empty && (
        <ChatFloor
          agents={working}
          streaming={agent.busy}
          onOpen={(a) => openSheet(a.id)}
          onStopAll={() => working.filter((a) => a.taskId).forEach(agent.stopAgent)} />
      )}
      {stepsOf && <StepsSheet title={stepsOf.title} items={stepsOf.items} agent={agent} Items={Items} onClose={() => setStepsOf(null)} />}
      {sheetItem && (
        <SubagentSheet
          key={sheetItem.id}
          item={sheetItem}
          agent={agent}
          Items={Items}
          full={sheet.full}
          onToggleFull={toggleSheetFull}
          onClose={closeSheet} />
      )}
    </Conversation>
  );
  const fleet = (
    <FleetStrip
      shells={agent.running.filter((a) => a.kind !== 'agent')}
      onShow={(a) => chatDoc.getElementById(`row-${a.id}`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })} />
  );

  const dialogs = (
    <>
      <RestartDialog updates={updates} busy={anyTurnRunning} open={restartOpen} onDismiss={dismissRestart} />
      <WhatsNewDialog release={whatsNew} onDismiss={dismissWhatsNew} />
      <PipelineDialog />
      <RoutineDialog />
      <KeptChat />
      <UsageDialog providers={agent.providers} />
      <MarketplaceDialog catalog={catalog} provider={agent.provider} />
      <SettingsDialog settings={settings} set={set} reset={reset} agent={agent} updates={updates} />
      <PipelinesDialog />
      <ScheduleDialog />
    </>
  );

  // The chat under its header. It is drawn as the main view or in the Board's
  // sheet, never both, so the transcript, the composer, its draft and the turn
  // are the chat's own wherever it is.
  const chat = (
    <>
      {!peeking && transcript}

      {!empty && <ChatOverview agent={agent} />}

      {!peeking && fleet}

      <HandBackStrip
        items={agent.chats.find((c) => c.key === agent.activeKey)?.items}
        busy={agent.busy}
        onContinue={() => agent.send(CARRY_ON)} />

      {!messenger && <NextSteps steps={shownSteps} onPick={takeStep} />}

      {float ? createPortal(
        <PortalHost.Provider value={float.ownerDocument.body}>
          {peeking && <AgentPeek>{transcript}{fleet}</AgentPeek>}
          {composer}
        </PortalHost.Provider>,
        float,
      ) : composer}

      {empty && !teammate && !float && (
        <div className="conn-seat mx-auto w-full max-w-[792px] flex-none px-4">
          <StarterPrompts
            folder={agent.folderless ? null : agent.project}
            onPick={(t) => { input.current?.insertText(t); input.current?.focus(); }} />
        </div>
      )}

      {/* Balances the conversation's mt-auto so an empty chat sits centred. */}
      {empty && <div className="mb-auto flex-none" />}

      <div className="sr-only" aria-live="assertive" aria-atomic="true" data-perm-announcer>{announcement}</div>
    </>
  );

  if (page === 'home') return <>{dialogs}<HomePage /></>;

  if (page === 'board') {
    const sheet = boardState().selected?.where === 'here' && (
      <>
        <ChatSheetHead title={agent.title} project={agent.project}>
          {agent.busy && <TurnClock since={agent.startedAt} />}
          <span data-overview-slot className="flex items-center empty:hidden" />
        </ChatSheetHead>
        {chat}
      </>
    );
    return <>{dialogs}<BoardPage chat={sheet || null} /></>;
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background text-foreground">
      {dialogs}
      <div data-drag data-head-right className="relative flex h-[38px] flex-none items-center gap-1 pr-2 pl-2 text-sm text-foreground/90">
        {/* Two equal sides with the pill between them: centred while there is
            room, and in a narrow pane the pill gives way (its name truncates)
            rather than sliding under the buttons. */}
        <div className="flex min-w-fit flex-1 basis-0 items-center gap-1">
          {/* The list's toggle; resting on it with the list put away peeks it. */}
          <SidebarButton />
          {teammate && <Conversations teammate={teammate} agent={agent} />}
          {delegator && (
            <Button
              variant="ghost"
              size="xs"
              data-back-to={delegator.id}
              title={`Open ${delegator.name}'s chat at this work`}
              className="text-fg-2"
              onClick={() => {
                const e = workEntry(delegated.work);
                if (e) openWorkLine(e);
                else window.connChat?.open?.(teammateChats(delegator.id)[0] || { teammate: delegator.id });
              }}>
              <ArrowLeftIcon />Back to {delegator.name}
            </Button>
          )}
        </div>
        <ChatPill teammate={teammate} agent={agent} where={agent.folderless ? null : folderName(project, agent.project)} presence={messenger ? presence : null} />
        <div className="flex min-w-fit flex-1 basis-0 shrink-0 items-center justify-end gap-1">
          {/* Where the chat overview's button goes while it is folded
              (ChatOverview portals into it), up here rather than over the
              transcript's first bubble. */}
          <span data-overview-slot className="flex items-center empty:hidden" />
          <Activity />
          {!empty && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Export chat"
              title="Export this chat as Markdown"
              disabled={agent.busy || exportBusy}
              className="text-muted-foreground"
              onClick={exportChat}>
              <FileDownIcon />
            </Button>
          )}
          {/* Stays for as long as there is a newer Conn, so a toast waved away
              or never seen is not the only place the news was. */}
          {updates.app.behind && (
            <Button
              size="xs"
              className="rounded-full"
              title={`You are on ${updates.app.current}`}
              onClick={() => settingsModal.open('updates')}>
              <ArrowUpCircleIcon />
              Update to {updates.app.latest}
            </Button>
          )}
          <OpenIn />
          <SessionToggle />
          <PanelToggle />
        </div>
      </div>

      {chat}
    </div>
  );
}

// A row landing, seen landing. Without this the transcript grows by jumping,
// and a jump is what the window does when it redraws, not what an agent does
// when it finishes a thought. The wrapper is keyed on the item, so a row that
// merely changes underneath it — a tool filling in its output, a diff arriving
// a beat after its row — sits still instead of replaying.
const Row = ({ children, ...props }) => <div className="conn-in" {...props}>{children}</div>;

const TAIL = 30;

/* The rows Transcript windows over: the developer view's runs, or the
   messenger's rows (phase 6c). Each has the id a jump looks for. */
function windowRows(items, view, busy) {
  if (view === 'messenger') {
    const plan = messengerRows(drawnRows(items), { busy });
    return { list: plan.rows.map((r) => ({ id: r.id, ids: [r.id] })), plan };
  }
  return { list: runs(drawnRows(items)).map((g) => ({ id: g.item?.id, ids: (g.run || [g.item]).map((it) => it?.id) })), plan: null };
}

function Transcript({ items, agent, who, view = 'developer' }) {
  const total = windowRows(items, view, agent.busy).list.length;
  const [pinnedStart, setPinnedStart] = useState(null);
  const start = pinnedStart ?? Math.max(0, total - TAIL);
  useEffect(() => { if (pinnedStart === null && total) setPinnedStart(start); }, [pinnedStart, total, start]);

  const { scrollRef, stopScroll } = useStickToBottomContext();
  useTurnPin(items.findLast((it) => it.kind === 'user' && !it.parent)?.id);

  // The outline asks for a turn above the drawn rows; draw back to it. Its
  // run index is where the transcript has to start for the row to exist.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const viewRef = useRef(view);
  viewRef.current = view;
  const busyRef = useRef(agent.busy);
  busyRef.current = agent.busy;
  useEffect(() => {
    const show = (e) => {
      const { list: all, plan } = windowRows(itemsRef.current, viewRef.current, busyRef.current);
      const want = hiddenTarget(plan, e.detail?.id);
      const at = all.findIndex((g) => g.id === want);
      // Only ever earlier: rows already drawn stay drawn.
      if (at >= 0) setPinnedStart((s) => Math.min(s ?? Math.max(0, all.length - TAIL), at));
    };
    window.addEventListener(SHOW_TURN, show);
    return () => window.removeEventListener(SHOW_TURN, show);
  }, []);

  /* A teammate's line jumped here: draw back to the row if it is above the
     rows drawn, then bring it into view off the bottom lock and pick it out
     for a moment. `done` says whether it was found. */
  useEffect(() => {
    const show = (e) => {
      const { id: asked, selector: wanted, done } = e.detail || {};
      const { list: all, plan } = windowRows(itemsRef.current, viewRef.current, busyRef.current);
      // In the messenger a hidden row is found by the row that stands for it.
      const id = hiddenTarget(plan, asked);
      const selector = id !== asked ? `[data-row-id="${CSS.escape(id)}"]` : wanted;
      const at = all.findIndex((g) => g.ids.includes(id));
      if (at >= 0) setPinnedStart((s) => Math.min(s ?? Math.max(0, all.length - TAIL), at));
      let tries = 0;
      const look = () => {
        const el = selector ? scrollRef.current?.querySelector(selector) : null;
        if (!el) {
          if (tries++ < 30) requestAnimationFrame(look);
          else done?.(false);
          return;
        }
        stopScroll?.();
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
        el.setAttribute('data-flash', '');
        setTimeout(() => el.removeAttribute('data-flash'), 1600);
        done?.(true);
      };
      look();
    };
    window.addEventListener(SHOW_ROW, show);
    return () => window.removeEventListener(SHOW_ROW, show);
  }, [scrollRef, stopScroll]);

  // Rows drawn above keep the reader's place: the first message not yet
  // scrolled past stays where it is in the view. A replayed row is keyed by the
  // stored message it came from, so a wider read off disk keeps the same
  // element. The hold lasts until that read lands, and a live turn may have
  // grown the bottom by then, so the distance from the bottom is only the
  // fallback for a view with no message in it.
  const held = useRef(null);
  const hold = () => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const row = [...el.querySelectorAll('[data-turn]')].find((r) => r.getBoundingClientRect().bottom > top);
    held.current = { row, at: row?.getBoundingClientRect().top, fromBottom: el.scrollHeight - el.scrollTop };
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const h = held.current;
    if (!el || !h) return;
    if (h.row?.isConnected) el.scrollTop += h.row.getBoundingClientRect().top - h.at;
    else el.scrollTop = el.scrollHeight - h.fromBottom;
    if (!agent.loadingEarlier) held.current = null;
  }, [start, agent.earlier, agent.loadingEarlier, scrollRef]);

  // In memory first, then off disk. Load earlier is offered only once every
  // row in memory is drawn, so what it reads shows straight away rather than
  // behind another Show earlier.
  return (
    <>
      {start > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-center text-muted-foreground"
          onClick={() => { hold(); setPinnedStart(Math.max(0, start - TAIL)); }}>
          Show {Math.min(start, TAIL)} earlier
        </Button>
      ) : agent.earlier > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="self-center text-muted-foreground"
          disabled={agent.loadingEarlier}
          onClick={() => { hold(); agent.loadEarlier(); }}>
          {agent.loadingEarlier ? <Spinner className="motion-reduce:animate-none" /> : <HistoryIcon />}
          Load earlier messages
          <span className="text-muted-foreground/70">{agent.earlier.toLocaleString('en-US')} earlier</span>
        </Button>
      )}
      <Items items={items} agent={agent} from={start} fold who={who} view={view} />
    </>
  );
}

/* The rows of a transcript. `fold` is the chat's own transcript, drawn as a
   conversation: each turn's working folds into one line under the agent's
   name and face, and a line with the day and time sits between turns that are
   far apart. A subagent's sheet draws its rows without either: it is one
   agent's log, read because you asked to see the working. See lib/turn-fold. */
export function Items({ items, agent, from = 0, fold = false, who = null, view = 'developer' }) {
  if (view === 'messenger') return <MessengerItems items={items} agent={agent} from={from} who={who} />;
  return <DeveloperItems items={items} agent={agent} from={from} fold={fold} who={who} />;
}

/* A call you denied never ran, so its row would only say "denied" inside a
   folded group. It draws as the denied card instead, in the row's place and
   outside any run (a perm item never folds). A batch keeps its row: its other
   steps did run. */
function deniedAsCards({ marks, rest }) {
  const swap = new Map([...marks].filter(([, p]) => p.decided === 'deny' && !p.batch));
  if (!swap.size) return { marks, rest };
  return {
    marks: new Map([...marks].filter(([id]) => !swap.has(id))),
    rest: rest.map((it) => swap.get(it.id) || it),
  };
}

function DeveloperItems({ items, agent, from = 0, fold = false, who = null }) {
  const { marks, rest: drawn } = useMemo(() => deniedAsCards(attachPerms(items)), [items]);
  // remember and update_memory draw no rows: the Memory line after the turn
  // stands for them (see memoryTurns).
  const { rest, memTurns, ids: allIds } = useMemo(() => memoryTurns(drawn), [drawn]);
  const groups = useMemo(() => runs(rest), [rest]);
  const turns = useMemo(() => turnEdits(rest), [rest]);
  const finished = (i) => i < turns.length - 1 || !agent.busy;
  const sources = useMemo(() => turnSources(rest), [rest]);
  const footers = new Map(turns.flatMap((t, i) => (t.files.length && finished(i) ? [[t.end, t]] : [])));
  const plan = useMemo(() => (fold ? turnFolds(rest, { busy: agent.busy }) : null), [fold, rest, agent.busy]);
  const days = useMemo(() => (fold ? daySeparators(rest) : null), [fold, rest]);
  // The turns a card is still waiting in: their line says "Blocked".
  const blocked = useMemo(() => new Set(plan ? rest.filter((it) => blockedIn([it])).map((it) => plan.byItem.get(it.id)) : []), [plan, rest]);
  // When each turn was asked, for the time beside the agent's name.
  const sentAt = useMemo(() => new Map(rest.filter((it) => it.kind === 'user' && it.sentAt).map((it) => [it.id, it.sentAt])), [rest]);
  // Which turns the reader has opened. Shut is the default, and the set lives
  // as long as the transcript does, which is keyed on the chat.
  const [opened, setOpened] = useState(() => new Set());
  const toggle = useCallback((id) => setOpened((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }), []);
  /* The calls whose rows are drawn: in a group at or after `from`, and not in
     a turn that is folded shut. A permission card for one of these leaves the
     detail to the row; for any other it shows it itself. */
  const calls = useMemo(() => {
    const out = new Set();
    for (const g of groups.slice(from)) {
      for (const it of g.run || [g.item]) {
        if (it.kind !== 'tool') continue;
        const t = plan?.turns.get(plan.byItem.get(it.id));
        if (t?.ids.has(it.id) && !opened.has(t.id)) continue;
        out.add(it.id);
      }
    }
    return out;
  }, [groups, from, plan, opened]);
  const row = (it) => (
    <Row data-turn={it.kind === 'user' ? it.id : undefined}><Item item={it} agent={agent} mark={marks.get(it.id)} calls={calls} who={who} /></Row>
  );

  // The Memory lines after the turn whose last row is in this group.
  const memoryAfter = (members) => {
    const t = fold && who?.teammate ? members.map((m) => memTurns.get(m.id)).find(Boolean) : null;
    // A review whose last item this window cannot find (a live chat whose rows
    // carry other ids than the transcript on disk) is said after the last turn
    // of the chat it read.
    const orphans = t?.final ? { session: agent.session, key: agent.activeKey, ids: allIds } : null;
    const chat = { session: agent.session, key: agent.activeKey };
    return t ? [<TurnMemory key={`${t.id}:memory`} turn={t} teammate={who.teammate} chat={chat} orphans={orphans} />] : [];
  };

  return groups.slice(from).flatMap((g) => [...drawGroup(g), ...memoryAfter(g.run || [g.item])]);

  function drawGroup(g) {
    const members = g.run || [g.item];
    const last = members[members.length - 1];
    const turn = footers.get(last.id);
    const used = sources.get(last.id);
    const footer = (turn || used) && (
      <>
        {used && <Sources sources={used} />}
        {turn && <TurnEdits turn={turn} transcript={rest} />}
      </>
    );

    // What stands in front of these rows: the time, the agent's name, the
    // fold's line. A run never spans two turns, since a message ends a run.
    const lead = [];
    let shut = null;
    if (plan) {
      const t = plan.turns.get(plan.byItem.get(members[0].id));
      for (const it of members) {
        const day = days.get(it.id);
        if (day) lead.push(<DayLine key={`${it.id}:day`} label={day} />);
        if (t && it.id === t.head && who) lead.push(<TurnHead key={`${t.id}:head`} who={who} at={it.at || sentAt.get(t.id)} />);
        if (t && it.id === t.first) {
          lead.push(<FoldLine key={`${t.id}:fold`} turn={t} open={opened.has(t.id)} onToggle={() => toggle(t.id)} blocked={blocked.has(t.id)} />);
        }
      }
      if (t?.items.length && !opened.has(t.id)) shut = t;
    }

    if (shut) {
      const shown = members.filter((it) => !shut.ids.has(it.id));
      return [
        ...lead,
        ...shown.map((it) => <Fragment key={it.id}>{row(it)}</Fragment>),
        ...(footer ? [<Fragment key={`${last.id}:foot`}>{footer}</Fragment>] : []),
      ];
    }

    // Browser calls in a row read as one sentence, the live one included:
    // the line itself says what it is doing now.
    if (g.run && g.browser && g.calls >= BROWSER_FOLD_AT_CALLS) {
      return [...lead, (
        <Fragment key={g.id}>
          <BrowserStrip items={g.run}>
            {g.run.map((it) => <Item key={it.id} item={it} agent={agent} mark={marks.get(it.id)} calls={calls} who={who} />)}
          </BrowserStrip>
          {footer}
        </Fragment>
      )];
    }
    if (!g.run || g.calls < FOLD_AT_CALLS) {
      // Every row is a keyed Fragment, footer or not: if a footer arriving
      // changed the element type here, React would remount the row and replay
      // its conn-in animation.
      return [...lead, ...members.map((it) => (
        <Fragment key={it.id}>
          {row(it)}
          {it === last && footer}
        </Fragment>
      ))];
    }
    // The last one is the live one while the turn runs, and the one that just
    // finished once it stops. Either way it is the one worth reading.
    const done = g.run.slice(0, -1);
    const current = g.run[g.run.length - 1];
    return [...lead, (
      <Fragment key={g.id}>
        <div className="flex flex-col gap-px">
          <ToolStrip items={done.filter((it) => it.kind === 'tool')}>
            {done.map((it) => <Item key={it.id} item={it} agent={agent} mark={marks.get(it.id)} calls={calls} who={who} />)}
          </ToolStrip>
          {/* Keyed, so the row the run is currently on is a new element each
              time the run moves on. Without the key React reconciles the next
              tool call into the last one's markup and the reader inherits
              whatever they had opened on the call before. */}
          <Row key={current.id}><Item item={current} agent={agent} mark={marks.get(current.id)} calls={calls} who={who} /></Row>
        </div>
        {footer}
      </Fragment>
    )];
  }
}

// ------------------------------------------------ the messenger (phase 6c)

/* A teammate's own transcript as a messenger (spec section 3): the person's
   messages, the teammate's final message of each turn, quiet lines, cards and
   failures. Everything else stays in the transcript, the mirror and the
   Steps sheet of the message it led to. */
function MessengerItems({ items, agent, from = 0, who }) {
  const { rest: drawn } = useMemo(() => attachPerms(items), [items]);
  const { rest, memTurns: byLast, ids: allIds } = useMemo(() => memoryTurns(drawn), [drawn]);
  const days = useMemo(() => daySeparators(rest), [rest]);
  const plan = useMemo(() => messengerRows(rest, { busy: agent.busy, memTurns: byLast, days }), [rest, agent.busy, byLast, days]);
  const chat = { session: agent.session, key: agent.activeKey };
  return plan.rows.slice(from).map((r) => {
    const body = (() => {
      switch (r.kind) {
        case 'day': return <DayLine label={r.label} />;
        case 'person': return <UserRow item={r.item} agent={agent} />;
        case 'bot': return <BotMessage item={r.item} steps={r.steps} who={who} agent={agent} />;
        case 'memory': {
          const orphans = r.turn.final ? { session: agent.session, key: agent.activeKey, ids: allIds } : null;
          return <TurnMemory turn={r.turn} teammate={who?.teammate} chat={chat} orphans={orphans} />;
        }
        case 'error': return <BotFailedRow item={r.item} agent={agent} who={who} />;
        case 'card': return <MessengerCard item={r.item} agent={agent} who={who} />;
        default: return <MessengerLine item={r.item} agent={agent} who={who} />;
      }
    })();
    return (
      <Row key={r.id} data-row-id={r.id} data-turn={r.kind === 'person' ? r.id : undefined}>{body}</Row>
    );
  });
}

/* A teammate's message: no bubble, the way a project chat's agent speaks
   (plan.md, "the agent: no bubble"). Prose at full measure under its face and
   name, which carry the teammate's colour. Copy and Steps fade in under it on
   hover; Steps opens the turn's working, read-only, in a sheet, and never puts
   rows back into the stream. */
function BotMessage({ item, steps, who, agent }) {
  const [hot, bind] = useMountOnHover();
  if (isInternalAnswerArtifact(item.text)) return null;
  const did = (steps || []).some((it) => it.kind === 'tool' || it.kind === 'agent' || it.kind === 'reasoning' || it.kind === 'perm');
  return (
    <div data-bot-message={item.id} className="relative flex flex-col gap-1" {...bind}>
      {who && <TurnHead who={who} at={item.at} />}
      <Message from="assistant" className="relative w-full max-w-full">
        <MessageContent className="w-full max-w-full text-[15px] leading-[1.6]">
          <MessageResponse>{item.text}</MessageResponse>
        </MessageContent>
      </Message>
      {/* Held open at its height, so the next message never jumps when the
          actions mount. */}
      <div className="-ml-2 flex h-6 items-center gap-0.5">
        {hot && (
          <span className="flex items-center gap-0.5 animate-in fade-in-0 duration-(--dur-fast)">
            <CopyButton text={item.text} label="Copy" />
            {did && (
              <Button
                variant="ghost"
                size="xs"
                data-steps-open={item.id}
                title="Show what this reply did"
                className="h-6 px-2 text-[12px] text-fg-2"
                onClick={() => window.dispatchEvent(new CustomEvent(OPEN_STEPS, { detail: { title: `${who?.name || 'Reply'} · steps`, items: steps } }))}>
                Steps
              </Button>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

const OPEN_STEPS = 'conn:open-steps';

/* A teammate's turn that failed, as one quiet line in the failed tone, with
   Retry for the latest turn and the whole reason on hover. */
function BotFailedRow({ item, agent, who }) {
  const reason = item.turnError?.message || String(item.text || '').replace(/^turn ended:\s*/, '') || 'it broke off';
  const at = agent.items.findIndex((it) => it.id === item.id);
  const asked = (it) => it.kind === 'user';
  const latest = at >= 0 && agent.items.slice(0, at).some(asked) && !agent.items.slice(at + 1).some(asked);
  const short = reason.split(/(?<=\.)\s/)[0].replace(/\.$/, '').slice(0, 80);
  return (
    <MetaLine data-bot-failed role="alert" className="text-failed" title={reason}>
      <span className="truncate">{who?.name || 'The teammate'} could not reply · {short}</span>
      {latest && (
        <button type="button" disabled={agent.busy} className="shrink-0 cursor-pointer text-fg-2 underline-offset-2 hover:underline disabled:opacity-50" onClick={() => agent.retryTurn(item.id)}>Retry</button>
      )}
    </MetaLine>
  );
}

/* The quiet lines a teammate's chat keeps: messages to teammates, routines,
   saved skills, project work, a handoff, and a Deny. */
function MessengerLine({ item, agent, who }) {
  if (item.kind === 'handoff') return <HandoffRow item={item} who={who} />;
  if (item.kind === 'perm') {
    return (
      <MetaLine data-perm-decided={item.decided} className="text-failed/80">
        You said no to {plainAsk(item.tool, item.input)}
      </MetaLine>
    );
  }
  if (item.kind === 'tool' && workTool(item.name)) return <WorkLine item={item} agent={agent} />;
  return <Item item={item} agent={agent} who={who} />;
}

/* The cards: ask_person, the teammate's own permission requests in plain
   words, a plan, a question, a paused team. */
function MessengerCard({ item, agent, who }) {
  if (item.kind === 'teampause') return <TeamPauseCard item={item} agent={agent} />;
  if (item.kind === 'tool' && actionTool(item.name)) return <ActionCardRow item={item} agent={agent} who={who} />;
  if (item.kind === 'perm') return <PermActionCard item={item} agent={agent} who={who} />;
  return <Item item={item} agent={agent} who={who} />;
}

/* ask_person's card. The tool call is the anchor: its input is the card, its
   result carries the id; the store says what state it is in. Without a store
   entry the chat is read for a <conn-answer> with that id. */
function ActionCardRow({ item, agent, who }) {
  useSyncExternalStore(subscribeActions, getActionsVersion, getActionsVersion);
  useEffect(() => { loadActions(); }, []);
  const out = toolText(item.output);
  const id = actionIdOf(out);
  const refused = item.state === 'output-error' || actionRefused(out);
  if (refused) {
    const why = out.replace(/^error:\s*/, '').replace(/^Not shown:\s*/, '');
    return <MetaLine data-action-refused className="text-failed" title={why}>Could not ask you · {why.split(/(?<=\.)\s/)[0]}</MetaLine>;
  }
  if (!id) return null;
  const stored = actionCard(id);
  const { card } = stored ? { card: stored } : actionProblems(item.input || {});
  if (!card) return null;
  let state = stored?.state || 'open';
  let answer = stored?.answer || null;
  if (!stored) {
    const back = agent.items.find((it) => it.kind === 'user' && splitAnswer(splitInstructions(it.text || '').text).answer?.id === id);
    if (back) {
      const body = splitAnswer(splitInstructions(back.text).text).text;
      state = /^Dismissed/.test(body) ? 'dismissed' : 'answered';
      answer = { labels: [body.replace(/^Chose:\s*/, '').split('\n')[0]], other: '' };
    }
  }
  const answer$ = (a) => answerCard(id, a, 'chat');
  return (
    <ActionCard
      id={id}
      heading={`${who?.name || 'Your teammate'} asks`}
      title={card.title}
      text={card.text}
      kind={card.kind}
      options={card.options}
      other={card.other}
      state={state}
      answer={answer}
      onAnswer={answer$}
      onDismiss={() => answer$({ dismissed: true })} />
  );
}

/* The teammate's own request to run something, as a card in plain words:
   "Ada wants to run a command", the detail under Details. A plan is "Ada has
   a plan" with the plan open; a question draws in the same frame. */
function PermActionCard({ item, agent, who }) {
  const name = who?.name || 'Your teammate';
  const decide = (v, input) => agent.decide(item.id, v, input);
  if (item.tool === 'AskUserQuestion') {
    return (
      <div data-perm-card={item.id} role="group" aria-labelledby={permTitleId(item.id)}>
        <QuestionCard
          titleId={permTitleId(item.id)}
          name={name}
          input={item.input}
          onAnswer={(reply) => decide('allow', withAnswers(item.input, reply))}
          onSkip={() => decide('deny')} />
      </div>
    );
  }
  const label = toolLabel(item.tool);
  const plan = label === 'ExitPlanMode';
  const preview = plan ? null : permPreview(label, item.input || {}, { rowShown: false });
  const details = plan
    ? <MessageResponse className="text-[13px]">{String(item.input?.plan || '')}</MessageResponse>
    : preview ? <PermPreview preview={preview} /> : null;
  return (
    <div
      data-perm-card={item.id}
      onKeyDown={(e) => {
        const verdict = PERM_KEYS[e.key.toLowerCase()];
        if (!verdict || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
        if (plan && verdict === 'always') return;
        e.preventDefault();
        decide(verdict);
      }}>
      <ActionCard
        id={item.id}
        heading={`${name} needs you`}
        title={plan ? `${name} has a plan` : `${name} wants to ${plainAsk(item.tool, item.input)}`}
        text={item.reason || ''}
        details={details}
        detailsOpen={plan}
        detailsLabel={plan ? 'The plan' : 'Details'}>
        {plan ? (
          <>
            <Button size="sm" className={actionChip(true)} data-perm-allow={item.id} onClick={() => decide('allow')}>Go ahead<KeyHint>y</KeyHint></Button>
            <Button size="sm" variant="outline" className={actionChip(false)} onClick={() => decide('deny')}>Keep planning<KeyHint>n</KeyHint></Button>
          </>
        ) : (
          <>
            <Button size="sm" className={actionChip(true)} data-perm-allow={item.id} aria-keyshortcuts="y" onClick={() => decide('allow')}>Allow<KeyHint>y</KeyHint></Button>
            <Button size="sm" variant="outline" className={actionChip(false)} aria-keyshortcuts="a" onClick={() => decide('always')}>Always<KeyHint>a</KeyHint></Button>
            <Button size="sm" variant="outline" className={actionChip(false)} aria-keyshortcuts="n" onClick={() => decide('deny')}>Deny<KeyHint>n</KeyHint></Button>
          </>
        )}
      </ActionCard>
    </div>
  );
}

/* A project session a teammate started needs the person (spec section 7.2):
   its card, relayed into the teammate's chat. While the project chat is
   loaded here it is that chat's own card, whole (Always, a question's
   choices, a plan), answered for that chat, so the person never has to go
   there; otherwise Allow and Deny on its one line. */
function WorkAskCards({ agent, who }) {
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  if (!who?.teammate) return null;
  // The window's chats as it publishes them, each with its open asks.
  const asks = liveChats().filter((c) => c.delegatedBy === who.teammate && c.asks?.length)
    .flatMap((c) => c.asks.filter((a) => a.kind === 'permission' || a.kind === 'question').map((a) => ({ ...a, chat: c })));
  if (!asks.length) return null;
  return asks.map((a) => {
    const e = workEntry(a.chat.workId) || null;
    const where = e?.project?.name || folderName({}, a.chat.project) || 'A project';
    const title = e?.title || a.chat.title;
    const perm = (agent.chats || []).find((c) => c.key === a.chat.key)?.items.find((it) => it.id === a.id && it.kind === 'perm') || null;
    if (perm) {
      return (
        <Row key={`${a.chat.key}:${a.id}`}>
          <div data-work-ask={a.id} data-work-ask-of={e?.id || ''} className="flex flex-col gap-1">
            <PermActionCard
              item={perm}
              agent={{ ...agent, decide: (id, v, input) => agent.decide(id, v, input, a.chat.key) }}
              who={{ name: `The ${where} session` }} />
          </div>
        </Row>
      );
    }
    return (
      <Row key={`${a.chat.key}:${a.id}`}>
        <ActionCard
          id={a.id}
          data-work-ask={a.id}
          heading={`${where} needs you · ${title}`}
          title={a.line}>
          <Button size="sm" className={actionChip(true)} onClick={() => agent.decide(a.id, 'allow', undefined, a.chat.key)}>Allow</Button>
          <Button size="sm" variant="outline" className={actionChip(false)} onClick={() => agent.decide(a.id, 'deny', undefined, a.chat.key)}>Deny</Button>
          <Button size="sm" variant="ghost" className="h-8 text-fg-2" onClick={() => (e ? openWork(e) : agent.open({ key: a.chat.key }))}>Open in {where} ›</Button>
        </ActionCard>
      </Row>
    );
  });
}

/* The person's answer to a card, as their own small bubble quoting the card,
   with no Edit or Retry: the card was the place to choose. */
function AnswerRow({ answer, text }) {
  return (
    <div data-answer-row={answer.id} className="mt-2 flex justify-end">
      <div className="max-w-[75%] rounded-[18px] bg-tm px-4 py-2 text-on-tm">
        <div className="truncate text-[12px] opacity-75">↩ {answer.title}</div>
        <div className="whitespace-pre-wrap text-[15px] leading-[1.5]">{text}</div>
      </div>
    </div>
  );
}

/* The task a teammate handed a project chat: not something the person typed,
   so a line with the task folded under it, never a bubble. */
function WorkTaskRow({ task, text }) {
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
  const [open, setOpen] = useState(false);
  const mate = teammateById(workEntry(task.id)?.teammate);
  return (
    <div data-work-task={task.id} className="mt-2 flex flex-col gap-1.5">
      <MetaLine>
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 hover:bg-hover hover:text-fg-2">
          {mate && <TeammateAvatar teammate={mate} size={16} />}
          <span className="truncate">From <span className="font-medium text-fg-2">{task.from}</span> · {task.title}</span>
          <ChevronRightIcon className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')} />
        </button>
      </MetaLine>
      {open && <div className="whitespace-pre-wrap rounded-[14px] border border-line bg-raised px-4 py-2.5 text-[13px] text-fg-2">{text}</div>}
    </div>
  );
}

/* A piece of work came back: a quiet line in the teammate's chat, never a
   bubble. The teammate's own message after it is what the person reads. */
function WorkReportRow({ report }) {
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
  const e = workEntry(report.id);
  return (
    <div data-work-report={report.id} data-work-state={report.state}>
      <MetaLine className={report.state === 'done' ? undefined : 'text-failed/80'}>
        <button type="button" disabled={!e} onClick={() => openWork(e)} className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 hover:bg-hover hover:text-fg-2 disabled:cursor-default">
          <FolderIcon className="size-3.5 shrink-0" />
          <span className="truncate">
            {report.state === 'done' ? 'Work back from ' : report.state === 'stopped' ? 'Work stopped in ' : 'Work failed in '}
            <span className="font-medium text-fg-2">{report.project}</span> · {report.title}
          </span>
          <span aria-hidden="true">›</span>
        </button>
      </MetaLine>
    </div>
  );
}

// Between two turns more than an hour apart: when the next one was said.
function DayLine({ label }) {
  return <MetaLine data-day-line role="separator" aria-label={label} rules className="pt-3 tabular-nums">{label}</MetaLine>;
}

// Who is speaking and when, once at the top of each turn, as a messenger
// heads a run of messages from one person.
function TurnHead({ who, at }) {
  return (
    <div data-turn-head className="mt-3 -mb-0.5 flex items-center gap-2 text-[13px]">
      {who.avatar}
      <span className="font-medium text-fg">{who.name}</span>
      {at > 0 && <span className="text-[12px] text-fg-3 tabular-nums">{clockTime(at)}</span>}
    </div>
  );
}

const clockTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/* A turn's working, as one quiet line at prose size with a trailing `›`, the
   way Claude Desktop says it ("Ran 2 commands ›"). Shut, it says how much of
   what; open, the rows it stands for are drawn under it as they always were,
   and the line stays as the way to shut them. A live turn says what is running
   now, with the spinner inline. Status rides on the line in its own tone, so
   folding never hides it: "Blocked" while a card waits on the person (the card
   itself always shows, under the line), "Denied" for a call they refused, and
   the count of calls that failed. */
function FoldLine({ turn, open, onToggle, blocked = false }) {
  const live = turn.live && turn.items.some((it) => it.kind === 'tool' && (it.state === 'input-streaming' || it.state === 'input-available'));
  // A turn that only used the browser says what it did there, present tense
  // for the step still going, with the pictures it took on the line and the
  // one it ended on drawn under it, since a shut turn hides the rows.
  const tools = turn.items.filter((it) => it.kind === 'tool' || it.kind === 'agent');
  const browsing = tools.length > 0 && tools.every(isBrowser);
  const doing = live && !browsing && !blocked ? doingNow(turn.items) : '';
  const failed = failedIn(turn.items);
  const denied = deniedIn(turn.items);
  // A turn whose only call was refused names that call, since nothing ran.
  const refused = turn.items.find((it) => it.kind === 'perm' && it.decided === 'deny');
  const summary = (browsing ? browserSentence(tools, { running: live }) : activityLine(turn.items))
    || (refused ? toolSummary(toolLabel(refused.tool), refused.input || {}) || toolName(toolLabel(refused.tool)) : '');
  const { thumbs, shown } = browsing ? browserShots(tools) : { thumbs: [], shown: null };
  return (
    <div className="flex flex-col">
      <button
        type="button"
        data-fold-line={turn.id}
        aria-expanded={open}
        title={open ? 'Fold the working back into one line' : 'Show each step'}
        onClick={onToggle}
        className="group/fold flex min-h-7 w-fit max-w-full cursor-pointer items-center gap-2 text-left text-[15px] leading-[1.6] text-fg-2 transition-colors duration-(--dur-fast) hover:text-fg">
        <span className="min-w-0 truncate">{doing || summary}</span>
        {doing && summary && <span className="shrink-0 truncate text-fg-3">{summary}</span>}
        {live && !blocked && <Spinner data-fold-live className="size-3.5 shrink-0 text-fg-3 motion-reduce:animate-none" />}
        {blocked && <span data-fold-status="blocked" className="shrink-0 text-needs">Blocked</span>}
        {denied > 0 && <span data-fold-status="denied" className="shrink-0 text-failed">Denied{denied > 1 ? ` ${denied}` : ''}</span>}
        {failed > 0 && <span data-fold-status="failed" className="shrink-0 text-failed">{failed} failed</span>}
        {!open && thumbs.length > 0 && (
          <span className="flex shrink-0 items-center gap-1">{thumbs.map((b, i) => <Thumb key={i} block={b} />)}</span>
        )}
        <ChevronRightIcon
          aria-hidden="true"
          className={cn('-ml-0.5 size-4 shrink-0 text-fg-3 transition-transform duration-(--dur-fast) group-hover/fold:text-fg-2 motion-reduce:transition-none', open && 'rotate-90')} />
      </button>
      {!open && shown && <ShownShot block={shown} className="ml-0" />}
    </div>
  );
}

// The folder a chat runs in, by the name the window gives it.
function folderName(project, dir) {
  if (!dir) return null;
  return project.projects?.find((p) => p.dir === dir)?.name || dir.split(/[\\/]/).filter(Boolean).pop() || null;
}

/* Who this chat is with and where, centred over the conversation the way a
   messenger heads one. A teammate's pill opens its editor, since that is what
   the name stands for; a project chat's names the chat and the agent it runs
   on. The turn's clock rides inside it while a turn runs. */
function ChatPill({ teammate, agent, where, presence = null }) {
  const body = (
    <>
      {teammate
        ? <TeammateAvatar teammate={teammate} size={20} state={agent.busy ? 'working' : 'idle'} />
        : <ProviderTile provider={agent.provider} />}
      <span title={teammate ? teammate.name : agent.title} className="max-w-[24ch] min-w-0 truncate font-medium">{teammate ? teammate.name : agent.title}</span>
      {where && <span className="shrink-0 text-fg-3">· {where}</span>}
      {/* A teammate in the messenger shows typing… or working…, no clock. */}
      {presence !== null
        ? presence !== 'idle' && (
          <span data-presence={presence} className="flex shrink-0 items-center gap-1 text-fg-3">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-working" />{PRESENCE_WORD[presence]}
          </span>
        )
        : agent.busy && <TurnClock since={agent.startedAt} className="ml-1" />}
      {/* A project chat a teammate's work is running in says for whom. */}
      {agent.busy && agent.workTurn && <span data-slot="work-turn" className="shrink-0 text-fg-3">· for {agent.workTurn.name || 'a teammate'}</span>}
      {/* A turn a teammate's message started says whose it is. */}
      {agent.busy && agent.teamTurn && agent.teamTurn.kind !== 'reply' && agent.teamTurn.kind !== 'work' && (
        <span data-slot="team-turn" className="shrink-0 text-fg-3">· for {agent.teamTurn.terminal ? 'a terminal agent' : agent.teamTurn.from}</span>
      )}
      {/* A routine run says so beside its clock. */}
      {agent.busy && agent.routineRun && !agent.teamTurn && <span data-slot="routine-turn" className="shrink-0 text-fg-3">· routine</span>}
    </>
  );
  const pill = 'mx-2 flex h-7 min-w-0 shrink items-center gap-1.5 rounded-full border border-line py-0.5 pr-3 pl-1 text-[13px]';
  if (!teammate) return <div data-chat-pill data-tour="chat-pill" className={pill}>{body}</div>;
  return (
    <button
      type="button"
      data-chat-pill
      data-tour="chat-pill"
      data-teammate-pill={teammate.id}
      title={`Edit ${teammate.name}`}
      onClick={() => openEditor(teammate)}
      className={cn(pill, 'cursor-pointer transition-colors hover:bg-hover')}>
      {body}
    </button>
  );
}

// A project chat's face: the agent's mark on a neutral tile, the size of a
// teammate's at 20px.
function ProviderTile({ provider }) {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-[30%] border border-line bg-raised">
      <ProviderLogo id={provider} className="size-3" />
    </span>
  );
}

/* Who the replies in a chat come from: the teammate, by name and face, or for
   a plain chat the agent it runs on, by its mark. */
function speaker(teammate, provider) {
  if (teammate) return { name: teammate.name, avatar: <TeammateAvatar teammate={teammate} size={20} />, teammate: teammate.id };
  return { name: providerLabel(provider), avatar: <ProviderTile provider={provider} /> };
}

/* A teammate's instructions as they went ahead of a first message, for an
   agent that had no other way to be told them. They are not something the
   person typed, so they are one quiet line that opens on a click. */
function InstructionsFold({ text }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-instructions className="ml-auto flex max-w-[85%] flex-col items-end gap-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
        <ChevronRightIcon className={cn('size-3 transition-transform', open && 'rotate-90')} />
        Instructions
      </button>
      {open && <div className="whitespace-pre-wrap rounded-xl border border-dashed px-3 py-2 text-[12px] text-muted-foreground">{text}</div>}
    </div>
  );
}

/* A teammate's chats, to move between them and to start another. Read from the
   rail's store, which already merges what is on disk with what is open. */
function Conversations({ teammate, agent }) {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  // Pinned ones first, as in a folder. Completed ones stay listed, marked, so
  // a chat put away is still one click from the teammate's header.
  const chats = teammateChats(teammate.id).sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)));
  // Chats only Conn still has (phase 5b), after the ones a CLI lists.
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useEffect(() => { startRecall(); loadChats(teammate.id); }, [teammate.id]);
  const kept = keptChats(teammate.id, recallChatsOf(teammate.id)?.chats);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" className="-ml-2 gap-1.5 text-muted-foreground" title={`${teammate.name}'s conversations`}>
          <MessagesSquareIcon />
          Conversations
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuItem onSelect={() => window.connChat?.startTeammate(teammate)}>
          <PlusIcon />
          New conversation
        </DropdownMenuItem>
        {chats.length > 0 && <DropdownMenuSeparator />}
        {chats.length > 0 && <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">With {teammate.name}</DropdownMenuLabel>}
        {chats.slice(0, 20).map((c) => {
          const here = c.key ? c.key === agent.activeKey : c.id === agent.head;
          return (
            <DropdownMenuItem key={c.key || c.id} onSelect={() => window.connChat?.open(c)}>
              {here ? <CheckIcon /> : <span className="size-4" />}
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              {isPinned(c) && <PinIcon aria-label="Pinned" className="!size-3 text-muted-foreground" />}
              {isDone(c) && <CircleCheckIcon aria-label="Completed" className="!size-3 text-muted-foreground" />}
              {c.at > 0 && <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{relative(c.at)}</span>}
            </DropdownMenuItem>
          );
        })}
        {kept.slice(0, Math.max(0, 20 - Math.min(20, chats.length))).map((c) => (
          <DropdownMenuItem key={`kept:${c.id}`} data-kept-row={c.id} onSelect={() => openKept(teammate.id, c.id, { title: c.title })}>
            <span className="size-4" />
            <span className="min-w-0 flex-1 truncate">{c.title}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground">Kept by Conn</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


function useMountOnHover() {
  const [hot, setHot] = useState(false);
  return [hot, {
    onPointerEnter: () => setHot(true),
    onPointerLeave: () => setHot(false),
    onFocus: () => setHot(true),
    onBlur: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHot(false); },
  }];
}

const RESENT = { retry: 'Sent again as a new message', edit: 'Edited and sent again as a new message' };

// The actions sit beside the bubble rather than under it, so having them makes
// no row taller.
// The agent a row of this chat was sent to, for a chat that changed agent.
function rowProvider(agent, item) {
  return agent.rowProviders?.get(item.id) || agent.provider;
}

function UserRow({ item, agent }) {
  // A teammate's instructions that rode ahead of this message, as the window
  // sent it or as the transcript stored it. Drawn folded above the bubble;
  // the bubble, an edit and a retry all work on what was typed.
  // Only a row an ACP agent was sent can carry the block: Claude and codex
  // take instructions on the session, so to them a message that looks like
  // one is just what was typed.
  const split = item.instructions ? { instructions: item.instructions, text: item.text }
    : !takesInstructions(rowProvider(agent, item)) ? splitInstructions(item.text)
      : { instructions: '', text: item.text };
  // A teammate's message or reply, drawn as the line and the sender's words
  // rather than as something the person typed.
  const message = splitTeamMessage(split.text);
  if (message.team) return <TeamMessageRow item={item} team={item.team || message.team} text={message.text} instructions={split.instructions} />;
  // A routine run's message: the person did not type it, so no bubble, no
  // Edit and no Retry; the run's line with the prompt folded under it.
  const run = splitRoutine(split.text);
  if (run.routine) return <RoutineRow item={item} run={run.routine} text={run.text} instructions={split.instructions} />;
  // The messenger's blocks (phase 6c): the person's answer to a card, a task
  // a teammate handed this project chat, and work coming back to a teammate.
  const answered = splitAnswer(split.text);
  if (answered.answer) return <AnswerRow answer={answered.answer} text={answered.text} />;
  const task = splitTask(split.text);
  if (task.task) return <WorkTaskRow task={task.task} text={task.text} />;
  const report = splitReport(split.text);
  if (report.report) return <WorkReportRow report={report.report} />;
  return <TypedRow item={item} agent={agent} split={split} />;
}

function TypedRow({ item, agent, split }) {
  const said = split.text;
  const [draft, setDraft] = useState(null);
  const input = useRef(null);
  const editing = draft !== null;
  const images = item.images || [];
  const [shownOffer, setShownOffer] = useState(null);
  const { offer, bind, hot } = useEditsOffer(item, agent, editing || !!shownOffer);

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const resend = () => {
    setDraft(null);
    agent.redo(item.id, 'edit', draft, images);
  };
  const empty = editing && !draft.trim() && !images.length;

  // The dialog sits beside the row, not in it. React bubbles a portal's events
  // up its component tree, and the row would take focus in the dialog as its own.
  return (
    <>
      {split.instructions && <InstructionsFold text={split.instructions} />}
      <Message from="user" className="mt-2 max-w-full flex-row items-end" {...bind}>
        {!editing && (
          <MessageActions className="relative ml-auto shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            {offer && (
              <MessageAction label="Undo edits" title={`Undo edits to ${fileCount(offer.files.length)} from this message on`} size="xs" onClick={() => setShownOffer(offer)}>
                <Undo2Icon className="size-3.5" />{offer.files.length}
              </MessageAction>
            )}
            <MessageAction label="Edit" title="Edit this message" size="icon-xs" disabled={agent.busy} onClick={() => setDraft(said)}>
              <PencilIcon className="size-3.5" />
            </MessageAction>
            <MessageAction
              label="Retry"
              title="Send this message again"
              size="icon-xs"
              disabled={agent.busy}
              onClick={() => agent.redo(item.id, 'retry', said, images)}>
              <RotateCcwIcon className="size-3.5" />
            </MessageAction>
            {hot && said && <CopyButton text={plainText(said)} label="Copy" className="absolute top-1/2 right-full -translate-y-1/2" />}
          </MessageActions>
        )}
        {/* A messenger's bubble, in the teammate's colour in a teammate's chat
            and a raised neutral in a project's. Editing drops the colour, so
            the box being typed into reads as a box. */}
        <MessageContent
          className={cn(
            'group-[.is-user]:rounded-[18px] group-[.is-user]:px-4 group-[.is-user]:py-2.5 text-[15px] leading-[1.6]',
            agent.teammate && !editing ? 'group-[.is-user]:bg-tm group-[.is-user]:text-on-tm' : 'group-[.is-user]:bg-raised',
            editing ? 'w-full' : 'whitespace-pre-wrap group-[.is-user]:ml-0 group-[.is-user]:max-w-[75%]',
          )}>
          {images.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {images.map((img, i) => (
                <img
                  key={i}
                  alt={img.name || 'attachment'}
                  title={img.name}
                  className="max-h-40 rounded-[10px] border border-black/10"
                  src={`data:${img.media};base64,${img.data}`} />
              ))}
            </div>
          )}
          {editing ? (
            <>
              <TokenInput
                ref={input}
                value={draft}
                onChange={setDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { e.preventDefault(); setDraft(null); }
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!empty && !agent.busy) resend(); }
                }}
                placeholder="Edit this message"
                className="min-h-8 px-0 py-0.5 text-sm" />
              <div className="flex justify-end gap-1">
                <Button type="button" variant="ghost" size="xs" onClick={() => setDraft(null)}>Cancel</Button>
                <Button type="button" size="xs" disabled={empty || agent.busy} onClick={resend}>Send</Button>
              </div>
            </>
          ) : <TokenText text={said} />}
          {item.resent && <span className="text-xs opacity-70">{RESENT[item.resent]}</span>}
          {item.undone && <span className="text-xs opacity-70">{undoneCaption(item.undone)}</span>}
        </MessageContent>
      </Message>
      {shownOffer && <UndoEditsDialog offer={shownOffer} undo={() => agent.undoEdits(item.id)} onClose={() => setShownOffer(null)} />}
    </>
  );
}

// ------------------------------------------------ memory

/* The transcript without its remember and update_memory rows, and each
   turn's Memory facts by the id of the turn's last drawn row: the calls it
   made (`tools`) and every item id in it (`ids`), which a review's notes name
   as the place they were read up to. */
// The rows a transcript draws, in the order Items groups them: what
// attachPerms leaves, less the calls a Memory line stands for.
const drawnRows = (items) => memoryTurns(attachPerms(items).rest).rest;

function memoryTurns(items) {
  const rest = [];
  const memTurns = new Map();
  let cur = null;
  const close = () => {
    if (cur?.last) memTurns.set(cur.last, cur);
  };
  for (const it of items) {
    if (it.kind === 'user' && !it.parent) {
      close();
      cur = { id: it.id, tools: [], ids: new Set([it.id]), last: it.id };
      rest.push(it);
      continue;
    }
    if (!cur) cur = { id: 'start', tools: [], ids: new Set(), last: null };
    if (!it.parent) cur.ids.add(it.id);
    // An open-work item added counts in the Memory line too ("1 open item"),
    // and its row still draws as an ordinary step.
    if (it.kind === 'tool' && !it.parent && (MEMORY_LINE_TOOLS.has(memoryTool(it.name)) || recallTool(it.name) === 'work')) {
      cur.tools.push(it);
      continue;
    }
    rest.push(it);
    if (!it.parent) cur.last = it.id;
  }
  if (cur) cur.final = true;
  close();
  return { rest, memTurns, ids: new Set(items.map((it) => it.id)) };
}

// A note's state as a line row: still as the call left it, undone since, or
// edited by the person since (no Undo then).
function rowState(m, action) {
  if (!m) return action === 'forgotten' ? 'final' : 'undone';
  if (action === 'forgotten') return m.deleted ? (m.was?.text ? 'done' : 'final') : 'undone';
  if (m.deleted) return 'undone';
  if (action === 'updated') {
    if (!m.prev || !m.changedBy) return 'undone';
    return m.personAt > (m.changedBy.at || 0) ? 'changed' : 'done';
  }
  return m.personAt > (m.createdAt || 0) ? 'changed' : 'done';
}

const quoted = (text) => /"(.+)"/.exec(String(text || ''))?.[1] || '';

/* A turn's Memory lines: what its own calls saved, then what a review that
   read up to it saved. Drawn from the memory store, not the items, so a
   chat reopened from disk or after a restart reads the same. */
function TurnMemory({ turn, teammate, chat = null, orphans = null }) {
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  const entries = entriesOf(teammate);
  useEffect(() => {
    startMemory();
    if (!entries) loadMemory(teammate);
  }, [teammate, entries]);
  const all = entries || [];
  const byId = new Map(all.map((m) => [m.id, m]));

  const rows = [];
  let failed = '';
  for (const it of turn.tools) {
    if (it.output === undefined || it.state === 'input-streaming' || it.state === 'input-available') continue;
    const out = toolText(it.output);
    if (it.state === 'output-error' || memoryRefused(out)) {
      failed = out.replace(/^error:\s*/, '').replace(/^Not saved:\s*/, '');
      continue;
    }
    if (recallTool(it.name) === 'work') {
      const added = /^Added (wrk_[0-9a-f]{6}) "(.*)" \(\d+ open\)$/.exec(out.trim());
      if (added) rows.push({ id: added[1], action: 'work', state: 'final', text: added[2] });
      continue;
    }
    const which = memoryTool(it.name);
    const action = which === 'update_memory' ? (it.input?.delete ? 'forgotten' : 'updated') : 'added';
    for (const id of memoryIdsOf(out)) {
      const m = byId.get(id);
      rows.push({ id, action, state: rowState(m, action), text: m?.text || m?.was?.text || quoted(out) });
    }
  }

  // Items read back from disk are numbered per session (h3.0 is the third
  // entry of whichever chat), so a review's item only means this turn when
  // the review read this chat.
  const ours = (src) => !chat || !(src.session || src.chat)
    || (src.session && src.session === chat.session) || (src.chat && src.chat === chat.key);
  const review = [];
  for (const m of all) {
    const src = m.deleted ? m.was?.source : m.source;
    const stray = orphans && src?.kind === 'review' && (!src.item || !orphans.ids.has(src.item))
      && ((src.session && src.session === orphans.session) || (src.chat && src.chat === orphans.key));
    if (src?.kind === 'review' && ((src.item && turn.ids.has(src.item) && ours(src)) || stray)) {
      review.push({ id: m.id, action: 'added', state: rowState(m, 'added'), text: m.text || m.was?.text || '' });
    } else if (!m.deleted && m.changedBy?.kind === 'review' && m.changedBy.item && turn.ids.has(m.changedBy.item) && ours(m.changedBy)) {
      review.push({ id: m.id, action: 'updated', state: rowState(m, 'updated'), text: m.text });
    }
  }

  const undo = (list) => undoMemory(list.map((r) => ({ id: r.id, action: r.action })), teammate);
  if (!rows.length && !failed && !review.length) return null;
  return (
    <>
      {(rows.length > 0 || failed) && <MemoryLine kind="turn" rows={rows} failed={rows.length ? '' : failed} onUndo={undo} />}
      {review.length > 0 && <MemoryLine kind="review" rows={review} onUndo={undo} />}
    </>
  );
}

// ------------------------------------------------ routines

// "Mon 9:00" off the block's due time as the block wrote it, in the
// routine's own zone, so a chat reopened anywhere reads the same.
function blockTime(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(iso || '');
  if (!m) return '';
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wd]} ${shortTime(m[4])}`;
}

function RoutineRow({ item, run, text, instructions }) {
  const when = run.manual ? `Run now · ${blockTime(run.at)}` : blockTime(run.due);
  return (
    <div data-routine-run={run.id} className="mt-2 flex flex-col gap-1.5">
      {instructions && <InstructionsFold text={instructions} />}
      <RoutineLine name={run.name} when={when} prompt={text} />
    </div>
  );
}

/* create_routine and update_routine draw as a centred line, not a tool row:
   "Routine created · Morning report · Weekdays at 9:00", with Edit and Turn
   off in it. A refusal is the same line in the failed tone. */
function RoutineToolRow({ item }) {
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  const out = toolText(item.output);
  const which = routineTool(item.name);
  const id = routineIdOf(out) || (which === UPDATE_ROUTINE ? item.input?.id : null);
  const r = id ? routineById(id) : null;
  useEffect(() => { if (id && !r) loadRoutines(); }, [id, r]);
  const sending = item.state === 'input-streaming' || item.state === 'input-available';
  const refused = item.state === 'output-error' || routineRefused(out);
  // A deleted routine is gone from the store; the result still names it.
  const name = r?.name || item.input?.name || /"([^"]+)"/.exec(out)?.[1] || 'a routine';
  const lead = which === CREATE_ROUTINE ? 'Routine created' : item.input?.delete ? 'Routine deleted' : 'Routine changed';
  if (refused) {
    const why = out.replace(/^error:\s*/, '').replace(/^Not saved:\s*/, '');
    return (
      <div id={`row-${item.id}`} data-routine-tool={which} data-state="failed">
        <MetaLine className="text-failed" title={why}>
          <span className="truncate">{which === CREATE_ROUTINE ? 'Could not create ' : 'Could not change '}<span className="font-medium">{name}</span>{why && <> · {why}</>}</span>
        </MetaLine>
      </div>
    );
  }
  return (
    <div id={`row-${item.id}`} data-routine-tool={which} data-state={sending ? 'sending' : 'done'}>
      <MetaLine>
        <RepeatIcon className="size-3.5 shrink-0" />
        <span className="truncate">
          {sending ? (which === CREATE_ROUTINE ? 'Creating a routine' : 'Changing a routine') : lead}
          {' · '}<span className="font-medium text-fg-2">{name}</span>
          {r?.sentence && <> · {r.sentence}</>}
        </span>
        {r && !sending && (
          <>
            <button type="button" className="shrink-0 cursor-pointer text-fg-2 underline-offset-2 hover:underline" onClick={() => {
              if (r.teammate === teammatesState().active && !boardState().page) {
                runCommand('teammate', true);
                editRoutine(r.id, 'profile');
              } else {
                scheduleModal.open();
                editRoutine(r.id, 'schedule');
              }
            }}>Edit</button>
            <button type="button" className="shrink-0 cursor-pointer text-fg-2 underline-offset-2 hover:underline" onClick={() => setRoutineOn(r.id, !r.on)}>{r.on ? 'Turn off' : 'Turn on'}</button>
          </>
        )}
      </MetaLine>
    </div>
  );
}

// ------------------------------------------------ skills

/* A teammate's save_skill (phase 6) draws as a line or a card, never a tool
   row. A save of its own skill: "Skill saved: Weekly report · v4 · Undo".
   A change to a skill it does not own went to the person as a suggestion:
   the decision card while it is open, then the line saying what became of
   it. A refusal is the same line in the failed tone. Read from the library,
   not the item, so a chat reopened from disk reads as it is now. */
function SkillToolRow({ item }) {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  const out = toolText(item.output);
  const sending = item.state === 'input-streaming' || item.state === 'input-available';
  const name = item.input?.name || '';
  if (sending) {
    return (
      <div id={`row-${item.id}`} data-skill-tool="save" data-state="sending">
        <MetaLine><span className="truncate">Saving a skill · <span className="font-medium text-fg-2">{skillTitleOf(name) || 'a skill'}</span></span></MetaLine>
      </div>
    );
  }
  if (item.state === 'output-error' || skillRefused(out)) {
    return (
      <div id={`row-${item.id}`} data-skill-tool="save" data-state="failed">
        <SkillLine name={name} failed={out.replace(/^error:\s*/, '') || 'It was not saved.'} />
      </div>
    );
  }
  const saved = skillSavedOf(out);
  if (saved) {
    const undone = skillUndone(saved.name, saved.version);
    return (
      <div id={`row-${item.id}`} data-skill-tool="save" data-state={undone ? 'undone' : 'saved'}>
        <SkillLine
          name={saved.name}
          title={skillTitleOf(saved.name)}
          version={saved.version}
          state={undone ? 'undone' : 'saved'}
          onOpen={() => openSkills({ skill: saved.name })}
          onUndo={() => undoSkillSave(saved.name, saved.version)} />
      </div>
    );
  }
  const id = skillProposalOf(out);
  const p = id ? proposalById(id) : null;
  if (p?.state === 'open') {
    return <div id={`row-${item.id}`} data-skill-tool="save" data-state="proposed" className="mt-2"><SkillProposalCard proposal={p} /></div>;
  }
  const pname = p?.name || name;
  return (
    <div id={`row-${item.id}`} data-skill-tool="save" data-state={p?.state || 'proposed'}>
      <SkillLine
        name={pname}
        title={skillTitleOf(pname)}
        version={p?.state === 'saved' ? p.version || 0 : 0}
        state={p?.state === 'saved' ? 'approved' : p?.state === 'discarded' ? 'discarded' : 'proposed'}
        by={p?.teammateName || ''}
        onOpen={pname ? () => openSkills({ skill: pname }) : undefined} />
    </div>
  );
}

// ------------------------------------------------ teammates' messages

// The ledger's word for a sent message, as its line says it.
const SENT_STATE = { queued: 'queued', working: 'working', answered: 'answered', removed: 'removed' };

// A teammate by the name or id a call named, as the team is now.
const mateNamed = (to) => {
  const want = String(to || '').trim().toLowerCase();
  return want ? teammatesState().list.find((t) => t.id === to || t.name.trim().toLowerCase() === want) || null : null;
};
const firstChars = (text, n = 60) => {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1).trimEnd()}…` : flat;
};

/* The sender's side: a message_teammate call, drawn as "Messaged Ada" and the
   start of what was sent, then where it got to. A refused call is the same
   line in the failed tone. A click opens Ada's chat at the message. */
function TeamSentRow({ item }) {
  useSyncExternalStore(subscribeTeam, getTeamVersion, getTeamVersion);
  const out = toolText(item.output);
  const entry = teamEntry(idOf(out));
  const mate = mateNamed(item.input?.to) || teammateById(entry?.to?.teammate);
  const name = mate?.name || entry?.to?.label || String(item.input?.to || '').trim() || 'a teammate';
  const sending = item.state === 'input-streaming' || item.state === 'input-available';
  const refused = item.state === 'output-error' || isRefusal(out);
  const failed = refused || entry?.state === 'failed';
  const reason = refused ? out.replace(/^error:\s*/, '').replace(/^Not sent:\s*/, '') : entry?.reason || '';
  const state = sending ? 'sending' : SENT_STATE[entry?.state] || '';
  return (
    <div id={`row-${item.id}`} data-team-sent={entry?.id}>
      <MessagedLine
        kind="sent"
        name={name}
        avatar={mate && <TeammateAvatar teammate={mate} size={16} />}
        quote={firstChars(item.input?.text)}
        state={state}
        failed={failed}
        reason={reason}
        onOpen={entry && !refused ? () => openRow(entry.to, entry.id) : undefined} />
    </div>
  );
}

/* The receiver's side, and the reply's. A message arrives as "Message from
   Milo" over Milo's words on the right in a raised neutral, never in this
   teammate's colour (that colour means the person here), with Milo's face
   beside them and no Edit or Retry: they are not the person's words. A reply
   is "Reply from Ada" over Ada's answer, folded to three lines. */
function TeamMessageRow({ item, team, text, instructions }) {
  useSyncExternalStore(subscribeTeam, getTeamVersion, getTeamVersion);
  const [open, setOpen] = useState(false);
  const entry = teamEntry(team.id);
  const from = teammateById(entry?.from?.teammate || team.teammate) || mateNamed(team.from);
  const name = team.terminal ? 'a terminal agent' : from?.name || team.from || 'a teammate';
  const face = from && !team.terminal ? <TeammateAvatar teammate={from} size={16} /> : null;
  const reply = team.kind === 'reply';
  // "Message from Milo" opens Milo's chat at the call; "Reply from Ada"
  // opens Ada's chat at the turn that answered.
  const onOpen = !entry || team.terminal ? undefined
    : reply ? () => openRow(entry.from, entry.turn) : () => openSent(entry);
  return (
    <div data-team-message={team.id} data-team-kind={team.kind} className="mt-2 flex flex-col gap-1.5">
      {instructions && <InstructionsFold text={instructions} />}
      <MessagedLine kind={reply ? 'reply' : 'received'} name={name} avatar={face} onOpen={onOpen} />
      {reply ? (
        <button
          type="button"
          aria-expanded={open}
          title={open ? 'Fold the reply' : 'Read the whole reply'}
          onClick={() => setOpen((v) => !v)}
          className="w-full cursor-pointer rounded-[14px] border border-line bg-raised px-4 py-2.5 text-left text-[14px] text-fg-2 leading-[1.6] transition-colors hover:border-line-2">
          <span className={cn('block whitespace-pre-wrap', !open && 'line-clamp-3')}>{text}</span>
        </button>
      ) : (
        <Message from="user" className="max-w-full flex-row items-end gap-2">
          <MessageContent className="group-[.is-user]:ml-auto group-[.is-user]:max-w-[75%] group-[.is-user]:rounded-[18px] group-[.is-user]:bg-raised group-[.is-user]:px-4 group-[.is-user]:py-2.5 whitespace-pre-wrap text-[15px] leading-[1.6]">
            <TokenText text={text} />
          </MessageContent>
          {from && !team.terminal && <TeammateAvatar teammate={from} size={20} className="mb-0.5 shrink-0" />}
        </Message>
      )}
    </div>
  );
}

/* Two teammates going round on one request: an amber decision card in the
   sender's chat. Carry on sends the person's own "Carry on." to the sender
   and lets the rule that tripped go for this request; Stop here sends
   nothing. */
function TeamPauseCard({ item, agent }) {
  if (item.decided) {
    return (
      <MetaLine data-team-pause-decided={item.decided}>
        {item.decided === 'go' ? 'You let them carry on' : 'You stopped them here'}
      </MetaLine>
    );
  }
  return (
    <div data-team-pause={item.id} role="group" aria-labelledby={`tp-${item.id}`} className={DECISION_CARD}>
      <NeedsYou name={null} />
      <div id={`tp-${item.id}`} className="mt-1.5 text-[14px] text-fg">{item.title}</div>
      {item.why && <div className="mt-1 text-fg-2 text-xs">{item.why}</div>}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button size="sm" className={chipClass(true)} onClick={() => agent.decidePause(item.id, true)}>Let them carry on</Button>
        <Button size="sm" variant="outline" className={chipClass(false)} onClick={() => agent.decidePause(item.id, false)}>Stop here</Button>
      </div>
    </div>
  );
}

function TurnErrorRow({ item, agent }) {
  const { kind, action, retryAt, message, detail } = item.turnError;
  const at = agent.items.findIndex((it) => it.id === item.id);
  const asked = (it) => it.kind === 'user';
  // Retry on an older turn would rewind past every turn after it.
  const latest = agent.items.slice(0, at).some(asked) && !agent.items.slice(at + 1).some(asked);
  const left = latest && action === 'wait' && retryAt ? retryAt - Date.now() : 0;
  useTick(left > 0);
  return (
    <div data-turn-error={kind} role="alert" className="flex flex-col items-start gap-1.5 py-1">
      <div className="text-[13px] text-destructive">
        {message.split('`').map((part, i) => (i % 2 ? <code key={i} className="rounded bg-muted px-1 font-mono text-foreground text-xs">{part}</code> : part))}
      </div>
      {detail && <div className="text-muted-foreground text-xs">{detail}</div>}
      {latest && (
        <Button size="xs" variant="outline" disabled={agent.busy || left > 0} onClick={() => agent.retryTurn(item.id)}>
          {left > 0 ? `Retry in ${clock(Math.ceil(left / 1000) * 1000)}` : 'Retry'}
        </Button>
      )}
    </div>
  );
}

function AssistantRow({ item }) {
  const [hot, bind] = useMountOnHover();
  if (isInternalAnswerArtifact(item.text)) return null;
  return (
    <Message from="assistant" aria-busy={item.streaming || undefined} className="relative w-full max-w-full" {...bind}>
      {/* No bubble: a long answer with code in it reads better at the full
          measure, and the name above the turn already says who said it. */}
      <MessageContent className="w-full text-[15px] leading-[1.6]">
        {/* The caret rides the last paragraph while text is still coming.
            Prose that pauses for a second between chunks looks finished
            without it, and the reader reaches for the composer mid-answer. */}
        <MessageResponse
          className={item.streaming ? 'conn-streaming' : undefined}
          isAnimating={item.streaming}>
          {item.text}
        </MessageResponse>
      </MessageContent>
      {hot && !item.streaming && item.text && (
        <span className="absolute -top-1 right-0 rounded-md bg-sheet animate-in fade-in-0">
          <CopyButton text={item.text} label="Copy" />
        </span>
      )}
    </Message>
  );
}

/* Where the chat changed hands. Before the next message goes it only says who
   to; after, it says how much of the chat went across, because a handoff that
   had to leave things out should not read as one that carried everything. */
const HANDOFF_METHOD = { injected: 'injected', inline: 'inline', 'new-thread': 'inline on a new thread' };

function HandoffRow({ item, who }) {
  // A rollover (phase 5b) is the same chat and agent on a fresh session:
  // drawn as the seam where Conn shrank it, not as a change of hands.
  if (item.scope === 'rollover') {
    return (
      <SeamLine
        data-handoff={item.id}
        seam={{
          kind: item.why === 'idle' ? 'idle' : 'fresh', ok: true, why: item.why, carried: item.carried, total: item.total,
          turns: item.turns, idleFor: item.after, name: who?.name,
        }} />
    );
  }
  const what = item.fork
    ? `Forked from ${item.from}${item.to && item.to !== item.from ? ` to ${item.to}` : ''}`
    : `${item.from} → ${item.to}`;
  const carried = item.pending
    ? 'the next message carries the chat across'
    : item.total
      ? `carried ${item.carried} of ${item.total} ${item.total === 1 ? 'item' : 'items'}`
      : 'nothing new to carry';
  // How it went, once it has: as past items of the agent's own thread, or as
  // text ahead of the message, on a new thread when the old one was in doubt.
  const method = item.pending ? null : HANDOFF_METHOD[item.method] || null;
  const label = [what, item.model, carried, method].filter(Boolean).join(' · ');
  return (
    <MetaLine data-handoff={item.id} role="separator" aria-label={label}>{label}</MetaLine>
  );
}

function Item({ item, agent, mark, calls, who }) {
  const onDecide = agent.decide;
  // Who the card says is waiting. A subagent's sheet passes no speaker.
  const asker = who?.name || providerLabel(agent.provider);

  // An agent owns whatever it did, and that opens in a sheet over the chat. Here
  // it is one row, so three at once cost three lines of the chat and not three logs.
  if (item.kind === 'agent') {
    return (
      <div id={`row-${item.id}`}>
        <AgentRow
          item={item}
          onStop={agent.stopAgent}
          onBackground={agent.backgroundAgent}
          onShow={(it) => openSheet(it.id)} />
      </div>
    );
  }

  if (item.kind === 'user') return <UserRow item={item} agent={agent} />;

  if (item.kind === 'handoff') return <HandoffRow item={item} who={who} />;

  if (item.kind === 'seam') return <SeamLine seam={{ ...item, kind: item.seam, agent: providerLabel(agent.provider) }} />;

  if (item.kind === 'reasoning') return <ReasoningRow item={item} />;

  if (item.kind === 'plan') return <PlanRow item={item} />;

  if (item.kind === 'assistant') return <AssistantRow item={item} />;

  if (item.kind === 'tool' && MEMORY_LINE_TOOLS.has(memoryTool(item.name))) return null;

  if (item.kind === 'tool' && teamTool(item.name)) return <TeamSentRow item={item} />;

  if (item.kind === 'tool' && (routineTool(item.name) === CREATE_ROUTINE || routineTool(item.name) === UPDATE_ROUTINE)) return <RoutineToolRow item={item} />;

  if (item.kind === 'tool' && skillTool(item.name) === SAVE_SKILL) return <SkillToolRow item={item} />;

  if (item.kind === 'teampause') return <TeamPauseCard item={item} agent={agent} />;

  if (item.kind === 'tool') {
    const label = toolLabel(item.name);
    const images = toolImages(item.output);
    const recording = toolRecording(item.output);
    const hunks = editHunks(label, item.input || {});
    const text = toolText(item.output);
    const failed = item.state === 'output-error';
    const run = label === 'Bash' && text ? parseTestRun(text) : null;
    const found = label === 'WebSearch' && !failed ? linksOf(item.output) : [];
    const steps = label === 'browser_batch' && Array.isArray(item.input?.actions) ? item.input.actions : null;

    if (label === 'ExitPlanMode' && typeof item.input?.plan === 'string') {
      return (
        <div id={`row-${item.id}`}>
          <ToolRow
            name={label}
            input={item.input}
            state={item.state}
            at={item.at}
          end={item.end}
            defaultOpen
            right={mark && <PermMark perm={mark} />}>
            <MessageResponse className="ml-1 border-l pl-3 text-[13px] [&_h1]:text-base [&_h2]:text-sm [&_h3]:text-[13px]">
              {item.input.plan}
            </MessageResponse>
          </ToolRow>
        </div>
      );
    }

    // A file edit is a diff. Showing it as JSON with two long strings in it is
    // the same information in the shape nobody can read.
    if (hunks) {
      const { added, removed } = hunkStats(hunks);
      return (
        <ToolRow
          name={label}
          input={item.input}
          state={item.state}
          at={item.at}
          end={item.end}
          defaultOpen
          right={(
            <>
              {mark && <PermMark perm={mark} />}
              <span className="flex items-center gap-1.5 font-mono text-xs">
                {added > 0 && <span className="text-working">+{added}</span>}
                {removed > 0 && <span className="text-failed">-{removed}</span>}
              </span>
            </>
          )}>
          {item.input?.files?.length ? <FileDiffs files={item.input.files} /> : <DiffView hunks={hunks} />}
          {failed && <ToolOutput text={text} error project={agent.project} />}
        </ToolRow>
      );
    }

    // A shell left running in the background, a dev server say. It is done as
    // a call but not as a process, so the row says so and can stop it.
    const live = item.taskId && (item.status === 'running' || item.status === 'stopping');
    return (
      <div id={`row-${item.id}`}>
        <ToolRow
          name={label}
          input={item.input}
          state={item.state}
          at={item.at}
          end={item.end}
          // "Read 6 earlier items" says what came back better than a verb and the tool's name.
          title={label === 'conn_thread_read' ? threadReadTitle(item.state, item.output) : historyTitle(label, item.state, item.output)}
          thumb={images.at(-1) ?? null}
          defaultOpen={item.state === 'output-error' || !!run?.failed || !!recording}
          right={(
            <>
              {run && <TestSummary run={run} />}
              {mark && <PermMark perm={mark} />}
              {item.taskId && (
                <span className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground/75">
                  <span>{live ? 'background' : item.status}</span>
                  {live && (
                    <span
                      role="button"
                      tabIndex={0}
                      title="Stop this command"
                      onClick={(e) => { e.stopPropagation(); agent.stopAgent(item); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); agent.stopAgent(item); } }}
                      className="grid size-5 place-items-center rounded hover:bg-secondary hover:text-foreground">
                      <SquareIcon className="size-3" />
                    </span>
                  )}
                </span>
              )}
            </>
          )}>
          {run && <TestResults run={run} project={agent.project} />}
          {run && <RawOutput text={text} error={failed} project={agent.project} />}
          {!run && failed && text && <ToolOutput text={text} error className="mt-0" project={agent.project} />}
          {steps && <BatchSteps actions={steps} />}
          {!steps && !failed && !run && !found.length && <InputFields input={item.input} />}
          {!failed && found.length > 0 && <SourceList sources={found} className="mt-1" />}
          {recording && (
            <video
              controls
              preload="metadata"
              className="mt-2 max-w-full rounded-lg border"
              src={`file://${encodeURI(recording.path)}`} />
          )}
          {!recording && images.map((b, i) => (
            <img
              key={i}
              alt="screenshot"
              className="mt-2 max-w-full rounded-lg border"
              loading="lazy"
              src={imageSrc(b)} />
          ))}
          {!failed && !run && text && <ToolOutput text={found.length ? withoutLinks(text) : text} stack={label === 'Bash'} project={agent.project} />}
          {!steps && (failed || run) && <InputFold input={item.input} />}
        </ToolRow>
      </div>
    );
  }

  if (item.kind === 'perm') {
    const label = toolLabel(item.tool);
    if (item.decided) {
      // A question that was answered says what the answer was; there is nothing
      // useful in telling someone they allowed their own reply.
      if (item.answers) {
        return (
          <div className="flex flex-col gap-1.5 rounded-[10px] border border-line px-3 py-2 text-[13px]">
            {Object.entries(item.answers).map(([q, a]) => (
              <div key={q}>
                <div className="text-fg-3 text-xs">{q}</div>
                {/* The picker's advice to the asker, not part of the answer. */}
                <div className="text-fg">{String(a).replace(/\s*\(Recommended\)/g, '')}</div>
              </div>
            ))}
          </div>
        );
      }
      const what = toolSummary(label, item.input);
      if (item.decided === 'deny') return <DeniedCard label={label} what={what} input={item.input} />;
      const verb = item.decided === 'always' ? 'Always allowed' : 'Allowed';
      return (
        <MetaLine data-perm-decided={item.decided}>
          {verb}{' '}<span className="font-mono text-fg-2">{toolName(label)}</span>
          {what && <>{' '}<span className="truncate font-mono">{what}</span></>}
        </MetaLine>
      );
    }

    // A question is not a permission, whatever the transport says.
    if (item.tool === 'AskUserQuestion') {
      return (
        <div data-perm-card={item.id} role="group" aria-labelledby={permTitleId(item.id)}>
          <QuestionCard
            titleId={permTitleId(item.id)}
            name={asker}
            input={item.input}
            onAnswer={(reply) => onDecide(item.id, 'allow', withAnswers(item.input, reply))}
            onSkip={() => onDecide(item.id, 'deny')} />
        </div>
      );
    }
    const preview = permPreview(label, item.input || {}, { rowShown: !!item.forId && !!calls?.has(item.forId) });
    return (
      <div
        data-perm-card={item.id}
        role="group"
        aria-labelledby={permTitleId(item.id)}
        onKeyDown={(e) => {
          const verdict = PERM_KEYS[e.key.toLowerCase()];
          if (!verdict || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
          e.preventDefault();
          onDecide(item.id, verdict);
        }}
        className={DECISION_CARD}>
        <NeedsYou name={asker} />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          {/* Which agent is stuck on this. Without it a subagent's request
              reads as though the main thread asked. */}
          {item.agent && (
            <Button
              variant="ghost"
              size="xs"
              title="Show the agent that asked"
              onClick={(e) => e.currentTarget.ownerDocument.getElementById(`row-${item.agent.toolUseId}`)
                ?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
              className="h-auto rounded bg-needs/15 px-1.5 py-0.5 font-mono text-[10px] font-normal text-needs">
              {item.agent.label}
            </Button>
          )}
          <span id={permTitleId(item.id)} className="text-[14px] text-fg">
            {item.title || <>Allow <span className="font-mono font-medium">{label}</span>?</>}
          </span>
          {preview?.kind !== 'command' && (
            <span className="truncate font-mono text-fg-2 text-xs">
              {toolSummary(label, item.input)}
            </span>
          )}
        </div>
        {/* Why this one stopped when the mode lets other calls through. */}
        {item.reason && <div className="mt-1 text-needs text-xs">{item.reason}</div>}
        {preview && <PermPreview preview={preview} />}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {/* Focus lands here from a script, which Chromium leaves without a
              focus-visible ring after a mouse click, and a click on it
              answers the card anyway. */}
          <Button size="sm" className={cn(chipClass(true), 'focus:ring-2 focus:ring-ring/35')} data-perm-allow={item.id} aria-label="Allow" aria-keyshortcuts="y" onClick={() => onDecide(item.id, 'allow')}>Allow<KeyHint>y</KeyHint></Button>
          <Button size="sm" variant="outline" className={chipClass(false)} aria-label="Always" aria-keyshortcuts="a" onClick={() => onDecide(item.id, 'always')}>Always<KeyHint>a</KeyHint></Button>
          <Button size="sm" variant="outline" className={chipClass(false)} aria-label="Deny" aria-keyshortcuts="n" onClick={() => onDecide(item.id, 'deny')}>Deny<KeyHint>n</KeyHint></Button>
        </div>
      </div>
    );
  }

  if (item.turnError) return <TurnErrorRow item={item} agent={agent} />;

  return (
    <div className={cn('font-mono text-[11px]', item.error ? 'text-destructive' : 'text-fg-3')}>
      {item.text}
    </div>
  );
}

/* A call you refused stays readable: what it would have run, whole, with a
   way to copy it, and who stopped it. Only a card you answered lands here, so
   the refusal is always yours; a mode or hook refusal comes back as the
   call's own failed result. */
function DeniedCard({ label, what, input }) {
  const body = typeof input?.command === 'string' ? input.command : JSON.stringify(input ?? {}, null, 2);
  const reason = 'Denied by you';
  return (
    <div data-perm-decided="deny" className="flex max-w-xl flex-col rounded-[10px] border border-line text-[13px]">
      <div className="flex min-w-0 items-center gap-2 px-3 pt-2 pb-1.5">
        <span className="font-mono text-fg-2">{toolName(label)}</span>
        {what && <span className="truncate text-fg-3">{what}</span>}
      </div>
      <div className="relative mx-3 rounded-md bg-raised">
        <pre className="max-h-48 overflow-auto px-2.5 py-2 pr-8 font-mono text-xs text-fg-2 whitespace-pre-wrap break-all">{body}</pre>
        <CopyButton text={body} label="Copy command" className="absolute top-1 right-1" />
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-failed/80">
        {reason}
        <CopyButton text={reason} label="Copy reason" />
      </div>
    </div>
  );
}
