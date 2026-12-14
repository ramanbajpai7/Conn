/* The screens of first-run setup (specs/08-onboarding.md): Welcome, the
   agent, the look, the folders, and Ready. Each says what it is for in one
   line and writes what it sets when you continue, so a setup left half way
   keeps what was done. The frame around them (onboarding.jsx) owns the
   progress, the guide bot and the keys; each step gives the guide its line
   and has it answer what you pick. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  CheckIcon, CopyIcon, ExternalLinkIcon, FolderIcon, FolderPlusIcon, LogInIcon, MonitorIcon,
  MoonIcon, PlusIcon, RefreshCwIcon, RepeatIcon, SunIcon, UsersIcon, XIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { ProviderLogo } from '@/components/provider-logo';
import { useTheme } from '@/hooks/use-theme';
import { cn } from '@/lib/utils';
import { SETUP_POPUP } from './setup-scale';
import { LoginTerminal } from './login-terminal';
import { ZOOM_STEPS } from '../../../app.js';
import { ACCENTS, accentHex, accentOf } from '../../../../shared/accents.js';
import { AGENT_SETUP, loginLine, setupOf } from '../../../../shared/agent-setup.js';
import { closeProject, onProject, openFolder, project, shortPath } from '../../../project.js';
import { getTeammatesVersion, subscribeTeammates, teammateById, teammatesState } from '../../shell/teammates-store.js';

// What a step tells the guide to say for three dots, a teammate typing.
export const TYPING = '…';

export function StepHead({ title, children }) {
  return (
    <div className="mb-7 flex flex-col items-center gap-2 text-center">
      <h1 data-slot="onboarding-title" className="font-semibold text-[26px] leading-tight tracking-[-0.015em]">{title}</h1>
      {children && <p className="max-w-[460px] text-[15px] leading-relaxed text-fg-2">{children}</p>}
    </div>
  );
}

/* --------------------------------------------------------------- Welcome */

const PROMISES = [
  [UsersIcon, 'Teammates you talk to by name', 'Each has a role, a face and a memory of its own.'],
  [RepeatIcon, 'Routines that run on their own', 'Every morning, every Friday, whenever you say.'],
  [MonitorIcon, 'A computer and a browser they can use', 'You see what they see, and can take over.'],
];

export function WelcomeStep({ guide, Footer }) {
  useEffect(() => { guide({ say: 'Hi, I am Conn’s guide. Give me two minutes and you will have a teammate to talk to.' }); }, [guide]);
  return (
    <>
      <StepHead title="Meet Conn">
        Build a team of AI teammates that work in your folders, on schedules, and with each other.
      </StepHead>
      <ul className="flex flex-col gap-2.5">
        {PROMISES.map(([Icon, title, line]) => (
          <li key={title} className="flex items-center gap-3.5 rounded-[12px] border border-line bg-sheet px-4 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-brand/12 text-brand"><Icon className="size-[18px]" /></span>
            <span className="flex min-w-0 flex-col">
              <span className="font-medium text-[14.5px]">{title}</span>
              <span className="text-[13px] text-fg-3">{line}</span>
            </span>
          </li>
        ))}
      </ul>
      <Footer continueLabel="Get started" first />
    </>
  );
}

/* ----------------------------------------------------------------- Agent */

// A CLI Conn found and that has an account it can read.
const ready = (p) => p?.installed && !!p.account;

export function AgentStep({ settings, set, guide, Footer }) {
  const [list, setList] = useState(null);
  const [checking, setChecking] = useState(false);
  const [picked, setPicked] = useState(null);
  const [signing, setSigning] = useState(null);
  const [copied, setCopied] = useState('');

  const check = async () => {
    setChecking(true);
    guide({ state: 'working', say: 'Looking for agent CLIs on this computer…' });
    const res = await window.conn.agent.recheck(true).catch(() => null);
    const rows = res?.providers || [];
    setList(rows);
    setChecking(false);
    const found = rows.filter((p) => p.installed);
    const signed = found.find(ready);
    guide({
      state: found.length ? 'idle' : 'failed',
      cue: signed ? `wiggle:${Date.now()}` : undefined,
      say: signed ? `Found ${setupOf(signed.id).name}, signed in. Your teammates can run on it.`
        : found.length ? `${setupOf(found[0].id).name} is here but not signed in. Sign in now, or later in Settings.`
          : 'No agent CLI yet. Carry on anyway: you can add one later.',
    });
    setPicked((was) => {
      const ok = (id) => rows.some((p) => p.id === id && p.installed);
      if (was && ok(was)) return was;
      if (ok(settings.agent.provider) && rows.find((p) => p.id === settings.agent.provider)?.account) return settings.agent.provider;
      return (rows.find(ready) || found[0])?.id || null;
    });
  };
  useEffect(() => { check(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (id) => {
    if (id === picked) return;
    setPicked(id);
    guide({ say: `${setupOf(id).name} it is.`, cue: `hop:${id}` });
  };

  const byId = new Map((list || []).map((p) => [p.id, p]));
  const anyInstalled = (list || []).some((p) => p.installed);
  const chosen = picked && byId.get(picked);
  const signer = signing && byId.get(signing);

  const copy = (text) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(text);
    setTimeout(() => setCopied((c) => (c === text ? '' : c)), 1400);
  };

  return (
    <>
      <StepHead title="Pick the agent your teammates run on">
        Conn drives the agent CLIs you already have. Your account stays with them.
      </StepHead>
      <div role="radiogroup" aria-label="Agent" data-slot="onboarding-agents" className="flex flex-col overflow-hidden rounded-[12px] border border-line bg-sheet">
        {AGENT_SETUP.map((a, i) => {
          const p = byId.get(a.id);
          const on = picked === a.id;
          const state = !list ? 'checking' : !p?.installed ? 'missing' : p.account ? 'ready' : 'signin';
          return (
            <div
              key={a.id}
              data-agent={a.id}
              data-agent-state={state}
              role={p?.installed ? 'radio' : undefined}
              aria-checked={p?.installed ? on : undefined}
              tabIndex={p?.installed ? 0 : undefined}
              onClick={() => p?.installed && choose(a.id)}
              onKeyDown={(e) => { if (p?.installed && e.key === ' ') { e.preventDefault(); choose(a.id); } }}
              className={cn(
                'flex items-center gap-3 px-4 py-3 outline-none transition-colors',
                i > 0 && 'border-t border-line',
                p?.installed && 'cursor-pointer hover:bg-hover/50 focus-visible:bg-hover/60',
                on && 'bg-brand/8 hover:bg-brand/10',
              )}>
              <span className={cn('grid size-9 shrink-0 place-items-center rounded-[10px] border border-line bg-raised', state === 'missing' && 'opacity-55')}>
                <ProviderLogo id={a.id} className="size-[18px]" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-baseline gap-2">
                  <span className={cn('font-medium text-[14.5px]', state === 'missing' && 'text-fg-2')}>{a.name}</span>
                  {p?.version && <span className="truncate text-[12px] text-fg-3">{p.version}</span>}
                </span>
                <span className="truncate text-[13px] text-fg-3">
                  {state === 'checking' && 'Looking…'}
                  {state === 'ready' && <>Signed in as <span className="text-fg-2">{p.account}</span></>}
                  {state === 'signin' && 'Installed, no account found'}
                  {state === 'missing' && 'Not installed'}
                </span>
              </span>
              {state === 'signin' && (
                <Button
                  size="sm"
                  variant="outline"
                  data-slot="agent-sign-in"
                  onClick={(e) => { e.stopPropagation(); setSigning(a.id); }}>
                  <LogInIcon />Sign in
                </Button>
              )}
              {state === 'missing' && (
                <span className="flex shrink-0 items-center gap-1.5">
                  {a.install && (
                    <button
                      type="button"
                      title="Copy the install command"
                      data-slot="agent-install-copy"
                      onClick={(e) => { e.stopPropagation(); copy(a.install); }}
                      className="flex max-w-[210px] items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 font-mono text-[11.5px] text-fg-2 hover:text-fg">
                      <span className="truncate">{a.install}</span>
                      {copied === a.install ? <CheckIcon className="size-3 shrink-0 text-working" /> : <CopyIcon className="size-3 shrink-0" />}
                    </button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-fg-2"
                    data-slot="agent-install-page"
                    onClick={(e) => { e.stopPropagation(); window.conn.links.openExternal(a.page); }}>
                    How to install<ExternalLinkIcon />
                  </Button>
                </span>
              )}
              {p?.installed && (
                <span
                  aria-hidden
                  className={cn('grid size-[18px] shrink-0 place-items-center rounded-full border', on ? 'border-brand bg-brand text-on-brand' : 'border-line-strong')}>
                  {on && <CheckIcon className="size-3" strokeWidth={3} />}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex min-h-8 items-center justify-between gap-3 text-[13px] text-fg-3">
        <span data-slot="agent-models">
          {chosen && (chosen.count ? `${setupOf(chosen.id).name}: ${chosen.count} ${chosen.count === 1 ? 'model' : 'models'} found` : `${setupOf(chosen.id).name} lists its models once it is signed in`)}
          {list && !anyInstalled && 'No agent CLI found. Install one, then check again.'}
        </span>
        <Button size="sm" variant="ghost" className="text-fg-2" disabled={checking} data-slot="agent-recheck" onClick={check}>
          {checking ? <Spinner /> : <RefreshCwIcon />}Check again
        </Button>
      </div>
      <Footer
        continueLabel={list && !anyInstalled ? 'Continue without an agent' : 'Continue'}
        canContinue={!!list}
        onContinue={async () => { if (picked && picked !== settings.agent.provider) await set({ agent: { provider: picked } }); }} />
      <LoginTerminal
        open={!!signer}
        name={signer ? setupOf(signer.id).name : ''}
        line={signer ? loginLine(signer.id, signer.path) : ''}
        onClose={() => { setSigning(null); check(); }} />
    </>
  );
}

/* ------------------------------------------------------------------ Look */

const THEMES = [
  ['system', 'System', MonitorIcon],
  ['light', 'Light', SunIcon],
  ['dark', 'Dark', MoonIcon],
];

function ThemeTile({ value, label, Icon, on, onPick }) {
  const tone = {
    light: ['#f6f6f7', '#ffffff', '#d9d9de'],
    dark: ['#141415', '#1d1d20', '#2e2e33'],
  };
  const pane = (t) => (
    <span className="flex h-full min-w-0 flex-1 gap-1 p-1.5" style={{ background: tone[t][0] }}>
      <span className="w-[28%] rounded-sm" style={{ background: tone[t][1] }} />
      <span className="flex flex-1 flex-col gap-1 rounded-sm p-1" style={{ background: tone[t][1] }}>
        <span className="h-1.5 w-3/4 rounded-full" style={{ background: tone[t][2] }} />
        <span className="h-1.5 w-1/2 rounded-full" style={{ background: tone[t][2] }} />
        <span className="mt-auto h-2 w-full rounded-full bg-brand/70" />
      </span>
    </span>
  );
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      data-theme-choice={value}
      onClick={onPick}
      className={cn(
        'flex flex-1 flex-col gap-2 rounded-[12px] border p-2 text-left transition-colors hover:bg-hover/40',
        on ? 'border-brand ring-2 ring-brand/30' : 'border-line',
      )}>
      <span className="flex h-[74px] w-full overflow-hidden rounded-[8px] border border-line">
        {value === 'system' ? <>{pane('light')}{pane('dark')}</> : pane(value)}
      </span>
      <span className="flex items-center gap-1.5 px-0.5 text-[13.5px]"><Icon className="size-3.5 text-fg-3" />{label}</span>
    </button>
  );
}

const THEME_SAYS = {
  system: 'Following your computer. Light by day, dark by night.',
  light: 'Bright and clear.',
  dark: 'Dark it is. Easy on the eyes.',
};

export function LookStep({ settings, set, guide, Footer }) {
  const a = settings.appearance;
  const { resolved } = useTheme();
  const accent = accentOf(a.accent).id;
  useEffect(() => { guide({ say: 'Pick a look. It changes as you click.' }); }, [guide]);
  const theme = (value) => {
    set({ appearance: { theme: value } });
    guide({ say: THEME_SAYS[value], cue: `hop:${value}` });
  };
  const tint = (id, label) => {
    set({ appearance: { accent: id } });
    guide({ say: `${label}. Good choice.`, cue: `wiggle:${id}` });
  };
  return (
    <>
      <StepHead title="Make it yours">Pick how Conn looks. It changes as you choose.</StepHead>
      <div className="flex flex-col gap-6">
        <div role="radiogroup" aria-label="Theme" className="flex gap-3">
          {THEMES.map(([value, label, Icon]) => (
            <ThemeTile key={value} value={value} label={label} Icon={Icon} on={a.theme === value} onPick={() => theme(value)} />
          ))}
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[14px]">Accent</span>
          <div role="radiogroup" aria-label="Accent" className="flex items-center gap-2.5">
            {ACCENTS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={accent === id}
                aria-label={label}
                title={label}
                data-accent-choice={id}
                onClick={() => tint(id, label)}
                style={{ '--swatch': accentHex(id, resolved) }}
                className={cn(
                  'size-6 rounded-full bg-[var(--swatch)] transition-transform hover:scale-110',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                  accent === id && 'ring-2 ring-[var(--swatch)] ring-offset-2 ring-offset-background',
                )} />
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[14px]">Interface size</span>
          <Select value={String(a.zoom)} onValueChange={(z) => set({ appearance: { zoom: Number(z) } })}>
            <SelectTrigger size="sm" className="min-w-28" aria-label="Interface size"><SelectValue /></SelectTrigger>
            <SelectContent style={SETUP_POPUP}>
              <SelectGroup>
                {ZOOM_STEPS.map((z) => (
                  <SelectItem key={z} value={String(z)}>{Math.round(z * 100)}%</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>
      <Footer skippable />
    </>
  );
}

/* --------------------------------------------------------------- Folders */

// Teammates' own folders are left out where it is read: filtering here would
// hand the store a new array on every read.
const getProjects = () => project.projects;

export function FoldersStep({ guide, Footer }) {
  const projects = (useSyncExternalStore(onProject, getProjects, getProjects) || []).filter((p) => !p.own);
  const [found, setFound] = useState(null);
  // A folder added: the guide names it.
  const seen = useRef(null);
  useEffect(() => {
    const added = seen.current && projects.find((p) => !seen.current.includes(p.dir));
    seen.current = projects.map((p) => p.dir);
    guide(added
      ? { say: `Got it: ${added.name}. Teammates can work in there now.`, cue: `hop:${added.dir}` }
      : { say: projects.length ? 'These are open already. Add more, or carry on.' : 'Add a folder your teammates can work in. No folder? They can each get their own.' });
  }, [projects.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    window.conn.onboarding.recentRepos().then((r) => live && setFound(r || [])).catch(() => live && setFound([]));
    return () => { live = false; };
  }, []);
  const open = new Set(projects.map((p) => p.dir));
  const offers = (found || []).filter((r) => !open.has(r.dir));

  return (
    <>
      <StepHead title="Add the folders you work in">
        Teammates and project chats start in these. You can add more any time.
      </StepHead>
      <div data-slot="onboarding-folders" className="flex flex-col overflow-hidden rounded-[12px] border border-line bg-sheet">
        {projects.map((p, i) => (
          <div key={p.dir} data-folder={p.dir} className={cn('flex items-center gap-3 px-4 py-2.5', i > 0 && 'border-t border-line')}>
            <FolderIcon className="size-4 shrink-0 text-fg-3" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px]">{p.name}</span>
              <span className="truncate text-[12px] text-fg-3">{shortPath(p.dir)}</span>
            </span>
            <Button size="icon-xs" variant="ghost" aria-label={`Remove ${p.name}`} className="text-fg-3" onClick={() => closeProject(p.dir)}>
              <XIcon />
            </Button>
          </div>
        ))}
        <button
          type="button"
          data-slot="onboarding-add-folder"
          onClick={() => openFolder({ focus: false })}
          className={cn('flex items-center gap-3 px-4 py-3 text-left text-[14px] text-fg-2 transition-colors hover:bg-hover/50 hover:text-fg', projects.length && 'border-t border-line')}>
          <FolderPlusIcon className="size-4 shrink-0" />Add a folder…
        </button>
      </div>
      {offers.length > 0 && (
        <div className="mt-6">
          <p className="mb-2 text-[13px] text-fg-3">Worked on lately</p>
          <div data-slot="onboarding-suggested" className="flex flex-wrap gap-2">
            {offers.map((r) => (
              <Button
                key={r.dir}
                size="sm"
                variant="outline"
                title={r.dir}
                data-suggested-folder={r.dir}
                className="rounded-full text-fg-2"
                onClick={() => openFolder({ dir: r.dir, focus: false })}>
                <PlusIcon />{r.name}
              </Button>
            ))}
          </div>
        </div>
      )}
      <Footer skippable />
    </>
  );
}

/* ----------------------------------------------------------------- Ready */

export function ReadyStep({ settings, guide, Footer }) {
  const projects = (useSyncExternalStore(onProject, getProjects, getProjects) || []).filter((p) => !p.own);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const mate = teammateById(settings.onboarding?.teammate);
  // Skipped the teammate step with a team already: no "first" teammate.
  const team = teammatesState().list.length;
  const task = mate ? settings.onboarding?.task || '' : '';
  // Done: once the arrival hop has landed, a twirl and a burst.
  useEffect(() => {
    guide({ say: `${mate ? `${mate.name} is ready.` : 'You are all set.'} Next, I will show you around the app.` });
    const t = setTimeout(() => guide({ cue: `twirl:${Date.now()}`, party: Date.now() }), 700);
    return () => clearTimeout(t);
  }, [guide]); // eslint-disable-line react-hooks/exhaustive-deps
  const agent = setupOf(settings.agent.provider);
  const theme = THEMES.find(([v]) => v === settings.appearance.theme)?.[1] || 'System';
  const rows = [
    ['agent', agent ? `${agent.name} runs your teammates` : 'No agent yet: pick one in Settings › Agents', !!agent],
    ['look', `${theme} theme, ${accentOf(settings.appearance.accent).label.toLowerCase()} accent`, true],
    ['folders', projects.length ? `${projects.length} ${projects.length === 1 ? 'folder' : 'folders'} added` : 'No folders yet: add one from the list any time', projects.length > 0],
    ...(mate ? [['teammate', `${mate.name}${mate.role ? `, ${mate.role.toLowerCase()},` : ''} works in ${shortPath(mate.dir)}`, true]] : []),
    ...(task ? [['task', `First job waiting in the chat: “${task}”`, true]] : []),
  ];
  return (
    <>
      {mate ? (
        <StepHead title={`${mate.name} is ready`}>
          {task ? 'Its first job is waiting in the chat for you to send.' : 'Open your chat and give it a first job.'} Everything you set here can be changed later.
        </StepHead>
      ) : team ? (
        <StepHead title="You're set up">Your teammates are on Home, ready for work.</StepHead>
      ) : (
        <StepHead title="You're set up">Next, meet your first teammate: give it a name, a face and a job.</StepHead>
      )}
      <ul data-slot="onboarding-summary" className="flex flex-col gap-2">
        {rows.map(([id, line, ok], i) => (
          <li key={id} data-summary={id} style={{ animationDelay: `${150 + i * 90}ms` }} className="onb-row flex items-center gap-3 rounded-[12px] border border-line bg-sheet px-4 py-3 text-[14px]">
            <span className={cn('grid size-6 shrink-0 place-items-center rounded-full', ok ? 'bg-working/15 text-working' : 'bg-hover text-fg-3')}>
              {ok ? <CheckIcon className="size-3.5" strokeWidth={3} /> : <span className="size-1.5 rounded-full bg-current" />}
            </span>
            <span className={ok ? 'text-fg' : 'text-fg-2'}>{line}</span>
          </li>
        ))}
      </ul>
      {mate ? (
        <Footer
          last
          doneLabel={`Open ${mate.name}'s chat`}
          onDone={async () => {
            await window.connChat?.startTeammate?.(mate);
            // The hello step's job waits in the composer, unsent.
            if (task) setTimeout(() => window.connChat?.prefill?.(task), 150);
          }} />
      ) : (
        <Footer last doneLabel={team ? 'Add a teammate' : undefined} />
      )}
    </>
  );
}
