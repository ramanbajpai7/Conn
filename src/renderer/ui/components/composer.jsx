import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowUpIcon, CameraIcon, CheckIcon, ChevronDownIcon, CornerDownLeftIcon, CrosshairIcon, EyeIcon, FileIcon,
  FolderIcon, GitBranchIcon, GitForkIcon, HandIcon, LoaderCircleIcon, MessageSquareIcon, MicIcon, MicOffIcon, PaletteIcon, PanelTopCloseIcon,
  PanelTopOpenIcon, PaperclipIcon, PencilIcon,
  PlugZapIcon, PlusIcon, RepeatIcon, SearchIcon, ShieldOffIcon, SquareIcon, XIcon, ZapIcon,
} from 'lucide-react';

import {
  PromptInput, PromptInputBody, PromptInputHeader, PromptInputFooter,
  PromptInputTools, PromptInputSubmit,
} from '@/components/ai-elements/prompt-input';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent,
} from '@/components/ui/dropdown-menu';
import { isHidden, VISIBILITY } from '@/lib/model-visibility';
import { ProviderLogo } from '@/components/provider-logo';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AttachmentPreview } from '@/components/attachment-preview';
import { MentionMenu, cliSkills, connSkillRows, fileRows, skillRows } from '@/components/mention-menu';
import { TokenInput } from '@/components/token-input';
import { currentKey, formatChord, matches } from '@/lib/keys';
import { clock, useTick } from '@/lib/clock';
import { TokenText } from '@/components/token-text';
import { UsageMeter } from '@/components/usage-meter';
import { tokenFor } from '@/lib/tokens';
import { mentionRows } from '@/lib/conn-mentions';
import { cn } from '@/lib/utils';
import { branchNameError } from '../../../shared/branch-name';
import { useProject, shortPath } from '../useProject';
import { fromBlob, fromPaths, sizeLabel, toAttachments } from '@/lib/attachments';
import { runCommand } from '../../app.js';
import { providerLabel, teammateById } from '../shell/teammates-store.js';
import { getSkillsVersion, givenTo, openSkills, startSkills, subscribeSkills } from '../shell/skills-store.js';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { splitTeamMessage } from '../../../shared/team-message.js';
import { splitRoutine } from '../../../shared/routine.js';

// How freely the agent may act. Shift+Tab walks this list. The same four apply
// to every agent; main/modes.js is what enforces them.
export const MODES = [
  ['plan', 'Plan', 'Look and read. Does not edit, run a command, or change the page'],
  ['ask', 'Ask', 'Asks before an edit, a command, or a page change'],
  ['auto', 'Auto', 'Edits, ordinary commands, and the preview run. Stops a few known-risky commands, not a sandbox'],
  ['bypass', 'Full bypass', 'Nothing asks. Nothing is checked'],
];

const MODE_LABEL = Object.fromEntries(MODES.map(([v, label]) => [v, label]));

const MENU_NOTE = {
  path: '↑↓ to move · ↵ to pick · the badge shows the name, the agent gets the path',
  conn: "↑↓ to move · ↵ to pick · tells the agent you mean Conn's, not its own",
};

const cleanModelName = (m) =>
  (m.displayName || m.value).replace(/\s*\((recommended|default|1M context)\)\s*$/i, '');

const LONG = '[1m]';
const shortOf = (value) => (value?.endsWith(LONG) ? value.slice(0, -LONG.length) : value);

function oncePerModel(rows) {
  const values = new Set(rows.map((m) => m.value));
  return rows.filter((m) =>
    !(m.value.endsWith(LONG) && values.has(shortOf(m.value))) &&
    listedValue(rows, m.value) === m.value);
}

// Both CLIs are in one menu, so the top level is who makes the model rather
// than the models themselves. Thirteen names in a flat list is a wall; two
// names that open on hover is a choice you can read in one glance.
/* Anthropic's branding guidance allows "Claude" as a menu label and does not
   allow "Claude Code" as a name inside someone else's product. These head two
   groups of models, so the vendor name is the accurate word anyway, and it
   reads level with ChatGPT rather than naming one CLI and one company. */
const PROVIDER_LABEL = { claude: 'Claude', cursor: 'Cursor', grok: 'Grok', opencode: 'OpenCode', codex: 'ChatGPT', copilot: 'Copilot' };

const ProviderName = ({ id }) => (
  <span className="flex items-center gap-2">
    <ProviderLogo id={id} />
    {PROVIDER_LABEL[id] || id}
  </span>
);

// Where to get each one, for the row that says it is missing.
const INSTALL = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  cursor: 'curl https://cursor.com/install -fsS | bash',
  grok: 'See https://x.ai/cli',
  opencode: 'npm install -g opencode-ai',
  codex: 'npm install -g @openai/codex',
  copilot: 'npm install -g @github/copilot',
};

/* One row per CLI, installed or not. Models keep the order main sent them in,
   which puts the running CLI first; a CLI with nothing behind it still gets a
   row, locked, so a missing install reads as something to fix rather than as a
   provider Conn never supported. */
const hiddenFromMenu = (m, settings, current) => m.value !== current && isHidden(m, settings);

function byProvider(models, providers, settings, current) {
  const out = [];
  for (const m of models) {
    const id = m.provider || 'claude';
    let last = out[out.length - 1];
    if (last?.id !== id) out.push(last = { id, rows: [], hiddenCount: 0 });
    if (hiddenFromMenu(m, settings, current)) last.hiddenCount += 1;
    else last.rows.push(m);
  }
  for (const p of providers || []) {
    if (out.some((g) => g.id === p.id)) continue;
    out.push({ id: p.id, rows: [], missing: p, locked: !p.installed });
  }
  return out;
}

// No CLI says which of its models are old, so a row is legacy when main flagged
// it or when the same line has a newer version listed: "GPT-5.4" beside
// "GPT-5.5", "Grok 4.6" beside "Grok 4.7", "Opus 4.8" beside "Opus 5.5". The
// line is the name with its version number taken out, so "GPT-5.5 Mini" and
// "Grok 4.7 Fast" are lines of their own. Rows arrive one provider at a time.
const VERSION = /(\d+)(?:\.(\d+))?/;
function lineOf(m) {
  // "GPT-5.6-Terra" and "GPT-6.1 Terra" are one line written two ways.
  const name = cleanModelName(m).toLowerCase().replace(/[\s_-]+/g, ' ');
  const v = VERSION.exec(name);
  if (!v) return null;
  return { key: name.replace(VERSION, '#'), version: [Number(v[1]), Number(v[2] || 0)] };
}
const SAYS_OLD = /^(legacy|older|previous|deprecated)\b/i;
const older = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

function splitLegacy(rows) {
  const newest = {};
  for (const m of rows) {
    const l = lineOf(m);
    if (l && !m.legacy && (!newest[l.key] || older(newest[l.key], l.version))) newest[l.key] = l.version;
  }
  const isLegacy = (m) => {
    // Codex says so itself: "Legacy coding model", "Older balanced model".
    if (m.legacy || SAYS_OLD.test(m.blurb || '')) return true;
    const l = lineOf(m);
    return !!l && !!newest[l.key] && older(l.version, newest[l.key]);
  };
  return { latest: rows.filter((m) => !isLegacy(m)), legacy: rows.filter(isLegacy) };
}

const SectionLabel = ({ children }) => (
  <DropdownMenuLabel className="px-2 pt-1.5 pb-1 font-medium text-[10px] text-muted-foreground uppercase tracking-wider">
    {children}
  </DropdownMenuLabel>
);

// `flat` lists older models under their own heading instead of behind one more
// submenu, for a list that is itself already a submenu.
// A pick is the row's CLI and its name together: two CLIs can list the same
// name. `currentProvider` keeps the tick on the CLI the chat is on.
function ModelItems({ rows, current, currentProvider, onPick, flat = false }) {
  const all = new Set(rows.map((m) => m.value));
  const long = current?.endsWith(LONG);
  const pick = (m) => onPick(long && all.has(m.value + LONG) ? m.value + LONG : m.value, m.provider);
  const { latest, legacy } = splitLegacy(oncePerModel(rows));
  const selected = (m) => m.value === shortOf(current) && (!currentProvider || !m.provider || m.provider === currentProvider);
  const item = (m) => (
    <DropdownMenuItem
      key={m.value}
      onSelect={() => pick(m)}
      title={m.blurb || undefined}
      className={cn('items-start gap-2 py-1.5', selected(m) && 'bg-accent/50')}>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className={cn('truncate', selected(m) && 'font-medium')}>{cleanModelName(m)}</span>
        {m.blurb && <span className="truncate text-[11px] text-muted-foreground leading-tight">{m.blurb}</span>}
      </div>
      {selected(m) && <CheckIcon className="mt-0.5 size-3.5 shrink-0" />}
    </DropdownMenuItem>
  );
  // The current model stays in sight even when it is an old one.
  const legacyOpen = legacy.some(selected);
  return (
    <>
      {legacy.length > 0 && <SectionLabel>Latest</SectionLabel>}
      {latest.map(item)}
      {legacy.length > 0 && (
        <>
          <DropdownMenuSeparator />
          {legacyOpen || flat ? (
            <>
              <SectionLabel>Legacy</SectionLabel>
              {legacy.map(item)}
            </>
          ) : (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="[&>svg:last-child]:ml-0">
                Legacy Models
                <span className="ml-auto pl-4 text-muted-foreground text-xs">{legacy.length}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-72 max-w-none">
                <SectionLabel>Older versions</SectionLabel>
                {legacy.map(item)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        </>
      )}
    </>
  );
}

// A row of buttons inside the menu: one click sets it and the menu stays open,
// so model, effort and window can be set in a single visit.
function Segmented({ label, value, options, onChange, hint }) {
  return (
    <div className="px-2 py-1.5" onKeyDown={(e) => e.stopPropagation()}>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="font-medium text-muted-foreground">{label}</span>
        {hint && <span className="truncate pl-3 text-[11px] text-muted-foreground/80">{hint}</span>}
      </div>
      <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-md bg-muted p-0.5">
        {options.map(([v, text, title]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            title={title}
            onClick={() => { if (v !== value) onChange(v); }}
            className={cn(
              'min-w-0 flex-1 rounded-[5px] px-0.5 py-1 text-[11px] transition-colors',
              value === v
                ? 'bg-background font-medium text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

const EFFORT_HINT = {
  low: 'Fastest, least thinking',
  medium: 'Balanced speed and depth',
  high: 'Thinks harder on tricky work',
  xhigh: 'Deeper reasoning, slower',
  max: 'Most thorough, slowest',
};
const EFFORT_SHORT = { medium: 'Med', xhigh: 'XHigh' };

const chooseModels = (id) => window.connChat?.settings(`agent-${id}`);

const EFFORT_LABEL = { xhigh: 'Extra High' };
const effortLabel = (level) => EFFORT_LABEL[level] || level.charAt(0).toUpperCase() + level.slice(1);

// A running claude session names the model it resolved to, such as
// claude-opus-5-5[1m], where the picker lists the alias it was asked for, such
// as opus[1m] shown as Opus 5.5. Matched back by family and version, and by
// the 1M suffix, so the trigger and the tick still name a row of the list.
function listedValue(models, id) {
  if (!id) return id;
  // A custom row is only the name echoed back so the menu can tick it. A real
  // row that resolves to the same model is the better answer for the label.
  if (models.some((m) => m.value === id && !m.custom)) return id;
  const long = id.endsWith(LONG);
  const resolves = models.filter((m) => !m.custom && m.value !== 'default' && m.resolved === shortOf(id));
  const resolved = resolves.find((m) => m.value.endsWith(LONG) === long) || resolves[0];
  if (resolved) return resolved.value;
  const parts = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id);
  if (!parts) return id;
  const [, family, major, minor] = parts;
  const version = minor ? `${major}.${minor}` : major;
  const named = models.filter((m) => {
    const name = (m.displayName || '').toLowerCase();
    return !m.custom && name.startsWith(family) && name.split(/\s+/).includes(version);
  });
  const row = named.find((m) => m.value.endsWith(LONG) === long) || named[0];
  return row ? row.value : id;
}

// The last resort for a Claude id no row claims: claude-opus-5-5[1m] reads as
// Opus 5.5, never as the raw slug.
function prettyModelId(id) {
  const parts = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/.exec(id || '');
  if (!parts) return id;
  const [, family, major, minor] = parts;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`;
}

function ModelPicker({ agent, settings, meta = false }) {
  const current = useMemo(() => listedValue(agent.models, agent.model || (agent.provider === 'claude' ? 'default' : '')), [agent.models, agent.model, agent.provider]);
  const groups = useMemo(
    () => byProvider(agent.models, agent.providers, settings, current),
    [agent.models, agent.providers, settings, current],
  );
  // With one CLI here and one missing there are still two rows, so the nesting
  // stays: flattening would put the models and the locked row side by side.
  const nested = groups.length > 1;
  const forkable = groups.filter((g) => !g.locked && g.rows.length);
  const { on: long, capable } = agent.longContext || {};

  // A model the list has not heard of still has to name itself on the trigger:
  // a proxy routes names no probe here can see, and a chat resumed on one would
  // otherwise leave the button blank.
  const row = agent.models.find((m) => m.value === current && m.provider === agent.provider)
    || agent.models.find((m) => m.value === current);
  const label = [
    row && !row.custom ? cleanModelName(row) : current === 'default' ? 'Default' : prettyModelId(current) || 'Pick a model',
    agent.effort && effortLabel(agent.effort),
    capable && (long ? '1M' : '200K'),
  ].filter(Boolean).join(' · ');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Pill
          title={label}
          aria-label={label}
          className={cn(
            'shrink text-fg-2 hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg',
            meta ? 'h-6 rounded-md px-1.5 text-[11px]' : 'ml-auto rounded-full px-2.5 text-xs',
          )}>
          <ProviderLogo id={row?.provider || agent.provider} />
          <span data-fold="3" className="min-w-0 truncate">{label}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 opacity-60" />
        </Pill>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 max-w-none">
        {/* One CLI installed means one submenu, and a submenu you have to open
            to reach the only thing inside it is a click charged for nothing. */}
        {groups.map((g) => {
          if (g.locked) {
            return (
              <DropdownMenuItem
                key={g.id}
                disabled
                // A disabled row cannot open anything, so the reason has to be
                // readable without hovering as well as in the tooltip.
                title={`${g.missing?.message || 'Not found on your PATH.'} Install it with: ${INSTALL[g.id] || ''}`}
                className="justify-between gap-6">
                <ProviderName id={g.id} />
                <span className="text-muted-foreground text-xs">Not Installed</span>
              </DropdownMenuItem>
            );
          }
          if (!g.rows.length && g.hiddenCount) {
            return (
              <DropdownMenuItem key={g.id} onSelect={() => chooseModels(g.id)} className="justify-between gap-6">
                <ProviderName id={g.id} />
                <span className="text-muted-foreground text-xs">All Hidden</span>
              </DropdownMenuItem>
            );
          }
          if (!g.rows.length) {
            return (
              <DropdownMenuItem
                key={g.id}
                disabled
                title={g.missing?.message || 'Installed, but not logged in.'}
                className="justify-between gap-6">
                <ProviderName id={g.id} />
                <span className="text-muted-foreground text-xs">Not Logged In</span>
              </DropdownMenuItem>
            );
          }
          if (!nested) {
            return <ModelItems key={g.id} rows={g.rows} current={current} currentProvider={agent.provider} onPick={agent.changeModel} />;
          }
          return (
            <DropdownMenuSub key={g.id}>
              <DropdownMenuSubTrigger><ProviderName id={g.id} /></DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-72 max-w-none">
                <ModelItems rows={g.rows} current={current} currentProvider={agent.provider} onPick={agent.changeModel} />
                {VISIBILITY[g.id] && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => chooseModels(g.id)} className="justify-between gap-6">
                      Choose Models…
                      {g.hiddenCount > 0 && <span className="text-muted-foreground text-xs">{g.hiddenCount} Hidden</span>}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          );
        })}
        {/* Picking a model above moves this chat. Forking leaves it where it is
            and carries the conversation into a new chat instead. */}
        {agent.items.length > 0 && forkable.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2">
                <GitForkIcon className="size-3.5" />
                Fork to a New Chat
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-[min(var(--radix-dropdown-menu-content-available-height),32rem)] w-72 max-w-none overflow-y-auto">
                {/* One level, every CLI under its own heading: a submenu inside
                    this one opened over the main menu, and the pointer's way
                    to it crossed rows that closed it. */}
                {forkable.map((g, i) => (
                  <div key={g.id}>
                    {i > 0 && <DropdownMenuSeparator />}
                    {nested && <SectionLabel><ProviderName id={g.id} /></SectionLabel>}
                    <ModelItems rows={g.rows} current="" onPick={agent.forkTo} flat />
                  </div>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}
        <DropdownMenuSeparator />
        {agent.efforts?.length > 0 && (
          <Segmented
            label="Effort"
            value={agent.effort || 'default'}
            hint={agent.effort ? EFFORT_HINT[agent.effort] : 'Model decides'}
            onChange={(v) => agent.changeEffort(v === 'default' ? '' : v)}
            options={[
              ['default', 'Auto', 'Let the model pick'],
              ...agent.efforts.map((l) => [l, EFFORT_SHORT[l] || effortLabel(l), EFFORT_HINT[l] || effortLabel(l)]),
            ]} />
        )}
        {capable && (
          <Segmented
            label="Context Window"
            value={long ? '1M' : '200K'}
            hint={long ? 'Long sessions, large codebases' : 'Standard'}
            onChange={(v) => agent.changeLongContext(v === '1M')}
            options={[['200K', '200K', '200K tokens'], ['1M', '1M', '1 million tokens']]} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Colour says how much the agent may do unasked, so Plan and Full bypass no
// longer look alike, and neither borrows the send button's solid black.
const MODE_TONE = {
  plan: 'text-info hover:bg-info/10 hover:text-info',
  ask: 'text-fg-2',
  auto: 'text-needs hover:bg-needs/10 hover:text-needs',
  bypass: 'bg-failed/10 text-failed hover:bg-failed/15 hover:text-failed',
};
const MODE_ICON = { plan: EyeIcon, ask: HandIcon, auto: ZapIcon, bypass: ShieldOffIcon };

function ModeIcon({ mode, className }) {
  const Icon = MODE_ICON[mode];
  return Icon ? <Icon className={className} /> : null;
}

function ModeMenu({ agent, meta = false }) {
  const label = MODE_LABEL[agent.mode] || agent.mode;
  const chord = currentKey('cycleMode');
  const name = chord ? `${label} mode (${formatChord(chord)})` : `${label} mode`;
  const note = MODES.find(([v]) => v === agent.mode)?.[2];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className={cn(
            'min-w-0 shrink gap-1.5 font-normal shadow-none hover:bg-hover',
            meta ? 'h-6 rounded-md px-1.5 text-[11px]' : 'h-7 rounded-full px-2.5',
            MODE_TONE[agent.mode],
          )}
          aria-label={name}
          title={note ? `${name}. ${note}` : name}>
          <ModeIcon mode={agent.mode} className="size-3.5 shrink-0" />
          <span data-fold="2" className="min-w-0 truncate">{label}</span>
          {chord && <span data-fold="1" className="font-mono text-[10px] opacity-60">{formatChord(chord, { compact: true })}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {MODES.map(([value, label, note]) => (
          <DropdownMenuItem
            key={value}
            onSelect={() => { if (value !== agent.mode) agent.changeMode(value); }}
            className="items-start">
            <ModeIcon mode={value} className="mt-0.5 size-3.5 text-muted-foreground" />
            <span className="flex min-w-0 flex-col">
              <span>{label}</span>
              <span className="text-muted-foreground text-xs">{note}</span>
            </span>
            {value === agent.mode && <CheckIcon className="mt-0.5 ml-auto size-3.5" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* A squeezed toolbar gives up words rather than cut one in half. Each word that
   can go wears data-fold, the order it goes in: the Shift+Tab hint, then the
   mode's name, then the model's. The icons stay, and the titles keep the full
   names. The model's name changes with the model, the effort and the window, so
   no fixed width says when it stops fitting. Each fold is tried in turn instead,
   and the first one with nothing cut stays. Floating over a page, the box is
   kept to icons whatever the room. */
const isCut = (bar) => bar.scrollWidth > bar.clientWidth
  || [...bar.querySelectorAll('[data-fold]')].some((el) => !el.hidden && el.scrollWidth > el.clientWidth);

function useFold(ref, iconsOnly) {
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return undefined;
    const fit = () => {
      const words = [...bar.querySelectorAll('[data-fold]')].sort((a, b) => a.dataset.fold - b.dataset.fold);
      for (const el of words) el.hidden = iconsOnly;
      if (iconsOnly) return;
      for (const el of words) {
        if (!isCut(bar)) return;
        el.hidden = true;
      }
    };
    fit();
    // Room changes with the pane, and words change with the mode and the model.
    // The bar's own window measures it: floating over a page, the bar is in
    // another document, and an observer from this one never hears it change.
    const room = new bar.ownerDocument.defaultView.ResizeObserver(fit);
    room.observe(bar);
    const words = new MutationObserver(fit);
    words.observe(bar, { childList: true, characterData: true, subtree: true });
    return () => { room.disconnect(); words.disconnect(); };
  }, [ref, iconsOnly]);
}

const MIC_BUTTON = 'shrink-0 rounded-full text-muted-foreground';

// A click would move focus out of the chat box, and the words would then land
// at the end instead of at the caret. Keeping the mouse-down from focusing
// the button leaves the selection where it was.

// Dictation into this box. type="button" throughout, because it sits inside
// the form and must never send it. The level ring is written straight to the
// DOM on each frame so the meter never re-renders React.
function MicButton({ dictation }) {
  const { view, toggle, level } = dictation;
  const listening = view.kind === 'listening';
  const ring = useRef(null);
  useTick(listening);

  useEffect(() => {
    if (!listening) return undefined;
    let frame = requestAnimationFrame(function draw() {
      if (ring.current) ring.current.style.opacity = String(0.25 + level() * 0.75);
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [listening, level]);

  const chord = formatChord(currentKey('dictate'));
  const hint = chord ? ` (${chord})` : '';

  switch (view.kind) {
    case 'unavailable':
      return (
        <Button type="button" variant="ghost" size="icon" disabled className={MIC_BUTTON}
          onMouseDown={(e) => e.preventDefault()}
          title={`${view.reason} Set it up in Settings › Chat.`}>
          <MicOffIcon className="size-4" />
        </Button>
      );
    case 'idle':
      return (
        <Button type="button" variant="ghost" size="icon" onClick={toggle} onMouseDown={(e) => e.preventDefault()} className={MIC_BUTTON} title={`Dictate${hint}`}>
          <MicIcon className="size-4" />
        </Button>
      );
    case 'requesting':
      return (
        <Button type="button" variant="ghost" size="icon" onClick={toggle} onMouseDown={(e) => e.preventDefault()} className={MIC_BUTTON} title="Opening the microphone…">
          <MicIcon className="size-4 animate-pulse" />
        </Button>
      );
    case 'listening':
      return (
        <Button
          type="button"
          size="xs"
          onClick={toggle}
          onMouseDown={(e) => e.preventDefault()}
          title={`Stop and write it into the box${hint}. Escape throws it away.`}
          className="h-9 shrink-0 gap-1.5 rounded-full bg-failed px-3 font-mono text-white text-xs tabular-nums hover:bg-failed/90">
          <span ref={ring} className="size-2 rounded-full bg-white" />
          {clock(Date.now() - view.startedAt)}
        </Button>
      );
    case 'transcribing':
      return (
        <Button type="button" variant="ghost" size="icon" disabled className={MIC_BUTTON} onMouseDown={(e) => e.preventDefault()} title="Transcribing…">
          <LoaderCircleIcon className="size-4 animate-spin" />
        </Button>
      );
    case 'failed':
      return (
        <Button type="button" variant="ghost" size="icon" onClick={toggle} onMouseDown={(e) => e.preventDefault()} className={cn(MIC_BUTTON, 'text-destructive')}
          title={`${view.reason} Click to try again.`}>
          <MicIcon className="size-4" />
        </Button>
      );
    default:
      throw new Error(`MicButton: unknown dictation state ${view.kind}`);
  }
}

const BRANCH_ROW = 'flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[12px] hover:bg-accent disabled:pointer-events-none disabled:opacity-50';

/* The branch under the composer. Search switches to one that exists. Create
   Branch always asks for the name, even when the search box is empty, and the
   name is refused for the same reasons git would refuse it. */
function BranchPicker({ dir, branch }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState('');
  const search = useRef(null);
  const nameBox = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    setError('');
    let alive = true;
    window.conn.project.branches(dir).then((r) => { if (alive) setList(r?.branches || []); }).catch(() => {});
    return () => { alive = false; };
  }, [open, dir]);

  const q = query.trim().toLowerCase();
  const shown = list.filter((item) => item.toLowerCase().includes(q));
  const typed = query.trim();
  const draft = name.trim();
  const formatError = draft ? branchNameError(draft) : null;
  const exists = !!draft && list.includes(draft);
  const nameProblem = formatError || (exists ? 'A branch named that already exists.' : '');

  // `where` is 'worktree' to cut the branch into its own folder and open that
  // folder, leaving this one on the branch it is on.
  const run = async (next, create, where) => {
    setBusy(true);
    setError('');
    setCreateError('');
    const res = await (where === 'worktree'
      ? window.conn.project.worktree(dir, next)
      : window.conn.project.checkout(dir, next, create)).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      setOpen(false);
      setCreating(false);
      // The whole point of the worktree is that the next message runs there.
      if (where === 'worktree' && res.dir) {
        window.connChat?.newChat(res.dir);
        requestAnimationFrame(() => window.connChat?.focusComposer?.());
      }
    } else if (create) setCreateError(res?.error || 'Could not create that branch.');
    else setError(res?.error || 'Could not switch branch.');
  };

  const askCreate = () => {
    setName(typed);
    setCreateError('');
    setCreating(true);
    setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (busy) return;
    if (list.includes(typed)) run(typed, false);
    else if (shown.length === 1) run(shown[0], false);
    else askCreate();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Pill className="h-6 px-1.5 text-[11px]" title={`${branch}. Search, switch, or create a branch.`}>
          <GitBranchIcon className="size-3 shrink-0" />
          <span className="max-w-[16ch] truncate">{branch}</span>
          <ChevronDownIcon className="size-3 shrink-0 opacity-60" />
        </Pill>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="w-64 gap-0 p-0"
        onOpenAutoFocus={(e) => { e.preventDefault(); search.current?.focus(); }}>
        <div className="flex items-center gap-2 border-b px-2.5">
          <SearchIcon className="size-3 shrink-0 text-muted-foreground" />
          <input
            ref={search}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setError(''); }}
            onKeyDown={onKeyDown}
            placeholder="Search branches..."
            className="h-8 w-full bg-transparent text-[12px] outline-none placeholder:text-muted-foreground" />
        </div>
        <div className="max-h-64 overflow-y-auto p-1">
          {shown.map((name) => (
            <button key={name} type="button" className={BRANCH_ROW} disabled={busy} onClick={() => run(name, false)}>
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {name === branch && <CheckIcon className="size-3 shrink-0 text-muted-foreground" />}
            </button>
          ))}
          {!shown.length && <p className="px-2 py-1.5 text-muted-foreground text-xs">No branches match.</p>}
        </div>
        <div className="border-t p-1">
          <button type="button" className={BRANCH_ROW} disabled={busy} onClick={askCreate}>
            <PlusIcon className="size-3 shrink-0" />
            Create Branch
          </button>
        </div>
        {error && <p className="px-2.5 pb-2 text-destructive text-xs">{error}</p>}
      </PopoverContent>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent
          showCloseButton={false}
          className="gap-0 p-0 sm:max-w-md"
          onOpenAutoFocus={(e) => { e.preventDefault(); nameBox.current?.focus(); }}>
          <div className="flex flex-col gap-1 px-4 pt-4 pb-3">
            <DialogTitle className="text-sm font-medium">Create Branch</DialogTitle>
            <DialogDescription>Create a branch from {branch}</DialogDescription>
          </div>
          <form
            className="px-4 pb-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && draft && !nameProblem) run(draft, true);
            }}>
            <Input
              ref={nameBox}
              value={name}
              placeholder="Branch name"
              aria-invalid={!!nameProblem}
              onChange={(e) => { setName(e.target.value); setCreateError(''); }} />
            {(nameProblem || createError) && (
              <p className="mt-1.5 text-destructive text-xs">{nameProblem || createError}</p>
            )}
          </form>
          <div className="flex items-center justify-between border-t px-3 py-2.5">
            <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)}>
              Cancel
              <span className="text-muted-foreground text-xs">Esc</span>
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                title="Make the branch in its own folder and open it, so a chat there does not touch this one"
                disabled={busy || !draft || !!nameProblem}
                onClick={() => run(draft, true, 'worktree')}>
                Open in worktree
              </Button>
              <Button type="button" size="sm" disabled={busy || !draft || !!nameProblem} onClick={() => run(draft, true)}>
                Confirm
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Popover>
  );
}

function Pill({ className, children, ...props }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className={cn('h-7 min-w-0 gap-1.5 font-normal text-muted-foreground', className)}
      {...props}>
      {children}
    </Button>
  );
}

// One chip per attached thing. A picture shows itself, because a filename is a
// poor way to notice you attached the wrong screenshot, and the whole chip
// opens the full-size preview for the same reason.
function Attachment({ item, onOpen, onRemove }) {
  const remove = (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      onClick={onRemove}
      title="Remove"
      className="size-4 text-muted-foreground">
      <XIcon className="size-3" />
    </Button>
  );

  // The chip body, not the chip, is the button: the remove control sits beside
  // it rather than inside it. The padding has to be cleared for the icon case
  // too, or a chip with a file icon in it gains inset the thumbnail cannot sit
  // flush against.
  const open = (className, children, title) => (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={onOpen}
      title={title}
      className={cn(
        'h-auto min-w-0 justify-start gap-1.5 p-0 font-normal has-[>svg]:p-0',
        className,
      )}>
      {children}
    </Button>
  );

  if (item.kind === 'image') {
    return (
      <span className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-secondary/60 py-0 pr-2 pl-0 text-xs">
        {open(
          'h-8',
          <>
            <img src={item.preview} alt="" className="size-8 rounded-l-md border-border border-r object-cover" />
            <span className="max-w-[16ch] truncate">{item.name}</span>
          </>,
          `${item.name} · ${item.width}×${item.height} · ${sizeLabel(item.size)} · click to see it`,
        )}
        {remove}
      </span>
    );
  }

  if (item.kind === 'error') {
    return (
      <Badge variant="secondary" className="gap-1 font-normal text-destructive">
        {open('', <>{item.name}: {item.error}</>, 'Click for the details')}
        {remove}
      </Badge>
    );
  }

  // Mirrors the selection on the board, so letting go of the chip lets go of
  // the frames too rather than leaving the two out of step.
  if (item.kind === 'frames') {
    const names = item.frames.map((f) => f.name);
    return (
      <Badge variant="secondary" className="gap-1 font-normal">
        <PaletteIcon className="size-3 opacity-70" />
        <span className="max-w-[24ch] truncate" title={`The agent changes only ${names.join(', ')}`}>
          {names.length === 1 ? names[0] : `${names.length} frames`}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => window.connChat?.deselectFrames()}
          title="Deselect"
          className="size-4 text-muted-foreground">
          <XIcon className="size-3" />
        </Button>
      </Badge>
    );
  }

  if (item.kind === 'file') {
    return (
      <Badge variant="secondary" className="gap-1 font-normal">
        {open(
          '',
          <>
            <FileIcon className="size-3 opacity-70" />
            <span className="max-w-[22ch] truncate">{item.name}</span>
            <span className="text-muted-foreground">{sizeLabel(item.size)}</span>
          </>,
          item.note ? `${item.path} — ${item.note}` : `${item.path} · click for the details`,
        )}
        {remove}
      </Badge>
    );
  }

  const { hit } = item;
  return (
    <Badge variant="secondary" className="gap-1 font-normal">
      {open(
        'min-w-0',
        <>
          <span className="shrink-0">
            {hit.role === 'generic' ? hit.tag : hit.role} {(hit.name || hit.text || '').slice(0, 28)}
          </span>
          {/* Your own words about the thing, on the chip, so the message you
              are about to send says what you meant without opening anything. */}
          {item.note && <span className="min-w-0 truncate text-muted-foreground">— {item.note}</span>}
        </>,
        hit.area
          ? (item.note ? `area ${hit.name} — ${item.note}` : 'Click for the box and what is inside it')
          : (item.note ? `${hit.css} — ${item.note}` : 'Click for the selector and the box it was in'),
      )}
      {remove}
    </Badge>
  );
}

const nextOf = (queued) => queued.find((m) => !m.held);

const sentPrompts = (items) => items.filter((it) => it.kind === 'user' && it.text?.trim()).map((it) => it.text);

const NOT_BROWSING = { shown: null, saved: '' };

function queueStateOf(agent) {
  const head = nextOf(agent.queued);
  if (!head) return agent.queued.length ? 'held' : 'empty';
  if (head.editing) return 'editing';
  if (!agent.busy) return 'sending';
  return head.now ? 'stopping' : 'waiting';
}

const QUEUE_NOTE = {
  empty: '',
  held: 'held after Stop',
  editing: 'sends when you save',
  sending: 'sending…',
  stopping: 'stopping this turn to send it',
  waiting: 'sends after this turn',
};

// Only what is in the box is sent or parked, so the hint speaks for an empty one.
function placeholderFor(agent, state) {
  // A teammate's chat is addressed to the teammate, the way a messenger's box is.
  const tm = teammateById(agent.teammate);
  if (!agent.busy && tm) return `Message ${tm.name}`;
  if (!agent.busy) return agent.folderless ? 'Ask anything' : 'Plan, build, or ask about this project';
  switch (state) {
    case 'waiting': return 'Working. Enter sends the queued message now';
    case 'stopping': return 'Stopping. The queued message goes next';
    case 'empty':
    case 'held':
    case 'editing':
    case 'sending': return 'Working. Enter adds this to the queue';
    default: throw new Error(`unknown queue state: ${state}`);
  }
}

// One parked message. The row is the edit control: the text opens into the
// same box the composer types in, so a token stays a token. Enter writes it
// back, Escape puts the row back as it was.
function QueuedItem({ item, index, onEdit, onDrop, onSendNow, onSendNext }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const input = useRef(null);
  const editingRef = useRef(false);
  const images = item.images || [];

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  useEffect(() => () => {
    if (editingRef.current) onEdit(item.id, { editing: false });
  }, [onEdit, item.id]);

  const start = () => {
    editingRef.current = true;
    setDraft(item.text);
    setEditing(true);
    onEdit(item.id, { editing: true });
  };

  const save = () => {
    editingRef.current = false;
    onEdit(item.id, { text: draft, editing: false });
    setEditing(false);
  };

  const cancel = () => {
    editingRef.current = false;
    onEdit(item.id, { editing: false });
    setEditing(false);
  };

  /* A teammate's message or reply waiting its turn: who it is from, then what
     they sent. It can be taken out like any queued message, but not edited:
     they are not the person's words. */
  if (item.team) {
    const from = teammateById(item.team.teammate);
    const said = splitTeamMessage(item.text).text;
    return (
      <div data-queued-team={item.team.id} className="flex items-center gap-2 rounded-md border border-border border-dashed px-2.5 py-1.5">
        <span className="font-mono text-muted-foreground text-[10px]">{index + 1}</span>
        <span data-slot="queued-from" className="inline-flex h-[18px] max-w-[40%] shrink-0 items-center gap-1 rounded-full border border-line bg-raised pr-1.5 pl-0.5 text-[11px] text-fg-2">
          {from ? <TeammateAvatar teammate={from} size={14} /> : null}
          <span className="truncate">{item.team.kind === 'reply' ? 'Reply from' : 'From'} {item.team.terminal ? 'a terminal' : item.team.from}</span>
        </span>
        <span className="min-w-0 flex-1 truncate text-xs" title={said}>{said}</span>
        {item.held && (
          <>
            <span className="shrink-0 text-[10px] text-muted-foreground">held</span>
            <Button type="button" variant="ghost" size="xs" aria-label="Send next" title="Send this one next" onClick={onSendNext}>
              Send next
            </Button>
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="Take this message out"
          aria-label="Take this message out"
          onClick={onDrop}
          className="size-4 text-muted-foreground">
          <XIcon className="size-3" />
        </Button>
      </div>
    );
  }

  /* A routine run waiting for the chat to be free: the routine's name and
     its prompt. Taken out, the run is stopped; never edited. */
  if (item.routine) {
    const said = splitRoutine(item.text).text;
    return (
      <div data-queued-routine={item.routine.id} className="flex items-center gap-2 rounded-md border border-border border-dashed px-2.5 py-1.5">
        <span className="font-mono text-muted-foreground text-[10px]">{index + 1}</span>
        <span data-slot="queued-routine" className="inline-flex h-[18px] max-w-[40%] shrink-0 items-center gap-1 rounded-full border border-line bg-raised px-1.5 text-[11px] text-fg-2">
          <RepeatIcon className="size-3" />
          <span className="truncate">Routine · {item.routine.name}</span>
        </span>
        <span className="min-w-0 flex-1 truncate text-xs" title={said}>{said}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="Take this run out"
          aria-label="Take this run out"
          onClick={onDrop}
          className="size-4 text-muted-foreground">
          <XIcon className="size-3" />
        </Button>
      </div>
    );
  }

  if (editing) {
    return (
      <div className="rounded-md border border-border border-dashed px-2.5 py-1.5">
        <div className="mb-1 flex items-center gap-2 text-muted-foreground text-[10px]">
          <span className="font-mono">{index + 1}</span>
          <span>Editing</span>
          {images.length > 0 && (
            <span className="ml-auto">{images.length === 1 ? '1 image attached' : `${images.length} images attached`}</span>
          )}
        </div>
        <TokenInput
          ref={input}
          value={draft}
          onChange={setDraft}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); cancel(); }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
          }}
          placeholder="Edit this message"
          className="min-h-8 px-0 py-0.5 text-[13px]" />
        <div className="mt-1.5 flex justify-end gap-1">
          <Button type="button" variant="ghost" size="xs" onClick={cancel}>Cancel</Button>
          <Button
            type="button"
            size="xs"
            disabled={!draft.trim() && !images.length}
            onClick={save}>
            Save
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 rounded-md border border-border border-dashed px-2.5 py-1.5">
      <span className="font-mono text-muted-foreground text-[10px]">{index + 1}</span>
      <button
        type="button"
        title="Edit this message"
        onClick={start}
        className="flex min-w-0 flex-1 items-center gap-0.5 truncate text-left text-xs">
        <TokenText text={item.text} />
      </button>
      {images.map((img, i) => (
        <img
          key={i}
          alt={img.name || 'attachment'}
          title={img.name}
          className="size-5 shrink-0 rounded-sm object-cover"
          src={`data:${img.media};base64,${img.data}`} />
      ))}
      {item.held && (
        <>
          <span className="shrink-0 text-[10px] text-muted-foreground">held</span>
          <Button type="button" variant="ghost" size="xs" aria-label="Send next" title="Send this one next" onClick={onSendNext}>
            Send next
          </Button>
        </>
      )}
      {onSendNow && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="Send now. Stops this turn"
          aria-label="Send now"
          onClick={onSendNow}
          className="size-4 text-muted-foreground">
          <CornerDownLeftIcon className="size-3" />
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        title="Edit this message"
        onClick={start}
        className="size-4 text-muted-foreground">
        <PencilIcon className="size-3" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        title="Drop this one"
        onClick={onDrop}
        className="size-4 text-muted-foreground">
        <XIcon className="size-3" />
      </Button>
    </div>
  );
}

// What sits above the floating box has the page under it, not the chat.
const FLOAT_CARD = 'rounded-xl border bg-background p-2 shadow-sm';

export function Composer({
  agent, settings, catalog, text, setText, attachments, setAttachments, onNote, onMarks, onSubmit, inputRef: input, dictation,
  onSuggest, float = false, peek = false, peekLive = false, onPeek, messenger = false,
}) {
  const window_ = useProject();
  // The folder this chat runs in, which is the one the message about to be typed
  // will land in. Not always the focused folder: reading a chat from another
  // project leaves the window where it was until you click into it.
  const project = agent.folderless
    ? { dir: agent.project, name: 'No folder' }
    : window_.projects?.find((p) => p.dir === agent.project) || window_;
  const [previewing, setPreviewing] = useState(null);
  // A menu that has been dismissed stays dismissed until the box changes
  // again, so Escape means Escape.
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  // What the box reports is being typed at the caret, and what to offer for it.
  const [pending, setPending] = useState(null);
  const [rows, setRows] = useState([]);
  const box = useRef(null);
  const toolbar = useRef(null);
  // The mode and the model sit under the box, in the meta row, except floating
  // over a page, where there is no meta row and they stay in the box.
  const meta = useRef(null);
  // A draft that no longer fits one line takes the box's full width, with the
  // buttons on a row under it. It stays that way until the draft is cleared,
  // so the box does not jump back and forth as the text gets wider.
  const seat = useRef(null);
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    if (!text) { setStacked(false); return; }
    const el = seat.current?.querySelector('.conn-input');
    if (!stacked && el && (text.includes('\n') || el.scrollHeight > el.clientHeight + 2 || el.scrollHeight > (float ? 46 : 52))) setStacked(true);
  }, [text, stacked, float]);
  useFold(toolbar, float);
  useFold(meta, false);
  const ready = !!text.trim() || attachments.length > 0;

  // Dropping onto the composer is the gesture people try first, so the whole
  // box is the target and it says so while something is over it.
  const [dropping, setDropping] = useState(false);

  const attach = useCallback(async (incoming) => {
    if (!incoming.length) return;
    setAttachments((list) => [...list, ...incoming]);
  }, [setAttachments]);

  const drop = useCallback((id) => {
    setAttachments((list) => list.filter((x) => x.id !== id));
  }, [setAttachments]);

  const pickFiles = useCallback(async () => {
    const res = await window.conn.attach.pick();
    if (res?.canceled) return;
    attach(await toAttachments(res.files || []));
  }, [attach]);

  const onDrop = useCallback(async (e) => {
    e.preventDefault();
    setDropping(false);
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    // A real file has a path and stays on disk. Anything dragged out of a web
    // page arrives as bytes with no file behind it, so it gets written to one.
    const paths = files.map((f) => window.conn.attach.pathFor(f)).filter(Boolean);
    if (paths.length === files.length) return attach(await fromPaths(paths));
    for (const f of files) {
      const path = window.conn.attach.pathFor(f);
      attach(path ? await fromPaths([path]) : await fromBlob(f, f.name));
    }
  }, [attach]);

  const onPaste = useCallback(async (e) => {
    const items = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file');
    if (!items.length) return;
    // Only swallow the paste when it really was a file; a copied screenshot on
    // Linux often carries the text form as well.
    e.preventDefault();
    for (const it of items) {
      const file = it.getAsFile();
      if (!file) continue;
      const path = window.conn.attach.pathFor(file);
      attach(path ? await fromPaths([path]) : await fromBlob(file, file.name || 'pasted image'));
    }
  }, [attach]);

  // The box says what is being typed at the caret, if it is the start of a
  // token: a slash at the head of the message, or an @ or a $ anywhere.
  const kind = pending?.kind ?? null;
  const query = pending?.query ?? '';

  // Skills are already in hand. Files come from the index main keeps for the
  // file search box, so this costs a message rather than a walk of the folder,
  // and the last results stay up while the next ones are on their way instead
  // of the list blinking on every keystroke. A bare @ matches everything,
  // which is no help, so the list waits for a character.
  // A teammate's chat lists the Conn skills it is given first (phase 6);
  // the version, not the list, is the dependency, so the effect runs once
  // per change of the library rather than on every render.
  const skillsVersion = useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useEffect(() => { if (agent.teammate) startSkills(); }, [agent.teammate]);
  useEffect(() => {
    if (kind === 'skill') {
      const conn = agent.teammate ? connSkillRows(givenTo(agent.teammate), query) : [];
      const cli = skillRows(cliSkills(catalog.skills), query);
      if (conn.length && cli.length) cli[0] = { ...cli[0], heading: `${providerLabel(agent.provider)} skills` };
      setRows([...conn, ...cli]);
      return undefined;
    }
    if (kind === 'conn') { setRows(mentionRows(query)); return undefined; }
    if (kind !== 'path' || !query) { setRows([]); return undefined; }
    let live = true;
    const timer = setTimeout(async () => {
      const res = await window.conn.files.search(query).catch(() => null);
      if (live) setRows(fileRows((res?.matches || []).slice(0, 40)));
    }, 80);
    return () => { live = false; clearTimeout(timer); };
  }, [kind, query, catalog.skills, agent.teammate, skillsVersion]);

  const menu = !dismissed && rows.length > 0;
  // The list can shrink on the same keystroke that moves the cursor, one render
  // before the reset below lands, so clamp rather than index past the end.
  const cursor = Math.min(active, rows.length - 1);

  useEffect(() => { setActive(0); }, [kind, query]);
  useEffect(() => { if (!kind) setDismissed(false); }, [kind]);

  // Picking swaps the half-typed name for the badge and leaves the caret after
  // it, ready for whatever the skill takes as an argument.
  const pick = useCallback((item) => {
    if (!item) return;
    input.current?.insert(tokenFor(item.kind, item.raw));
    setDismissed(true);
  }, [input]);

  // Shift+Tab walks the list and wraps. Full bypass sits at the far end, so
  // reaching it from Plan takes six deliberate presses rather than one.
  const cycleMode = useCallback(() => {
    const i = MODES.findIndex(([v]) => v === agent.mode);
    agent.changeMode(MODES[(i + 1) % MODES.length][0]);
  }, [agent]);

  // The chord used to live only in the box's own keydown, so it did nothing
  // until you clicked into the chat. It works from anywhere in the window now,
  // except where Shift+Tab already means something: a text field, the
  // terminal, or a dialog or menu that moves focus backwards with it. The box
  // handles its own presses first and marks them, so none counts twice.
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || !matches(e, 'cycleMode')) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input, textarea, select, [contenteditable="true"], .xterm, [role="dialog"], [role="menu"], [role="listbox"]')) return;
      e.preventDefault();
      cycleMode();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cycleMode]);

  const queueState = queueStateOf(agent);
  const next = nextOf(agent.queued);
  const recall = useRef(NOT_BROWSING);
  useEffect(() => { recall.current = NOT_BROWSING; }, [agent.activeKey]);
  useEffect(() => {
    const { shown } = recall.current;
    if (shown !== null && text !== sentPrompts(agent.items)[shown]) recall.current = NOT_BROWSING;
  }, [text]);

  // A draft the person typed is never swapped out, and an arrow that has a
  // line to move to keeps moving the caret.
  const tryRecallPrompt = useCallback((step) => {
    const prompts = sentPrompts(agent.items);
    const showing = recall.current.shown !== null && text === prompts[recall.current.shown];
    if (!prompts.length || (text && !showing)) return false;
    const { shown, saved } = showing ? recall.current : NOT_BROWSING;
    const caret = input.current?.caret();
    if (caret == null || (step < 0 ? text.slice(0, caret) : text.slice(caret)).includes('\n')) return false;
    if (step > 0 && shown === null) return false;
    const next = shown === null ? prompts.length - 1 : shown + step;
    if (next < 0) return true;
    if (next >= prompts.length) {
      recall.current = NOT_BROWSING;
      input.current.replaceText(saved);
      return true;
    }
    recall.current = { shown: next, saved: shown === null ? text : saved };
    input.current.replaceText(prompts[next]);
    return true;
  }, [agent.items, text, input]);

  const stopChord = formatChord(currentKey('stopTurn'));

  const onKeyDown = useCallback((e) => {
    if (menu) {
      if (e.key === 'ArrowDown') { e.preventDefault(); return setActive((i) => (i + 1) % rows.length); }
      if (e.key === 'ArrowUp') { e.preventDefault(); return setActive((i) => (i - 1 + rows.length) % rows.length); }
      if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); return pick(rows[cursor]); }
      if (e.key === 'Escape') { e.preventDefault(); return setDismissed(true); }
    }
    if (e.key === 'Escape' && dictation.cancel()) { e.preventDefault(); return; }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
      && tryRecallPrompt(e.key === 'ArrowUp' ? -1 : 1)) {
      e.preventDefault();
      return;
    }
    // The words are about to land in this draft, so send waits for them.
    if (matches(e, 'send') && (dictation.view.kind === 'listening' || dictation.view.kind === 'transcribing')) {
      e.preventDefault();
      if (dictation.view.kind === 'listening') dictation.toggle();
      return;
    }
    if (matches(e, 'stopTurn') && agent.busy) { e.preventDefault(); return agent.interrupt(); }
    if (matches(e, 'cycleMode')) { e.preventDefault(); cycleMode(); return; }
    // Tab in an empty box takes the first suggested next step. With words in
    // the box, or nothing suggested, Tab keeps its ordinary meaning.
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !text.trim() && onSuggest?.()) {
      e.preventDefault();
    }
  }, [menu, rows, cursor, pick, cycleMode, tryRecallPrompt, agent.interrupt, agent.busy, dictation, text, onSuggest]);

  const chips = attachments.map((a) => (
    <Attachment
      key={a.id}
      item={a}
      onOpen={() => setPreviewing(a.id)}
      onRemove={() => drop(a.id)} />
  ));

  const attachMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title="Attach a file, or add something from the preview"
          className="rounded-full text-fg-2 hover:bg-hover">
          <PlusIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={pickFiles}>
          <PaperclipIcon className="size-4 text-muted-foreground" />
          Attach files…
          <span className="ml-auto text-muted-foreground text-xs">or drop them here</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => window.pickElement?.()}>
          <CrosshairIcon className="size-4 text-muted-foreground" />
          Point at an element
          <span className="ml-auto font-mono text-muted-foreground text-xs">^⇧E</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => window.conn.browser.action('screenshot', { fullPage: true })}>
          <CameraIcon className="size-4 text-muted-foreground" />
          Screenshot the page
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={agent.folderless} onSelect={() => window.connChat?.design()}>
          <PaletteIcon className="size-4 text-muted-foreground" />
          Design a UI
          <span className="ml-auto font-mono text-muted-foreground text-xs">$canvas</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const modeAndModel = (
    <>
      <ModeMenu agent={agent} meta={!float} />

      {agent.models.length === 0 && agent.driver?.message && (
        // Not installed is the one worth clicking: the Agent tab names
        // what to run, and there is no chat at all until it is there.
        <button
          type="button"
          className="px-1 text-muted-foreground text-xs underline-offset-2 hover:underline"
          title={agent.driver.message}
          onClick={() => window.connChat?.settings('agent')}>
          {agent.driver.installed
            ? 'no models listed'
            : `no ${(agent.providers || []).filter((p) => !p.installed).map((p) => p.id).join(' or ')
              || agent.provider} on your PATH`}
        </button>
      )}

      {/* The picker is always here. An endpoint that will not list its
          models still needs a way to name one, and with no CLI at all
          the menu is the thing that says which ones to install. */}
      <ModelPicker agent={agent} settings={settings} meta={!float} />
    </>
  );

  return (
    // The teammate's colour is set again here because floating over a page the
    // box is in another document, out from under #agent-root.
    <div
      id="composer"
      ref={seat}
      data-stacked={stacked || undefined}
      data-tour={float ? undefined : 'composer'}
      style={tintStyle(teammateById(agent.teammate))}
      className={float ? 'w-full' : 'mx-auto w-full max-w-[792px] flex-none px-4 pb-4'}>
      {/* Finding it by id rather than holding the object means removing an
          attachment while its dialog is up closes the dialog, instead of
          leaving a frozen copy of something that is gone. */}
      <AttachmentPreview
        item={attachments.find((a) => a.id === previewing) || null}
        onNote={onNote}
        onMarks={onMarks}
        onOpenChange={(open) => { if (!open) setPreviewing(null); }} />

      {agent.queued.length > 0 && (
        <div className={cn('mb-2 px-1', float && FLOAT_CARD)}>
          <div className="mb-1 flex items-center gap-2 text-muted-foreground text-xs">
            <span>{agent.queued.length} queued</span>
            <span className="opacity-70">{QUEUE_NOTE[queueState]}</span>
          </div>
          <div className="flex flex-col gap-1">
            {agent.queued.map((m, i) => (
              <QueuedItem
                key={m.id}
                item={m}
                index={i}
                onEdit={agent.editQueued}
                onDrop={() => agent.unqueue(m.id)}
                onSendNext={() => agent.sendNext(m.id)}
                onSendNow={m === next && queueState === 'waiting' ? agent.sendNow : undefined} />
            ))}
          </div>
        </div>
      )}

      {/* The floating box stays one line high, so what it is sending rides
          above it instead of inside. */}
      {float && attachments.length > 0 && <div className={cn('mb-2 flex w-fit max-w-full flex-wrap gap-1.5', FLOAT_CARD)}>{chips}</div>}

      {/* PromptInput puts className on the form, so the box itself is reached
          through its slot. The wrapper is what the mention menu hangs off. */}
      <div
        className="relative"
        ref={box}
        onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); }}
        onDrop={onDrop}>
        {menu && (
          <MentionMenu
            items={rows}
            active={cursor}
            onActive={setActive}
            onPick={pick}
            note={MENU_NOTE[kind]} />
        )}
        {dropping && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[16px] border-2 border-primary/60 border-dashed bg-background/80 text-sm">
            Drop to attach
          </div>
        )}
        <PromptInput
          onSubmit={onSubmit}
          // The box has focus nearly all the time, so its focus state is a
          // firmer border and a lift, not the 3px ring a form field gets.
          className={cn(
            // A floating pill, in the chat and over a page alike: one row,
            // opaque, lifted off whatever is under it. Attachments wrap onto a
            // line of their own above the row.
            '[&_[data-slot=input-group]]:flex-row! [&_[data-slot=input-group]]:flex-wrap [&_[data-slot=input-group]]:items-end',
            // A rounded rectangle on the sheet's own fill, set off by its ring
            // and a small shadow rather than a raised grey.
            '[&_[data-slot=input-group]]:rounded-[14px] [&_[data-slot=input-group]]:border-line [&_[data-slot=input-group]]:bg-sheet!',
            '[&_[data-slot=input-group]]:transition-[border-color]',
            // Floating, the view around the box leaves a few pixels for its
            // shadow, and a wider one would be cut off square.
            float ? '[&_[data-slot=input-group]]:shadow-md' : '[&_[data-slot=input-group]]:shadow-sm',
            '[&_[data-slot=input-group]:has(.conn-input:focus)]:outline-0 [&_[data-slot=input-group]:has(.conn-input:focus)]:border-line-2',
            '[&_[data-slot=input-group]:has([data-slot=input-group-control]:focus-visible)]:ring-0!',
          )}>
          <PromptInputBody>
            {/* Inside the box, above what you are typing: an attachment belongs
                to this message, so it sits in the same container as the text. */}
            {!float && attachments.length > 0 && (
              <PromptInputHeader className="gap-1.5 px-4 pt-3 pb-0">{chips}</PromptInputHeader>
            )}
            {/* The attach menu leads the one row. Floating, the way to peek at
                the chat the page has covered comes first; its dot says the
                agent or a subagent is at work there. */}
            <div className={cn('flex flex-none items-center self-end pl-1.5', float ? 'h-[42px]' : 'h-[48px] pl-2', stacked && 'order-2')}>
              {float && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-pressed={peek}
                  aria-label={peek ? 'Hide the chat' : 'Show the chat'}
                  title={peek ? 'Hide the chat' : 'Show the chat'}
                  onClick={onPeek}
                  className="relative rounded-full text-muted-foreground">
                  {peek ? <PanelTopCloseIcon /> : <PanelTopOpenIcon />}
                  {peekLive && (
                    <span className="absolute top-1 right-1 size-1.5 animate-pulse rounded-full bg-working motion-reduce:animate-none" />
                  )}
                </Button>
              )}
              {attachMenu}
            </div>
            <TokenInput
              ref={input}
              value={text}
              onChange={setText}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onQuery={setPending}
              aria-autocomplete="list"
              aria-expanded={menu}
              aria-controls={menu ? 'composer-mentions' : undefined}
              aria-activedescendant={menu ? `mention-${cursor}` : undefined}
              placeholder={float && !agent.busy && !agent.teammate ? 'Message' : placeholderFor(agent, queueState)}
              // One line until the draft is longer, then it grows up to a
              // limit and scrolls.
              className={cn(
                'min-w-40 flex-1 basis-0 px-1.5 text-[14px] leading-[20px]',
                float ? 'min-h-0 max-h-44 py-[11px]' : 'min-h-0 max-h-60 py-[14px]',
                stacked && 'order-1 basis-full px-4 pb-1',
              )} />
          </PromptInputBody>

          {/* One line of the floating box's input is 42px, and so are the
              ends, so a short draft sits centred and a long one keeps the
              buttons down by the last line. */}
          <PromptInputFooter className={cn('w-auto min-w-0 shrink py-0 pl-0', float ? 'h-[42px] pr-1.5' : 'h-[48px] pr-2', stacked && 'order-3 flex-1')}>
            <PromptInputTools ref={toolbar} className="min-w-0 flex-1 gap-1">

              {float && modeAndModel}
            </PromptInputTools>

            <MicButton dictation={dictation} />

            <PromptInputSubmit
              // A plain arrow until there is something to send, then the brand
              // (or the teammate's colour) fills it. Stop is always filled.
              className={cn(
                float ? 'size-8' : 'size-9',
                'shrink-0 rounded-full transition-colors duration-(--dur-snap) disabled:opacity-100',
                agent.busy || ready
                  ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                  : 'bg-transparent text-fg-3 shadow-none hover:bg-transparent',
              )}
              disabled={!agent.busy && !ready}
              status={agent.busy ? 'streaming' : undefined}
              title={agent.busy ? (stopChord ? `Stop (${stopChord})` : 'Stop') : undefined}
              onClick={agent.busy ? (e) => { e.preventDefault(); agent.interrupt(); } : undefined}>
              {agent.busy ? <SquareIcon className="size-3.5 fill-current" /> : <ArrowUpIcon className="size-4" />}
            </PromptInputSubmit>
          </PromptInputFooter>
        </PromptInput>
      </div>

      {/* The meta row under the box: folder, branch and skills on the left,
          the mode, the model and usage on the right. They belong to the chat,
          which is where the way back from the floating box leads, so floating
          has none. A teammate in the messenger keeps only the mode and model. */}
      {!float && <div className="mt-1.5 flex min-w-0 items-center gap-x-1 px-1 text-[11px] text-muted-foreground">
        {!messenger && <div className="flex min-w-0 shrink items-center gap-x-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Pill className="h-6 max-w-full px-1.5 text-[11px]">
                {agent.folderless ? <MessageSquareIcon className="size-3 shrink-0" /> : <FolderIcon className="size-3 shrink-0" />}
                <span className="truncate">{project.name || 'no folder'}</span>
                <ChevronDownIcon className="size-3 shrink-0 opacity-60" />
              </Pill>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-w-[380px]">
              <DropdownMenuLabel className="font-normal text-muted-foreground text-xs">
                {agent.folderless ? 'This chat has no project folder' : shortPath(project.dir, window_.home)}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => window.conn.project.open({})}>Open folder…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => window.conn.project.open({ newWindow: true })}>
                Open folder in new window…
              </DropdownMenuItem>
              {/* The folders already open here. The label on this menu names the
                  folder the chat runs in, so picking one has to move the chat and
                  not only the window: it used to move the window alone, which left
                  the label naming the folder you had just picked your way out of
                  and the next message running in it. Nothing starts and nothing
                  stops, which is what separates this from opening a folder. */}
              <DropdownMenuSeparator />
              {window_.chats && (
                <DropdownMenuItem onSelect={() => agent.setProject?.(window_.chats)}>
                  <MessageSquareIcon className="size-3.5 text-muted-foreground" />
                  <span className="truncate">No folder</span>
                  {agent.folderless && <CheckIcon className="ml-auto size-3.5 opacity-60" />}
                </DropdownMenuItem>
              )}
              {window_.projects?.filter((p) => !p.own).map((p) => (
                <DropdownMenuItem
                  key={p.dir}
                  onSelect={() => { window.conn.project.focus(p.dir); agent.setProject?.(p.dir); }}>
                  <FolderIcon className="size-3.5 text-muted-foreground" />
                  <span className="truncate">{p.name}</span>
                  {p.dir === project.dir && <CheckIcon className="ml-auto size-3.5 opacity-60" />}
                </DropdownMenuItem>
              ))}
              {window_.recents.length > 0 && <DropdownMenuSeparator />}
              {window_.recents.slice(0, 6).map((r) => (
                <DropdownMenuItem key={r.path} onSelect={() => window.conn.project.open({ dir: r.path })}>
                  <FolderIcon className="size-3.5 text-muted-foreground" />
                  <span className="truncate">{r.name}</span>
                  <span className="ml-auto truncate text-muted-foreground text-xs" dir="rtl">
                    {shortPath(r.path, window_.home)}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {project.branch && <BranchPicker dir={project.dir} branch={project.branch} />}

          <Pill
            className="h-6 px-1.5 text-[11px]"
            // A teammate's chat uses Conn's skills, a project chat the CLI's own,
            // so the button opens the tab this chat actually uses.
            onClick={() => openSkills({ tab: agent.teammate ? 'conn' : 'cli' })}
            // The counts are reference, not something to read every message, so
            // they live in the tooltip and the icon is the way in.
            title={`${catalog.skills.length} skills${catalog.mcp.length ? ` · ${catalog.mcp.length} MCP servers` : ''}. Click to manage them.`}
            aria-label="Skills and MCP servers">
            <PlugZapIcon className="size-3 shrink-0" />
            {catalog.skills.length + catalog.mcp.length > 0 && (
              <span className="tabular-nums">{catalog.skills.length + catalog.mcp.length}</span>
            )}
          </Pill>

        </div>}

        {/* Words fold here, not in the box: the spacer gives up its room
            first, then the hint, the mode's name and the model's. */}
        <div ref={meta} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <span className="min-w-0 flex-1" />
          {modeAndModel}
          {/* A teammate in the messenger keeps its session size off the box
              (phase 6c); the developer view and project chats keep it. */}
          {!messenger && (
            <span className="flex-none">
              <UsageMeter usage={agent.usage} chat={agent.activeKey} />
            </span>
          )}
        </div>
      </div>}

    </div>
  );
}
