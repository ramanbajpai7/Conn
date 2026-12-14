/* Home: the whole team at a glance (UI pass, audit items 11 and 12).

   Teammates are bots that work on their own, so the first thing to see is
   the team, not a chat: what waits on you, from every teammate, answerable
   here where the card allows it; one card per teammate saying what it is
   doing; what runs next; and what the team finished lately. The Board stays
   the power user's lane view of every chat; this is the team's.

   It takes the chat's place the way the Board does, with the list left up,
   and Escape goes back to the chats. Every number on it comes from the
   stores that already follow it (teammate-status.js reads them), so Home,
   the list and the Schedule page never disagree. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  CheckIcon, CircleAlertIcon, CircleHelpIcon, CirclePauseIcon, PlayIcon, PlusIcon, RepeatIcon, UserRoundPlusIcon, UsersRoundIcon,
  XIcon, ZapIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Group, PAGE_COLUMN, PageHead, PageTop } from '@/components/page';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { TeammateCard } from '@/components/teammate-card';
import { comingUp, countdown, recentlyDone } from '@/lib/home';
import { cn } from '@/lib/utils';
import { openTeammate } from '../shell/Rail.jsx';
import { setPage } from '../shell/board-store';
import { computerOf, getComputersVersion, loadComputer, subscribeComputers } from '../shell/computers-store.js';
import { getRailVersion, relative, subscribeRail, teammateChats, teammateLatest } from '../shell/rail-store';
import { getRecallVersion, loadToday, startRecall, subscribeRecall } from '../shell/recall-store.js';
import {
  getRoutinesVersion, loadHistory, loadRoutines, openRoutineDialog, routineById, routinesState, runNow, skipRun, startRoutines,
  subscribeRoutines,
} from '../shell/routines-store.js';
import { decide as decideSkill, getSkillsVersion, openSkills, subscribeSkills } from '../shell/skills-store.js';
import { getTeamVersion, loadTeam, subscribeTeam } from '../shell/team-store.js';
import { openCard, openRun } from '../shell/team-jump';
import { answerCard, getActionsVersion, loadActions, subscribeActions } from '../shell/actions-store.js';
import { getWorkVersion, loadWork, subscribeWork } from '../shell/work-store.js';
import { MessageSquareIcon } from 'lucide-react';
import { needsNow, teammateStatus } from '../shell/teammate-status.js';
import { getTeammatesVersion, openEditor, subscribeTeammates, teammateById, teammatesState } from '../shell/teammates-store.js';
import { soon, zoneOf } from '../../../shared/routine.js';
import { usePageEscape } from './board-page';

// How often what it spent today is asked for again while Home is up.
const SPEND_EVERY = 60 * 1000;

function useStores() {
  useSyncExternalStore(subscribeRail, getRailVersion, getRailVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useSyncExternalStore(subscribeRoutines, getRoutinesVersion, getRoutinesVersion);
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useSyncExternalStore(subscribeTeam, getTeamVersion, getTeamVersion);
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useSyncExternalStore(subscribeActions, getActionsVersion, getActionsVersion);
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
}

// A section's heading with its count, the page's one size of label.
function Label({ children, count }) {
  return (
    <>
      {children}
      {count > 0 && <span className="ml-1.5 font-normal text-fg-3/80 tabular-nums">{count}</span>}
    </>
  );
}

// A section whose body is a grid of cards rather than a card of rows: the
// same label line as Group, then the cards.
function Section({ label, action, slot, className, children }) {
  return (
    <section className={cn('mb-8', className)}>
      <div className="mb-2 flex items-center gap-2 px-0.5">
        <h3 className="min-w-0 flex-1 truncate font-medium text-[12px] text-fg-3">{label}</h3>
        {action}
      </div>
      <div data-slot={slot} className="grid gap-3">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------- needs you

const NEED_ICON = { permission: CircleAlertIcon, question: CircleHelpIcon, pause: CirclePauseIcon, skill: ZapIcon, routine: RepeatIcon, action: MessageSquareIcon };

// What one card asks, in the words the chat's own card would open with.
function needLine(n) {
  if (n.kind === 'skill') {
    const p = n.proposal;
    return p.kind === 'change' && p.current ? `Suggests a change to ${p.title || p.name}` : `Wants to save a skill: /${p.name}`;
  }
  if (n.kind === 'routine') return `${n.run.name || 'A routine'} is waiting for you`;
  if (n.kind === 'action') return n.card.title;
  // A project session the teammate started asks: said under the teammate.
  if (n.kind === 'workask') return `${n.chat.title || 'Project work'}: ${n.ask.line}`;
  return n.ask.line;
}

function openNeed(n) {
  if (n.kind === 'skill') return openSkills({ proposal: n.proposal.id });
  if (n.kind === 'routine') return openRun(n.run);
  if (n.kind === 'action') return openCard(n.card);
  return window.connChat?.open(n.chat);
}

/* One thing waiting on you. A permission is answered here: Allow or Deny,
   the chat's own card settles with it. A skill suggestion is saved here, or
   reviewed in the editor. Anything with more to read (a question, a pause,
   a routine run in a chat this window has not got) opens where it is. */
function NeedCard({ need: n }) {
  const [busy, setBusy] = useState(false);
  const Icon = NEED_ICON[n.kind] || CircleAlertIcon;
  const t = n.teammate;
  const answer = (decision) => {
    if (busy) return;
    setBusy(true);
    window.connChat?.decide?.(n.chat.key, n.ask.id, decision);
  };
  // An ask_person card with at most three single answers is answered here;
  // a multi, or one that wants words, opens in the chat.
  const card = n.kind === 'action' ? n.card : null;
  const inPlace = card && card.kind !== 'multi' && card.options.length <= 3;
  const pick = async (label) => {
    if (busy) return;
    setBusy(true);
    const res = await answerCard(card.id, { labels: [label] }, 'home');
    if (res?.error) setBusy(false);
  };
  // A card whose question was settled in words, or sits too far back in the
  // chat to find, is cleared from here.
  const dismiss = async () => {
    if (busy) return;
    setBusy(true);
    const res = await answerCard(card.id, { dismissed: true }, 'home');
    if (res?.error) setBusy(false);
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    await decideSkill(n.proposal.id, 'save');
    setBusy(false);
  };
  return (
    <div
      data-slot="home-need"
      data-need-kind={n.kind}
      data-need={n.id}
      style={tintStyle(t)}
      className="flex min-w-0 flex-col gap-2 rounded-[10px] border border-needs/35 bg-sheet px-3.5 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <TeammateAvatar teammate={t} size={22} />
        <span className="min-w-0 truncate font-medium text-[13px]">{t.name}</span>
        <Icon className="size-3.5 shrink-0 text-needs" aria-hidden />
        {n.at > 0 && <span className="ml-auto shrink-0 text-[11.5px] text-fg-3 tabular-nums">{relative(n.at)}</span>}
      </div>
      <p className="line-clamp-2 min-h-[2lh] text-[13px] text-fg leading-snug" title={needLine(n)}>{needLine(n)}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {inPlace && card.options.map((o, i) => (
          <Button
            key={o.label}
            size="xs"
            variant={i ? 'outline' : 'default'}
            className={cn('rounded-full px-3', !i && 'bg-tm text-on-tm hover:bg-tm/90')}
            disabled={busy}
            data-home-option={o.label}
            onClick={() => pick(o.label)}>
            {o.label}
          </Button>
        ))}
        {(n.kind === 'permission' || (n.kind === 'workask' && n.ask.kind === 'permission')) && (
          <>
            <Button size="xs" className="rounded-full px-3" disabled={busy} data-home-allow={n.id} onClick={() => answer('allow')}>
              <CheckIcon />
              Allow
            </Button>
            <Button size="xs" variant="outline" className="rounded-full px-3" disabled={busy} data-home-deny={n.id} onClick={() => answer('deny')}>
              <XIcon />
              Deny
            </Button>
          </>
        )}
        {n.kind === 'skill' && (
          <Button size="xs" className="rounded-full px-3" disabled={busy} onClick={save}>
            Save
          </Button>
        )}
        <Button
          size="xs"
          variant={n.kind === 'permission' || n.kind === 'skill' || inPlace || (n.kind === 'workask' && n.ask.kind === 'permission') ? 'ghost' : 'outline'}
          className="rounded-full px-3 text-fg-2"
          onClick={() => openNeed(n)}>
          {n.kind === 'skill' ? 'Review' : 'Open'}
        </Button>
        {card && (
          <Button size="xs" variant="ghost" className="rounded-full px-3 text-fg-2" disabled={busy} data-home-dismiss={card.id} onClick={dismiss}>
            Dismiss
          </Button>
        )}
      </div>
    </div>
  );
}

function NeedsStrip({ needs }) {
  if (!needs.length) return null;
  return (
    <Section label={<Label count={needs.length}>Needs you</Label>} slot="home-needs" className="[&>[data-slot]]:grid-cols-[repeat(auto-fill,minmax(280px,1fr))]">
      {needs.map((n) => <NeedCard key={n.id} need={n} />)}
    </Section>
  );
}

// ---------------------------------------------------------------- team

function Team({ team }) {
  return (
    <Section
      label={<Label count={team.length}>Team</Label>}
      slot="home-team"
      className="[&>[data-slot]]:grid-cols-[repeat(auto-fill,minmax(270px,1fr))]"
      action={(
        <Button size="xs" variant="ghost" className="h-6 rounded-full px-2 text-fg-2" onClick={() => openEditor()}>
          <PlusIcon />
          New teammate
        </Button>
      )}>
      {team.map((t) => <TeammateCard key={t.id} teammate={t} />)}
    </Section>
  );
}

// ---------------------------------------------------------------- coming up

function ComingUp({ data }) {
  const runs = comingUp(data, 5);
  return (
    <div data-slot="home-coming-up" className="min-w-0">
    <Group
      label="Coming up"
      action={(
        <Button size="xs" variant="ghost" className="h-6 rounded-full px-2 text-fg-2" onClick={() => window.connChat?.schedule?.(true)}>
          Schedule
        </Button>
      )}>
        {!data ? (
          <p className="px-3.5 py-3 text-[13px] text-fg-3">Loading…</p>
        ) : !runs.length ? (
          <div className="flex items-center gap-3 px-3.5 py-3">
            <p className="min-w-0 flex-1 text-[13px] text-fg-3">
              {(data.routines || []).length ? 'No routine is on.' : 'No routines yet. A routine has a teammate do something at set times.'}
            </p>
            <Button size="xs" variant="outline" className="rounded-full px-3" onClick={() => openRoutineDialog({})}>
              <PlusIcon />
              New routine
            </Button>
          </div>
        ) : runs.map((u) => {
          const r = routineById(u.routine);
          const t = teammateById(u.teammate);
          return (
            <div
              key={`${u.routine}@${u.at}`}
              data-slot="home-upcoming-run"
              data-routine={u.routine}
              data-at={u.at}
              className="group/run flex min-w-0 items-center gap-2.5 px-3.5 py-2">
              {t ? <TeammateAvatar teammate={t} size={24} /> : <RepeatIcon className="size-4 shrink-0 text-fg-3" />}
              <div className="flex min-w-0 flex-1 flex-col">
                <span className={cn('truncate text-[13px]', u.skipped && 'text-fg-3 line-through')}>{u.name}</span>
                <span className="truncate text-[12px] text-fg-3 tabular-nums">
                  {soon(u.at, data.now, { zone: zoneOf(r?.schedule?.timezone) })}
                  {' · '}
                  {u.skipped ? 'skipped' : countdown(u.at, data.now)}
                  {t && ` · ${t.name}`}
                </span>
              </div>
              <Button size="xs" variant="ghost" className="rounded-full px-2 text-fg-2" title={`Run ${u.name} now`} onClick={() => runNow(u.routine)}>
                <PlayIcon />
                Run now
              </Button>
              {u.skipped ? (
                <Button size="xs" variant="ghost" className="rounded-full px-2 text-fg-2" onClick={() => skipRun(u.routine, u.at, true)}>
                  Don't skip
                </Button>
              ) : (
                <Button size="xs" variant="ghost" className="rounded-full px-2 text-fg-2" title="Skip this run only" onClick={() => skipRun(u.routine, u.at)}>
                  Skip
                </Button>
              )}
            </div>
          );
        })}
    </Group>
    </div>
  );
}

// ---------------------------------------------------------------- recently done

// The rows recentlyDone reads: every teammate's chats here, and the newest
// chat main knows of for one with none here.
function teamChats(team) {
  const out = [];
  for (const t of team) {
    const chats = teammateChats(t.id);
    if (chats.length) {
      for (const c of chats) out.push({ ...c, teammate: t.id });
      continue;
    }
    const stored = teammateLatest(t.id);
    if (stored?.at) out.push({ ...stored, teammate: t.id, key: null, id: stored.session || stored.id || `latest:${t.id}`, stored: true });
  }
  return out;
}

function openDone(d) {
  if (d.kind === 'run') return openRun(d.run);
  const t = teammateById(d.teammate);
  if (d.chat.stored || !d.chat.project) return t ? openTeammate(t) : undefined;
  return window.connChat?.open(d.chat);
}

function RecentlyDone({ team }) {
  const done = recentlyDone({ chats: teamChats(team), runs: routinesState().history.runs || [] }, 8);
  return (
    <div data-slot="home-recent" className="min-w-0">
    <Group label="Recently done">
        {!done.length ? (
          <p className="px-3.5 py-3 text-[13px] text-fg-3">Finished turns and routine results land here.</p>
        ) : done.map((d) => {
          const t = teammateById(d.teammate);
          return (
            <button
              key={d.id}
              type="button"
              data-slot="home-recent-item"
              data-kind={d.kind}
              onClick={() => openDone(d)}
              className="flex w-full min-w-0 items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none">
              {t && <TeammateAvatar teammate={t} size={24} />}
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5 text-[13px]">
                  {d.kind === 'run' && <RepeatIcon className="size-3 shrink-0 text-fg-3" aria-label="Routine" />}
                  <span className="truncate">{d.title}</span>
                  {d.state === 'failed' && <span className="shrink-0 text-[12px] text-failed">Failed</span>}
                  {d.state === 'stopped' && <span className="shrink-0 text-[12px] text-fg-3">Stopped</span>}
                </span>
                {d.line && <span className="truncate text-[12px] text-fg-3">{d.line}</span>}
              </div>
              {d.at > 0 && <span className="shrink-0 text-[11.5px] text-fg-3 tabular-nums">{relative(d.at)}</span>}
            </button>
          );
        })}
    </Group>
    </div>
  );
}

// ---------------------------------------------------------------- empty

function BuildYourTeam() {
  return (
    <Empty data-slot="home-empty" className="flex-1 pb-24">
      <EmptyHeader>
        <EmptyMedia variant="icon"><UsersRoundIcon /></EmptyMedia>
        <EmptyTitle>Build your team</EmptyTitle>
        <EmptyDescription>
          Teammates are bots you talk to by name. They work on their own with routines, and on a computer of their own if you give them one.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" className="rounded-full" onClick={() => openEditor()}>
          <UserRoundPlusIcon />
          New teammate
        </Button>
        <p className="text-[12px] text-fg-3">Ready-made teammates to start from come later.</p>
      </EmptyContent>
    </Empty>
  );
}

// ---------------------------------------------------------------- page

// "3 teammates · 1 working · 2 need you": the head's one line.
function summary(team, needs) {
  const states = team.map((t) => teammateStatus(t).state);
  const working = states.filter((s) => s === 'working').length;
  return [
    `${team.length} ${team.length === 1 ? 'teammate' : 'teammates'}`,
    working && `${working} working`,
    needs.length && `${needs.length} ${needs.length === 1 ? 'needs' : 'need'} you`,
  ].filter(Boolean).join(' · ');
}

export function HomePage() {
  useStores();
  usePageEscape(() => setPage(null), '120px');
  const { list: team, loaded } = teammatesState();
  const data = routinesState().data;

  useEffect(() => {
    startRoutines();
    loadRoutines();
    loadHistory();
    loadTeam();
    loadActions();
    loadWork();
    startRecall();
    loadToday();
    const spend = setInterval(loadToday, SPEND_EVERY);
    return () => clearInterval(spend);
  }, []);
  // A card names its computer's state, which is asked for once per teammate.
  const withComputer = team.filter((t) => t.computer).map((t) => t.id).join(',');
  useEffect(() => {
    for (const id of withComputer.split(',').filter(Boolean)) if (!computerOf(id)) loadComputer(id);
  }, [withComputer]);

  const needs = needsNow();
  const empty = loaded && !team.length;

  return (
    <div data-slot="home-page" className="flex h-full min-h-0 flex-col bg-sheet text-foreground">
      <div data-drag className="flex-none">
        <PageTop />
        <PageHead
          className={cn(PAGE_COLUMN, 'pt-2')}
          title="Home"
          description={empty ? 'Your team, at a glance.' : loaded ? summary(team, needs) : 'Your team, at a glance.'}>
          {!empty && (
            <>
              <Button size="sm" variant="outline" className="rounded-full" onClick={() => openRoutineDialog({})}>
                <RepeatIcon />
                New routine
              </Button>
              <Button size="sm" className="rounded-full" onClick={() => openEditor()}>
                <UserRoundPlusIcon />
                New teammate
              </Button>
            </>
          )}
        </PageHead>
      </div>
      {empty ? (
        <BuildYourTeam />
      ) : !loaded ? (
        <div className="flex flex-1 items-center justify-center text-[13px] text-fg-3">Loading…</div>
      ) : (
        <div data-slot="home-body" className="min-h-0 flex-1 overflow-y-auto">
          <div className={cn(PAGE_COLUMN, 'pb-16')}>
            <NeedsStrip needs={needs} />
            <Team team={team} />
            <div className="grid min-w-0 gap-x-5 lg:grid-cols-2">
              <ComingUp data={data} />
              <RecentlyDone team={team} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
