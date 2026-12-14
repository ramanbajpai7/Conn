import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  BellIcon, CheckIcon, ChevronRightIcon, CircleAlertIcon, DownloadIcon, ExternalLinkIcon, FolderOpenIcon,
  InfoIcon, KeyboardIcon, LockKeyholeIcon, MessageSquareIcon, MonitorIcon, MonitorCogIcon, MoonIcon, PaletteIcon, PowerIcon,
  RefreshCwIcon, ShieldCheckIcon, SmartphoneIcon, SparklesIcon, SquareTerminalIcon, SunIcon, UsersIcon,
} from 'lucide-react';
import { toQR } from 'toqr';

import { MessageResponse } from '@/components/ai-elements/message';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Field, FieldContent, FieldDescription, FieldGroup, FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Progress } from '@/components/ui/progress';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useTheme } from '@/hooks/use-theme';
import { sizeLabel } from '@/lib/attachments';
import { ACCENTS, accentOf, accentHex } from '../../../shared/accents.js';
import { VISIBILITY } from '@/lib/model-visibility';
import { ProviderLogo } from '@/components/provider-logo';
import { cn } from '@/lib/utils';
import { MODES } from '@/components/composer';
import { KeyboardPage } from '@/components/keyboard-page';
import { PermissionRules } from '@/components/permission-rules';
import { VaultSettings } from '@/components/vault-settings';
import { CHAT_SIZES, runCommand, toast, ZOOM_STEPS } from '../../app.js';
import { resetTours } from '../tours/tour-store.js';
import {
  buildNow, checkDocker, dockerAvailable, getComputersVersion, inventoryNow, loadInventory, removeKey, restartKey, setMode, subscribeComputers, updateImage,
} from '../shell/computers-store.js';
import { DockerHelp, buildLine } from '../shell/computer-screen.jsx';
import {
  bytesLabel as recallBytes, download as recallDownload, getRecallVersion, loadStatus as loadRecallStatus, pauseIndexing as recallPause, recallState,
  startRecall, subscribeRecall,
} from '../shell/recall-store.js';

// The Settings page's nav: what is yours wherever you sit, what belongs to
// this machine, and the agents. The ids are the sections `settings` opens at.
const YOU = [
  ['appearance', 'Appearance', PaletteIcon],
  ['chat', 'Chat', MessageSquareIcon],
  ['keyboard', 'Keyboard', KeyboardIcon],
  ['notifications', 'Notifications', BellIcon],
];
const THIS_COMPUTER = [
  ['terminal', 'Terminal', SquareTerminalIcon],
  ['computer', 'Computer and Docker', MonitorCogIcon],
  ['vault', 'Vault', LockKeyholeIcon],
  ['startup', 'Startup', PowerIcon],
  ['updates', 'Updates', DownloadIcon],
  ['phone', 'Phone', SmartphoneIcon],
];
const AGENTS = [
  ['agent', 'New chats', SparklesIcon],
  ['permissions', 'Permissions', ShieldCheckIcon],
  ['team', 'Teammates', UsersIcon],
];
export const ABOUT = ['about', 'About', InfoIcon];

const THEMES = [
  ['system', 'System', MonitorIcon],
  ['light', 'Light', SunIcon],
  ['dark', 'Dark', MoonIcon],
];

// What each install can actually do with a downloaded file, said plainly rather
// than left for the person to find out.
const HANDOFF = {
  deb: 'Opens in your package installer, which will ask for your password.',
  tree: 'Unpacks over /opt/conn after asking for your password.',
  appimage: 'Lands in Downloads and is made executable. Swap it for the one you run.',
  dmg: 'Opens the disk image. Drag Conn across to replace it.',
  nsis: 'Opens the installer.',
  dev: 'This is a checkout, not an install. Pull and rebuild instead.',
};

function Row({ label, hint, children }) {
  return (
    <Field orientation="horizontal" className="min-h-10 gap-6 py-2.5">
      <FieldContent className="min-w-0 gap-0.5">
        <FieldLabel className="font-medium text-[14px]">{label}</FieldLabel>
        {hint && <FieldDescription className="text-[13px] text-fg-2">{hint}</FieldDescription>}
      </FieldContent>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </Field>
  );
}

// One card group under the page's title: a small label, a line on what the
// group is for when it needs one, and its rows.
function Section({ title, icon, note, children }) {
  return (
    <section className="mb-7">
      <h3 className="mb-2 flex items-center gap-1.5 px-0.5 font-medium text-[12px] text-fg-3">{icon}{title}</h3>
      {note && <p className="-mt-1 mb-2 px-0.5 text-[12px] text-fg-3 leading-relaxed">{note}</p>}
      {children && (
        <FieldGroup className="gap-0 divide-y divide-line rounded-[10px] border border-line bg-sheet px-4">{children}</FieldGroup>
      )}
    </section>
  );
}

function Segmented({ value, options, onChange }) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={value}
      // Pressing the item that is already on hands back an empty string. None of
      // these settings has an off position, so an empty answer is not a change.
      onValueChange={(next) => { if (next) onChange(next); }}>
      {options.map(([v, label, Icon]) => (
        <ToggleGroupItem key={v} value={v}>
          {Icon && <Icon />}
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

const Mono = ({ children, title }) => (
  <span className="truncate font-mono text-[13px] text-muted-foreground" title={title || children}>{children}</span>
);

function Appearance({ settings, set }) {
  const a = settings.appearance;
  // Orange has a light and a dark shade; the swatch shows the one on screen.
  const { resolved } = useTheme();
  const current = accentOf(a.accent).id;

  return (
    <Section title="Look">
      <Row label="Theme" hint="System follows the desktop while the window is open.">
        <Segmented
          value={a.theme}
          options={THEMES}
          onChange={(theme) => set({ appearance: { theme } })} />
      </Row>
      <Row label="Accent" hint="Primary buttons, links and focus rings.">
        <div role="radiogroup" aria-label="Accent" className="flex items-center gap-2">
          {ACCENTS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={current === id}
              aria-label={label}
              title={label}
              onClick={() => set({ appearance: { accent: id } })}
              style={{ '--swatch': accentHex(id, resolved) }}
              className={cn(
                'size-5 rounded-full bg-[var(--swatch)] transition-transform hover:scale-110',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                current === id && 'ring-2 ring-[var(--swatch)] ring-offset-2 ring-offset-card',
              )} />
          ))}
        </div>
      </Row>
      <Row
        label="Interface size"
        hint="Scales the whole shell. The preview keeps the page's own zoom.">
        <Select
          value={String(a.zoom)}
          onValueChange={(z) => set({ appearance: { zoom: Number(z) } })}>
          <SelectTrigger className="min-w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {ZOOM_STEPS.map((z) => (
                <SelectItem key={z} value={String(z)}>{Math.round(z * 100)}%</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      <Row
        label="Fit to window"
        hint="Grows the interface on a big window, up to 125%, on top of the size above.">
        <Switch
          data-slot="appearance-fit-window"
          checked={a.fitWindow === true}
          onCheckedChange={(fitWindow) => set({ appearance: { fitWindow } })} />
      </Row>
    </Section>
  );
}

// A model row that can also take a name nobody offered. Proxies route whatever
// their owner configured, so the list is a suggestion rather than the limit.
function ModelRow({ agent }) {
  const [draft, setDraft] = useState('');
  const custom = agent.models.find((m) => m.value === agent.model && m.provider === agent.provider)?.custom;
  // Each entry is its CLI and its name: two CLIs can list the same name, and a
  // value of the name alone would pick whichever came first.
  const entry = (m) => `${m.provider}\u0000${m.value}`;
  const current = agent.model ? `${agent.provider}\u0000${agent.model}` : '';
  const choose = (v) => {
    const at = v.indexOf('\u0000');
    agent.changeModel(v.slice(at + 1), v.slice(0, at));
  };

  const add = () => {
    const value = draft.trim();
    setDraft('');
    if (value) agent.changeModel(value, agent.provider);
  };

  return (
    <>
      <Row label="Model">
        {agent.models.length === 0
          ? <Mono>{agent.driver?.installed ? 'no models offered' : 'CLI not installed'}</Mono>
          : (
            // An empty value is what Radix reads as "nothing picked yet", so a
            // model this app has not been told about leaves the placeholder up
            // rather than blanking the trigger.
            <Select value={current} onValueChange={choose}>
              <SelectTrigger className="min-w-36">
                <SelectValue placeholder="Pick a model" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {agent.models.map((m) => (
                    <SelectItem key={entry(m)} value={entry(m)}>{m.displayName || m.value}</SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
        {custom && (
          <Button variant="outline" onClick={() => agent.forgetModel(agent.model)}>Forget</Button>
        )}
      </Row>
      {agent.provider === 'claude' && (
        <Row
          label="Another model name"
          hint={agent.driver?.endpoint && agent.driver.endpoint !== 'anthropic'
            ? `${agent.driver.endpoint} decides which names work. Type one it routes.`
            : 'For a name this app has not been told about. It is kept for next time.'}>
          <Input
            value={draft}
            placeholder="e.g. claude-sonnet-4-5"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
            className="w-56" />
          <Button variant="outline" disabled={!draft.trim()} onClick={add}>Use it</Button>
        </Row>
      )}
    </>
  );
}

/* The CLIs the panel can drive. None of them ship with Conn, so for each one
   this is the name, where to get it, how to sign in and update it, and what
   the box on its page should suggest when someone has it somewhere odd. */
export const PROVIDERS = {
  claude: {
    label: 'Claude',
    cli: 'claude',
    install: 'npm install -g @anthropic-ai/claude-code',
    login: ['auth', 'login'],
    // The CLI updates itself whichever way it was installed, so one command
    // covers the npm copy and the one the native installer put down.
    update: 'claude update',
    where: '/usr/local/bin/claude',
    missing: 'Nothing named claude on your PATH. Install it, check that claude --version answers in a terminal, then restart Conn.',
  },
  cursor: {
    label: 'Cursor',
    cli: 'agent',
    install: 'curl https://cursor.com/install -fsS | bash',
    login: ['login'],
    update: 'agent update',
    where: '/usr/local/bin/agent',
    missing: 'Nothing named agent on your PATH. Install the Cursor CLI from cursor.com/cli, run agent login, then restart Conn.',
  },
  grok: {
    label: 'Grok',
    cli: 'grok',
    install: null,
    site: 'https://x.ai/cli',
    login: ['login'],
    update: null,
    where: '/usr/local/bin/grok',
    missing: 'Nothing named grok on your PATH. Install the Grok CLI from x.ai/cli, run grok login, then restart Conn.',
  },
  opencode: {
    label: 'OpenCode',
    cli: 'opencode',
    install: 'curl -fsSL https://opencode.ai/install | bash',
    login: ['auth', 'login'],
    update: 'opencode upgrade',
    where: '/usr/local/bin/opencode',
    missing: 'Nothing named opencode on your PATH. Install it from opencode.ai, run opencode auth login for any provider past the free models, then restart Conn.',
  },
  copilot: {
    label: 'Copilot',
    cli: 'copilot',
    install: 'npm install -g @github/copilot',
    login: ['login'],
    update: 'copilot update',
    where: '/usr/local/bin/copilot',
    missing: 'Nothing named copilot on your PATH. Install it with npm install -g @github/copilot, run copilot login, then restart Conn.',
  },
  codex: {
    label: 'Codex',
    cli: 'codex',
    install: 'npm install -g @openai/codex',
    login: ['login'],
    // codex has a `codex update`, but it only works for the native install
    // and refuses on an npm one, which is how most people have it.
    update: 'npm install -g @openai/codex',
    where: '/usr/local/bin/codex',
    missing: 'Nothing named codex on your PATH. Install it, run codex login once, then restart Conn. If your only copy is the one inside the ChatGPT app, give its full path below.',
  },
};

export const AGENT_SECTIONS = Object.entries(PROVIDERS)
  .map(([id, p]) => [`agent-${id}`, p.label, (props) => <ProviderLogo id={id} {...props} />]);

export const SETTINGS_GROUPS = [
  ['You', YOU],
  ['This computer', THIS_COMPUTER],
  // The CLIs share one entry, drawn by the page: their sections are the tabs
  // on it.
  ['Agents', AGENTS],
];
export const SETTINGS_SECTIONS = [...YOU, ...THIS_COMPUTER, ...AGENTS, ...AGENT_SECTIONS, ABOUT];

// Copying in silence looks like a button that did nothing.
const copy = (text) => {
  navigator.clipboard?.writeText(text);
  toast('Copied', text);
};

const shellQuote = (v) => (/^[\w@%+=:,./-]+$/.test(v) ? v : `'${String(v).replace(/'/g, `'\\''`)}'`);

function Agent({ settings, set, agent }) {
  const provider = PROVIDERS[agent.provider] ? agent.provider : 'claude';
  return (
    <Section title="Starts on" note="What a chat starts on. Changing it here changes the chats already open too. Models, sign-in and updates for each CLI are under Agent CLIs.">
      <Row
        label="Agent"
        hint="Which CLI the panel drives. Chats already open keep the one they started on; the next message starts a new one.">
        <Select value={provider} onValueChange={agent.changeProvider}>
          <SelectTrigger className="min-w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {Object.entries(PROVIDERS).map(([id, v]) => (
                <SelectItem key={id} value={id}><ProviderLogo id={id} />{v.label}</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      <ModelRow agent={agent} />
      <Row label="Permission mode" hint={MODES.find(([v]) => v === settings.agent.mode)?.[2]}>
        <Select value={settings.agent.mode} onValueChange={(mode) => set({ agent: { mode } })}>
          <SelectTrigger className="min-w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {MODES.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
    </Section>
  );
}

/* One CLI, everything about it: whether it is here, which one, signing in,
   updating it, and which of its models the picker lists. The driver knows
   first, since it probes on every launch; the update check is a network call
   someone can switch off, so it only fills in what the driver has not said. */
function AgentPage({ provider, settings, set, agent, updates }) {
  const p = PROVIDERS[provider];
  const state = agent.providers.find((s) => s.id === provider);
  const cli = updates[provider] || {};
  const installed = state ? state.installed : !!cli.running;
  const version = state?.version || cli.running?.version || null;
  const path = state?.path || cli.path || null;
  // 'ready' means the CLI answered, not that Conn knows who is signed in:
  // most CLIs keep that to themselves.
  const account = state?.account
    || (state?.status === 'error'
      ? 'Sign-in needs attention'
      : state?.status === 'ready'
        ? 'Ready'
        : state ? (installed ? 'Could not check' : 'Not installed') : 'Checking…');
  const accountHint = state?.account
    ? `Signed in with ${p.cli}. Credentials stay with that CLI.`
    : state?.status === 'ready'
      ? `The ${p.cli} CLI answers. It does not tell Conn which account it is on; credentials stay with that CLI.`
      : `Conn uses the account stored by ${p.cli}. Credentials stay with that CLI.`;
  const saved = settings[provider]?.binary || '';
  const [draft, setDraft] = useState(saved);
  // Two things move this box: a settings reset, and a path saved elsewhere.
  // Either way a stale path would be written back on the next blur.
  useEffect(() => { setDraft(saved); }, [saved]);

  // The one CLI installed while Conn was already open, and nothing since
  // launch had reason to look again. Opening this page is when someone is
  // most likely checking on exactly that. Quiet: only a driver whose binary
  // actually moved gets re-probed, not every installed CLI on every visit.
  useEffect(() => { agent.recheck?.(false); }, []);

  const inTerminal = (command) => runCommand('runInTerminal', command);
  const updateHint = cli.behind
    ? `You have ${version}. ${p.update ? `Update runs ${p.update} in a terminal.` : `Get it at ${p.site}.`}`
    : cli.latest
      ? `${version} is the latest.`
      : p.update
        ? `Conn has no latest version to compare with. Update runs ${p.update}, which checks for itself.`
        : `Newer releases are at ${p.site}.`;

  const [more, setMore] = useState(false);
  const update = installed && (
    <Row label={cli.behind ? `${cli.latest} is out` : 'Updates'} hint={updateHint}>
      {p.update && (cli.behind || !cli.latest) && (
        <Button variant="outline" onClick={() => inTerminal(p.update)}>
          <SquareTerminalIcon className="size-4" /> Update
        </Button>
      )}
      {!p.update && cli.behind && <Button variant="outline" onClick={() => copy(p.site)}>Copy link</Button>}
    </Row>
  );

  return (
    <>
      {/* What needs doing comes first: installing it, signing in, an update
          that is out. The rest of the plumbing is folded away below. */}
      <Section title="Status">
        {!installed && (
          <Row label="Not installed" hint={p.missing}>
            <Button variant="outline" onClick={() => copy(p.install || p.site)}>{p.install ? 'Copy install command' : 'Copy link'}</Button>
          </Row>
        )}
        {installed && (
          <Row label="Account" hint={accountHint}>
            <Mono>{account}</Mono>
            <Button variant="outline" title={`Runs ${p.cli} ${p.login.join(' ')} in a terminal`} onClick={() => inTerminal([path || p.cli, ...p.login].map(shellQuote).join(' '))}>
              <SquareTerminalIcon className="size-4" /> Sign in
            </Button>
          </Row>
        )}
        {cli.behind && update}
      </Section>

      {provider === 'opencode' && <OpenRouter installed={installed} install={p.install} />}
      <ModelList provider={provider} settings={settings} set={set} agent={agent} installed={installed} />

      <section className="mb-7" data-slot="cli-install">
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((v) => !v)}
          className="mb-2 flex items-center gap-1 rounded px-0.5 font-medium text-[12px] text-fg-3 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
          <ChevronRightIcon className={cn('size-3.5 transition-transform', more && 'rotate-90')} />
          Installation
        </button>
        {more && (
          <FieldGroup className="gap-0 divide-y divide-line rounded-[10px] border border-line bg-sheet px-4">
            {installed && (
              <Row label="Installed" hint={path}>
                <Mono>{version || '—'}</Mono>
              </Row>
            )}
            {!cli.behind && update}
            <Row
              label="Re-check"
              hint="Re-reads your shell's PATH and re-probes every CLI, so one installed or updated while Conn was open shows up here and in the model picker without a restart.">
              <Button variant="outline" disabled={agent.checking} onClick={() => agent.recheck(true)}>
                <RefreshCwIcon className={cn('size-4', agent.checking && 'animate-spin')} />
                {agent.checking ? 'Checking…' : 'Re-check'}
              </Button>
            </Row>
            <Row
              label="Somewhere else"
              hint={`Leave this empty unless ${p.cli} lives where PATH cannot reach it. A full path to the binary.`}>
              <Input
                className="w-72 font-mono text-xs"
                value={draft}
                placeholder={p.where}
                spellCheck={false}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => set({ [provider]: { binary: draft.trim() } })}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
            </Row>
          </FieldGroup>
        )}
      </section>
    </>
  );
}

/* OpenRouter has no CLI of its own here: OpenCode runs its models once it
   has the key, so the key is asked for on OpenCode's page. Saving or
   removing waits for OpenCode to list its models again, which takes a few
   seconds, so the list below is already right when the button comes back. */
function OpenRouter({ installed, install }) {
  const [state, setState] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { window.conn.openrouter.status().then(setState).catch(() => setState({ error: 'Could not open the vault.' })); }, []);

  const act = async (work) => {
    setBusy(true);
    setError(null);
    try {
      const next = await work();
      if (next?.error) setError(next.error);
      else { setState(next); setDraft(''); }
    } finally { setBusy(false); }
  };
  const save = () => act(() => window.conn.openrouter.save(draft));
  const remove = () => act(() => window.conn.openrouter.remove());
  const getKey = () => window.conn.links.openExternal('https://openrouter.ai/keys');

  const note = 'OpenRouter gives you one key for hundreds of models from many companies, and some of them are free to use. Conn runs them through OpenCode.';
  if (!installed) {
    return (
      <Section title="OpenRouter" note={note}>
        <Row label="Install OpenCode first" hint="OpenRouter's models run through OpenCode, which is free and needs no account. Install it, press Re-check above, then add your key here.">
          <Button variant="outline" onClick={() => copy(install)}>Copy install command</Button>
        </Row>
      </Section>
    );
  }

  const locked = state && !state.error && !state.available;
  const hint = state?.saved
    ? 'Saved in your Vault, encrypted on this computer. OpenRouter\'s free models are in the list below and in the model picker.'
    : 'Make a free account at OpenRouter, create a key, and paste it here. It is kept in your Vault, encrypted on this computer.';
  return (
    <Section title="OpenRouter" note={note}>
      <Row label={state?.saved ? 'Key saved' : 'API key'} hint={hint}>
        <Button variant="outline" onClick={getKey}>
          <ExternalLinkIcon className="size-4" /> Get a key
        </Button>
        {state?.saved && <Button variant="outline" disabled={busy} onClick={remove}>Remove</Button>}
      </Row>
      <Row
        label={state?.saved ? 'Replace the key' : 'Paste your key'}
        hint={busy ? 'Saving, and asking OpenCode for its models again…' : 'OpenRouter keys start with sk-or-.'}>
        <Input
          type="password"
          aria-label="OpenRouter API key"
          className="w-64 font-mono text-xs"
          value={draft}
          placeholder="sk-or-…"
          spellCheck={false}
          autoComplete="off"
          disabled={busy || locked || !state}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && draft.trim()) save(); }} />
        <Button disabled={busy || locked || !draft.trim()} onClick={save}>
          {busy && <RefreshCwIcon className="size-4 animate-spin" />}
          Save
        </Button>
      </Row>
      {(error || locked || state?.error) && (
        <p data-slot="openrouter-error" className="py-3 text-[13px] text-destructive">
          {error || state?.error || 'Secure storage is unavailable. Unlock or enable your system keyring and reopen Conn to save a key.'}
        </p>
      )}
    </Section>
  );
}

function ModelList({ provider, settings, set, agent, installed }) {
  const [query, setQuery] = useState('');
  const vis = VISIBILITY[provider];
  const { label, cli, login, missing } = PROVIDERS[provider];
  const rows = useMemo(() => {
    // Claude lists a 1M-context copy of some models under the same id. The
    // plain copy names the model.
    const byId = new Map();
    for (const m of agent.models) {
      if (m.provider !== provider) continue;
      const id = vis.id(m);
      if (byId.has(id) && m.value !== id) continue;
      byId.set(id, { id, label: m.displayName || id, free: !!m.free, open: m.open, from: id.includes('/') ? id.split('/')[0] : '' });
    }
    return [...byId.values()];
  }, [agent.models, provider, vis]);

  const q = query.trim().toLowerCase();
  const matching = q ? rows.filter((r) => r.label.toLowerCase().includes(q) || r.id.includes(q)) : rows;
  const groups = useMemo(() => {
    const by = new Map();
    for (const r of matching) by.set(r.from, [...(by.get(r.from) || []), r]);
    return [...by.entries()];
  }, [matching]);
  const show = (some, on) => set(vis.setShown(some, on, settings, rows));
  const shownCount = rows.filter((r) => vis.isShown(r, settings)).length;

  if (!rows.length) {
    return (
      <Section
        title="Models"
        note={installed
          ? `${label} has not listed any models yet. If you are not signed in, run ${cli} ${login.join(' ')}.`
          : `${label} has not listed any models yet. ${missing}`} />
    );
  }

  return (
    <Section
      title="Models"
      note={`Which of ${label}'s models the picker shows. ${shownCount} of ${rows.length} shown. ${vis.note}`}>
      <div className="flex items-center gap-2 py-4">
        <Input
          value={query}
          placeholder={provider === 'opencode' ? 'Filter, e.g. free or openrouter' : 'Filter, e.g. claude or gpt'}
          onChange={(e) => setQuery(e.target.value)}
          className="w-64" />
        <Button variant="outline" className="ml-auto" onClick={() => show(matching, true)}>Show all</Button>
        <Button variant="outline" onClick={() => show(matching, false)}>Hide all</Button>
        {vis.reset && <Button variant="outline" onClick={() => set(vis.reset.patch)}>{vis.reset.label}</Button>}
      </div>
      {groups.map(([from, list]) => (
        <div key={from || 'all'} data-model-group={from || undefined}>
          {/* A CLI that carries several providers' models names each one. */}
          {groups.length > 1 && (
            <div className="flex items-center gap-2 pt-3 pb-1">
              <span className="font-medium text-[12px] text-fg-3">{from || 'Other'}</span>
              <span className="text-[12px] text-fg-3 tabular-nums">{list.filter((r) => vis.isShown(r, settings)).length} of {list.length}</span>
            </div>
          )}
          {list.map((r) => (
            <Row key={r.id} label={groups.length > 1 && from && r.label.startsWith(`${from}/`) ? r.label.slice(from.length + 1) : r.label} hint={r.free ? 'Free' : undefined}>
              <Switch checked={vis.isShown(r, settings)} onCheckedChange={(on) => show([r], on)} />
            </Row>
          ))}
        </div>
      ))}
      {!matching.length && <p className="py-4 text-[13px] text-muted-foreground">Nothing matches.</p>}
    </Section>
  );
}

const DEFAULT_STACK = '"JetBrainsMono Nerd Font Mono", "JetBrainsMono NFM", "FiraCode Nerd Font Mono", ui-monospace, "Cascadia Code", monospace';
const DEFAULT_SANS = '"Inter Variable", ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif';

// Faces worth offering if the machine has them. Listing a font nobody has
// installed gets you a dropdown of choices that all render identically, so
// these are only the candidate sets; what survives detection is the menu.
const MONO = [
  'JetBrains Mono', 'JetBrainsMono Nerd Font Mono', 'Fira Code', 'FiraCode Nerd Font Mono',
  'Cascadia Code', 'Cascadia Mono', 'Source Code Pro', 'IBM Plex Mono', 'Hack', 'Hack Nerd Font Mono',
  'Iosevka', 'Inconsolata', 'Roboto Mono', 'Noto Sans Mono', 'DejaVu Sans Mono', 'Liberation Mono',
  'Ubuntu Mono', 'Ubuntu Sans Mono', 'Menlo', 'Monaco', 'SF Mono', 'Consolas', 'Courier New',
];

// Atkinson Hyperlegible is in here for the same reason the size control is:
// somebody reading a long transcript all day gets to pick the face that is
// easiest on their eyes, not the one that looks best in a screenshot.
const SANS = [
  'Inter', 'Inter Display', 'IBM Plex Sans', 'Source Sans 3', 'Source Sans Pro',
  'Atkinson Hyperlegible', 'Public Sans', 'Work Sans', 'Fira Sans', 'Lato', 'Nunito Sans',
  'Open Sans', 'Roboto', 'Noto Sans', 'Cantarell', 'Ubuntu', 'Ubuntu Sans', 'DejaVu Sans',
  'Liberation Sans', 'Segoe UI', 'SF Pro Text', 'Helvetica Neue', 'Arial',
];

// document.fonts.check answers true for everything in Electron, fake names
// included, so it cannot be used here. Measuring instead does work: a string
// drawn in an installed font comes out a different width from the generic it
// would otherwise fall back to. Three generics, because a font that happens to
// be the machine's default for one of them matches that baseline exactly.
function installed(candidates) {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    const probe = 'mmmmmmmmmmlliWWW0O';
    const width = (font) => { ctx.font = font; return ctx.measureText(probe).width; };
    const bases = ['monospace', 'serif', 'sans-serif'];
    const baseline = Object.fromEntries(bases.map((b) => [b, width(`72px ${b}`)]));
    return candidates.filter((f) => bases.some((b) => width(`72px "${f}", ${b}`) !== baseline[b]));
  } catch {
    return [];
  }
}

// The transcript and the composer, and nothing else in the window. Someone who
// wants bigger chat text does not necessarily want a bigger rail, and the
// terminal already has a size of its own.
function ChatPrefs({ settings, set }) {
  const c = settings.chat;
  const sans = useMemo(() => installed(SANS), []);
  const mono = useMemo(() => installed(MONO), []);
  const known = [DEFAULT_SANS, DEFAULT_STACK,
    ...sans.map((f) => `"${f}", ${DEFAULT_SANS}`), ...mono.map((f) => `"${f}", ${DEFAULT_STACK}`)];
  const custom = known.includes(c.fontFamily) ? null : c.fontFamily;
  return (
    <Section
      title="Text"
      note="The transcript and the composer. The rail, the toolbar and the terminal keep their own sizes.">
      <Row label="Text size" hint="What the body text is drawn at. Everything in the pane scales with it.">
        <Select
          value={String(c.fontSize)}
          onValueChange={(v) => set({ chat: { fontSize: Number(v) } })}>
          <SelectTrigger className="min-w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {CHAT_SIZES.map((n) => (
                <SelectItem key={n} value={String(n)}>{n}px</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      <Row
        label="Font family"
        hint={sans.length
          ? `${sans.length} of these are on this machine. Code and file paths stay monospace either way.`
          : 'No named faces found beyond the system stack. Code and file paths stay monospace either way.'}>
        <Select
          value={custom || c.fontFamily}
          onValueChange={(fontFamily) => set({ chat: { fontFamily } })}>
          <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={DEFAULT_SANS}>Inter (default)</SelectItem>
              {sans.map((f) => (
                <SelectItem key={f} value={`"${f}", ${DEFAULT_SANS}`}>{f}</SelectItem>
              ))}
            </SelectGroup>
            {mono.length > 0 && (
              <SelectGroup>
                <SelectLabel>Monospace</SelectLabel>
                {mono.map((f) => (
                  <SelectItem key={f} value={`"${f}", ${DEFAULT_STACK}`}>{f}</SelectItem>
                ))}
              </SelectGroup>
            )}
            {custom && <SelectItem value={custom}>Custom (from settings.json)</SelectItem>}
          </SelectContent>
        </Select>
      </Row>
    </Section>
  );
}

/* Guided tours (ui/tours). Off, no tour starts on its own; Take a tour in
   the palette and the Conn menu still runs any of them. */
function TourPrefs({ settings, set }) {
  const tours = settings.tours || { off: false, done: {}, skipped: {} };
  const [cleared, setCleared] = useState(false);
  const taken = Object.keys(tours.done).length + Object.keys(tours.skipped).length;
  return (
    <Section title="Guided tours" note="Conn’s guide shows you round a part of the app the first time you reach it.">
      <Row label="Guided tours" hint="Off, tours never start on their own. Take a tour, in the palette and the Conn menu, still runs any of them.">
        <Switch
          data-slot="tours-on"
          checked={!tours.off}
          onCheckedChange={(on) => set({ tours: { off: !on } })} />
      </Row>
      <Row label="Show all tours again" hint={cleared ? 'Done. Each tour starts again the next time you reach its part of the app.' : 'Each tour starts again the next time you reach its part of the app.'}>
        <Button
          variant="outline"
          size="sm"
          data-slot="tours-reset"
          disabled={!taken}
          onClick={async () => { await resetTours(); setCleared(true); }}>
          Show again
        </Button>
      </Row>
    </Section>
  );
}

/* Teammates messaging each other (teammates phase 3). Off, message_teammate
   is turned away on every path; the budget is how many teammate-to-teammate
   turns the team may start in any hour, replies included. */
function TeamPrefs({ settings, set }) {
  const team = settings.team || { messaging: true, perHour: 30 };
  const [perHour, setPerHour] = useState(String(team.perHour ?? 30));
  useEffect(() => { setPerHour(String(team.perHour ?? 30)); }, [team.perHour]);
  const commit = () => {
    const n = Math.min(200, Math.max(0, Math.round(Number(perHour))));
    const next = Number.isFinite(n) ? n : 30;
    setPerHour(String(next));
    if (next !== team.perHour) set({ team: { perHour: next } });
  };
  return (
    <Section title="Messages between teammates" note="A teammate can hand work to another with message_teammate. Approvals stay with you: each teammate's cards wait in its own chat.">
      <Row
        label="Teammates can message each other"
        hint="Off, every message a teammate tries to send is refused. Stop teammate messages, in the palette, also takes out the ones waiting.">
        <Switch
          data-slot="team-messaging"
          checked={team.messaging !== false}
          onCheckedChange={(messaging) => set({ team: { messaging } })} />
      </Row>
      <Row
        label="Messages per hour"
        hint="Turns one teammate starts for another across the whole team, in any rolling hour. Replies count but always go through.">
        <Input
          type="number"
          min={0}
          max={200}
          value={perHour}
          data-slot="team-per-hour"
          aria-label="Messages per hour"
          onChange={(e) => setPerHour(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          className="w-20 text-right tabular-nums" />
      </Row>
    </Section>
  );
}

/* The messenger and project work (teammates phase 6c). The messenger off,
   a teammate's chat reads as any chat and ask_person is turned away; project
   work off, the work tools are refused and nothing new starts. */
function NumberRow({ label, hint, value, min, max, slot, onCommit }) {
  const [v, setV] = useState(String(value));
  useEffect(() => { setV(String(value)); }, [value]);
  const commit = () => {
    const n = Math.min(max, Math.max(min, Math.round(Number(v))));
    const next = Number.isFinite(n) ? n : value;
    setV(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <Row label={label} hint={hint}>
      <Input
        type="number"
        min={min}
        max={max}
        value={v}
        data-slot={slot}
        aria-label={label}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        className="w-20 text-right tabular-nums" />
    </Row>
  );
}

function WorkPrefs({ settings, set }) {
  const work = settings.work || { on: true, perBot: 2, perHour: 10 };
  const messenger = settings.messenger || { on: true };
  return (
    <Section title="Messenger and project work" note="A teammate's chat reads like a messenger: its answers, the cards it sends you, and the work it hands to projects. Each step it took stays one click away.">
      <Row label="Messenger view" hint="Off, a teammate's chat shows every step as a project chat does, and teammates cannot send you cards.">
        <Switch data-slot="messenger-on" checked={messenger.on !== false} onCheckedChange={(on) => set({ messenger: { on } })} />
      </Row>
      <Row label="Teammates can start project work" hint="Off, a teammate cannot start work in its projects. Work already running carries on until it ends or you stop it.">
        <Switch data-slot="work-on" checked={work.on !== false} onCheckedChange={(on) => set({ work: { on } })} />
      </Row>
      <NumberRow
        label="Running at once, per teammate"
        hint="More than this waits its turn."
        value={work.perBot ?? 2}
        min={1}
        max={4}
        slot="work-per-bot"
        onCommit={(perBot) => set({ work: { perBot } })} />
      <NumberRow
        label="Started per hour, per teammate"
        hint="Follow-ups to work already started do not count."
        value={work.perHour ?? 10}
        min={0}
        max={50}
        slot="work-per-hour"
        onCommit={(perHour) => set({ work: { perHour } })} />
    </Section>
  );
}

/* Teammates' memory (phase 5). Off for everyone: no memory tools, no notes
   sent, no reviews; the lists stay in each Profile. The review cadence is
   counted in finished turns per chat. */
const EVERY = [['3', '3 turns'], ['6', '6 turns'], ['10', '10 turns'], ['20', '20 turns']];
function MemoryPrefs({ settings, set }) {
  const memory = settings.memory || { on: true, every: 6 };
  const every = String(memory.every ?? 6);
  return (
    <Section title="Memory" note="Each teammate keeps short notes across chats, in its own words, and is told them at the start of each new chat. They stay on this computer; the Profile lists them.">
      <Row
        label="Teammates keep notes across chats"
        hint="Off, no teammate saves or is told its notes, and no chat is reviewed. The notes already saved stay in each Profile.">
        <Switch
          data-slot="memory-on"
          checked={memory.on !== false}
          onCheckedChange={(on) => set({ memory: { on } })} />
      </Row>
      <Row
        label="Review chats every"
        hint="After this many finished turns in a chat, the teammate's own agent reads them on its smallest model and saves what is worth keeping. A teammate's Learn from chats switch turns this off for it.">
        <Select value={EVERY.some(([v]) => v === every) ? every : '6'} onValueChange={(v) => set({ memory: { every: Number(v) } })} disabled={memory.on === false}>
          <SelectTrigger data-slot="memory-every" aria-label="Review chats every" className="w-[120px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {EVERY.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
    </Section>
  );
}

/* Conn skills (phase 6): whether teammates use Conn's skill library at all,
   and whether they may save their own and suggest changes. Off, the library
   stays in Marketplace › Skills; only what the teammates are told changes. */
function SkillsPrefs({ settings, set }) {
  const skills = settings.skills || { on: true, teammatesSave: true };
  return (
    <Section title="Skills" note="Teammates follow the skills from Conn's library they are given, on whatever agent they run. Marketplace › Skills lists them and who has each.">
      <Row
        label="Teammates use Conn skills"
        hint="Off, no teammate is told about its skills or offered the skill tools, and Claude loads none. The library stays.">
        <Switch
          data-slot="skills-on"
          checked={skills.on !== false}
          onCheckedChange={(on) => set({ skills: { on } })} />
      </Row>
      <Row
        label="Teammates can save and suggest skills"
        hint="A teammate saves its own skills directly, outside Plan, and suggests changes to the rest for you to review. Off, it can still list and read its skills.">
        <Switch
          data-slot="skills-save"
          checked={skills.teammatesSave !== false}
          disabled={skills.on === false}
          onCheckedChange={(teammatesSave) => set({ skills: { teammatesSave } })} />
      </Row>
    </Section>
  );
}

/* Recall (phase 5b): Conn's own copy of every teammate chat, searched on
   this machine, and how long chats are kept small. The search model is
   downloaded once, like dictation's, and keyword search works without it. */
const RECALL_MODELS = [
  ['english', 'English', 'Best for chats in English'],
  ['multilingual', 'Many languages', 'About a hundred languages'],
  ['off', 'Keyword only', 'No download; matches the words themselves'],
];
const SHRINK_AT = [50, 60, 70, 80, 90];
const SHRINK = [
  ['auto', 'Compact where the agent can, else start fresh'],
  ['fresh', 'Always start fresh'],
  ['off', 'Leave it to each agent'],
];
const PAUSE_AT = [['80', '80% used'], ['90', '90% used'], ['95', '95% used'], ['0', 'Never']];

const mbOf = (status, id) => {
  const mb = status?.models?.[id]?.mb;
  return mb ? `${mb} MB` : id === 'english' ? '34 MB' : id === 'multilingual' ? '118 MB' : '';
};

function RecallPrefs({ settings, set }) {
  useSyncExternalStore(subscribeRecall, getRecallVersion, getRecallVersion);
  useEffect(() => { startRecall(); loadRecallStatus(); }, []);
  const [asked, setAsked] = useState(null);
  const r = settings.recall || {};
  const on = r.on !== false;
  const model = r.model || 'english';
  const status = recallState().status;
  const d = status?.download;
  const busy = d && !d.done && d.model === model && d.total > 0;
  const ready = d?.done && d.model === model && d.total > 0;
  const ix = status?.indexing;
  const indexing = ix && ix.total > ix.done;
  const cleanup = status?.claudeCleanup;
  const recallSet = (patch) => set({ recall: patch });

  return (
    <Section title="Recall" note="Conn keeps its own copy of every teammate chat on this computer and indexes it here, so a teammate can search and read its whole past. Nothing is sent anywhere to do it.">
      <Row
        label="Keep teammates' chat history"
        hint="Off, no new chats are copied and teammates are not offered their history tools. What is already kept stays readable and deletable in each Profile.">
        <Switch data-slot="recall-on" checked={on} onCheckedChange={(v) => recallSet({ on: v })} />
      </Row>
      <Row
        label="Search by meaning"
        hint="A small model on this computer finds passages by what they mean, not only the words. Downloaded once, the first time there is something to index.">
        <Select value={model} disabled={!on} onValueChange={(v) => recallSet({ model: v })}>
          <SelectTrigger data-slot="recall-model" aria-label="Search by meaning" className="w-64">
            <SelectValue>
              {(([id, label] = []) => `${label}${mbOf(status, id) ? ` · ${mbOf(status, id)}` : ''}`)(RECALL_MODELS.find(([id]) => id === model))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {RECALL_MODELS.map(([id, label, note]) => (
                <SelectItem key={id} value={id}>
                  <span className="flex flex-col">
                    <span>{label}{mbOf(status, id) && <span className="text-muted-foreground"> · {mbOf(status, id)}</span>}</span>
                    <span className="text-muted-foreground text-xs">{note}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      {on && model !== 'off' && (
        <Row
          label="Model download"
          hint={d?.error ? `The last download failed (${d.error}). Conn tries again with the next batch; keyword search works meanwhile.`
            : ready ? 'Downloaded and loaded.' : 'Fetch it now, or let Conn fetch it the first time there is something to index.'}>
          {busy
            ? <Downloading received={d.received} total={d.total} />
            : (
              <Button variant="outline" size="sm" data-slot="recall-download" disabled={ready || asked === model} onClick={() => { setAsked(model); recallDownload(); }}>
                {ready ? 'Ready' : asked === model ? 'Loading…' : 'Download now'}
              </Button>
            )}
        </Row>
      )}
      {on && (indexing || ix?.paused) && (
        <Row label="Indexing" hint="Runs slowly in the background, and waits while a chat is working or the computer is on battery.">
          <span data-slot="recall-indexing" className="flex items-center gap-2 text-[13px] text-muted-foreground tabular-nums">
            {ix.done.toLocaleString('en-GB')} of {ix.total.toLocaleString('en-GB')} passages
            <Button variant="ghost" size="xs" onClick={() => recallPause(!ix.paused)}>{ix.paused ? 'Resume' : 'Pause'}</Button>
          </span>
        </Row>
      )}
      {status?.totalBytes > 0 && (
        <Row label="Kept on disk" hint="Every teammate's history and its index. Nothing is deleted on account of size.">
          <span data-slot="recall-size" className="text-[13px] text-muted-foreground tabular-nums">{recallBytes(status.totalBytes)}</span>
        </Row>
      )}
      <Row
        label="Shrink long chats at"
        hint="How full a chat's context may get before Conn saves memory and shrinks it. The meter under the composer says what comes next.">
        <Select value={String(r.shrinkAt ?? 70)} onValueChange={(v) => recallSet({ shrinkAt: Number(v) })}>
          <SelectTrigger data-slot="recall-shrink-at" aria-label="Shrink long chats at" className="w-[120px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {SHRINK_AT.map((n) => <SelectItem key={n} value={String(n)}>{n}%</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      <Row label="How" hint="A fresh session carries the last turns word for word and the essential notes; everything earlier is searchable.">
        <Select value={r.shrink || 'auto'} onValueChange={(v) => recallSet({ shrink: v })}>
          <SelectTrigger data-slot="recall-shrink" aria-label="How to shrink long chats" className="w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {SHRINK.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      <Row
        label="Start fresh after an idle break"
        hint="A long chat you come back to after the prompt cache has expired starts a fresh session with a recap instead of re-reading everything.">
        <Switch data-slot="recall-idle" checked={r.idleFresh !== false} disabled={r.shrink === 'off'} onCheckedChange={(v) => recallSet({ idleFresh: v })} />
      </Row>
      <Row
        label="Pause reviews when a plan is more than"
        hint="Memory reviews wait while the agent's plan is this full, and carry on from where they stopped once it resets. Only Claude and Codex say how full a plan is.">
        <Select value={String(r.reviewPauseAt ?? 90)} onValueChange={(v) => recallSet({ reviewPauseAt: Number(v) })}>
          <SelectTrigger data-slot="recall-review-pause" aria-label="Pause reviews when a plan is more than" className="w-[120px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {PAUSE_AT.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      {cleanup && (
        <p data-slot="recall-claude-cleanup" className="px-0.5 pt-1 text-[12px] text-muted-foreground">
          Claude deletes its own chats after {cleanup.days} {cleanup.days === 1 ? 'day' : 'days'}{cleanup.set ? '' : ' (its default)'}. Conn keeps teammates' chats either way.
        </p>
      )}
    </Section>
  );
}

function Notifications({ settings, set }) {
  const n = settings.notifications;
  const r = settings.routines || {};
  return (
    <>
      <Section title="While Conn is in the background" note="Nothing is shown while you are looking at the window.">
        <Row
          label="Notify when a chat finishes or needs you"
          hint="A turn that ran longer than 5 seconds, a permission request, or a teammate's question. Clicking the notification opens the chat. Off, nothing below is shown either.">
          <Switch
            checked={n.enabled}
            onCheckedChange={(enabled) => set({ notifications: { enabled } })} />
        </Row>
        <Row label="Sound" hint="Off, notifications arrive silently.">
          <Switch
            data-slot="notifications-sound"
            disabled={!n.enabled}
            checked={n.sound !== false}
            onCheckedChange={(sound) => set({ notifications: { sound } })} />
        </Row>
      </Section>
      <Section title="Routines">
        <Row label="Tell me when a routine finishes" hint="Off, a finished run is only in the Schedule page. A failed run always tells you.">
          <Switch
            data-slot="routines-notify-done"
            disabled={!n.enabled}
            checked={!!r.notifyDone}
            onCheckedChange={(notifyDone) => set({ routines: { notifyDone } })} />
        </Row>
      </Section>
    </>
  );
}

// Accuracy against download, smallest first. Sizes are the 8-bit builds main
// downloads; see builtin-speech.js.
const SPEECH_MODELS = [
  ['tiny', 'Tiny', '40 MB', 'Fastest, and the least accurate'],
  ['base', 'Base', '76 MB', 'A good balance'],
  ['small', 'Small', '248 MB', 'Most accurate, a second or two slower'],
];

function useSpeechDownload() {
  const [p, setP] = useState(null);
  useEffect(() => {
    let live = true;
    window.conn.dictation.status?.().then((s) => { if (live) setP(s); }).catch(() => {});
    const off = window.conn.dictation.onProgress?.((s) => { if (live) setP(s); });
    return () => { live = false; off?.(); };
  }, []);
  return p;
}

function DictationPrefs({ settings, set }) {
  const d = settings.dictation || {};
  const model = d.model || 'base';
  const custom = !!String(d.command || '').trim();
  const progress = useSpeechDownload();
  const [asked, setAsked] = useState(null);
  const [draft, setDraft] = useState(d.command || '');
  useEffect(() => { setDraft(d.command || ''); }, [d.command]);

  const busy = progress && !progress.done && progress.model === model;
  const ready = progress?.done && progress.model === model && progress.total > 0;
  const download = () => {
    setAsked(model);
    window.conn.dictation.download().catch(() => {});
  };

  return (
    <Section
      title="Dictation"
      note="The mic in the chat box. Speech is turned into text on this machine; nothing is sent anywhere.">
      <Row
        label="Speech model"
        hint={custom
          ? 'Not used while a custom command is set below.'
          : 'Downloaded once, the first time it is used. A bigger model hears technical words and fast speech far better.'}>
        <Select value={model} disabled={custom} onValueChange={(v) => set({ dictation: { model: v } })}>
          <SelectTrigger className="w-64">
            {/* The closed box names the model and its size; the note under
                each one is for choosing, in the open list. */}
            <SelectValue>
              {(([, label, size] = []) => `${label} · ${size}`)(SPEECH_MODELS.find(([id]) => id === model))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {SPEECH_MODELS.map(([id, label, size, note]) => (
                <SelectItem key={id} value={id}>
                  <span className="flex flex-col">
                    <span>{label} <span className="text-muted-foreground">· {size}</span></span>
                    <span className="text-muted-foreground text-xs">{note}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      {!custom && (
        <Row
          label="Model download"
          hint={ready ? 'Downloaded and loaded.' : 'Fetch it now so the first take does not wait for it.'}>
          {busy
            ? <Downloading received={progress.received} total={progress.total} />
            : (
              <Button variant="outline" size="sm" disabled={ready || asked === model} onClick={download}>
                {ready ? 'Ready' : asked === model ? 'Loading…' : 'Download now'}
              </Button>
            )}
        </Row>
      )}
      <Row
        label="Fix project words"
        hint="Respells what the model mishears: tool names such as TypeScript or GitHub, your skills, and your folder names.">
        <Switch
          checked={d.fixWords !== false}
          onCheckedChange={(fixWords) => set({ dictation: { fixWords } })} />
      </Row>
      <Row
        label="Custom command"
        hint="Optional. Replaces the model above, for example whisper.cpp with a large model. It reads a 16 kHz WAV at {file} and prints the words.">
        <Input
          value={draft}
          placeholder="whisper-cli -m ~/models/ggml-large-v3-turbo.bin -nt -f {file}"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { if (draft !== (d.command || '')) set({ dictation: { command: draft.trim() } }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          className="w-80 font-mono text-xs" />
      </Row>
    </Section>
  );
}

function TerminalPrefs({ settings, set }) {
  const t = settings.terminal;
  const fonts = useMemo(() => installed(MONO), []);
  // A stack typed into settings.json by hand still has to be selectable, or
  // opening this page would silently reset it to whatever sits at the top.
  const known = [DEFAULT_STACK, ...fonts.map((f) => `"${f}", ${DEFAULT_STACK}`)];
  const custom = known.includes(t.fontFamily) ? null : t.fontFamily;

  return (
    <Section title="Font" note="Applies to the tabs already open as well as new ones.">
      <Row label="Font size">
        <Select
          value={String(t.fontSize)}
          onValueChange={(v) => set({ terminal: { fontSize: Number(v) } })}>
          <SelectTrigger className="min-w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {[10, 11, 12, 13, 14, 15, 16, 18, 20].map((n) => (
                <SelectItem key={n} value={String(n)}>{n}px</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
      <Row
        label="Font family"
        hint={fonts.length
          ? `${fonts.length} monospace faces found on this machine.`
          : 'No named monospace faces found, so this falls back to the system stack.'}>
        <Select
          value={custom || t.fontFamily}
          onValueChange={(fontFamily) => set({ terminal: { fontFamily } })}>
          <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={DEFAULT_STACK}>System default</SelectItem>
              {fonts.map((f) => (
                <SelectItem key={f} value={`"${f}", ${DEFAULT_STACK}`}>{f}</SelectItem>
              ))}
              {custom && <SelectItem value={custom}>Custom (from settings.json)</SelectItem>}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Row>
    </Section>
  );
}

// A download the user did not start and cannot hurry, so the bar is there to
// say it is still moving rather than to be watched.
function Downloading({ received, total }) {
  const pct = total ? Math.min(100, Math.round((received / total) * 100)) : 0;
  return (
    <div className="flex w-56 flex-col gap-1.5">
      <Progress value={pct} className="h-1.5" />
      <div className="text-right text-[13px] text-muted-foreground">
        {sizeLabel(received)} of {sizeLabel(total)}
      </div>
    </div>
  );
}

// Release notes are written as a page of their own, so their headings are
// brought down to the size of the page they are shown in.
export function ReleaseNotesText({ notes }) {
  if (!notes) return <p className="text-muted-foreground">This release came without notes.</p>;
  return <MessageResponse className="[&_h2]:mt-5 [&_h2]:text-sm [&_h3]:text-sm">{notes}</MessageResponse>;
}

// Always the latest release, whether or not it is the one running, so the
// note says which it is.
function ReleaseNotes({ app, openPage }) {
  const [open, setOpen] = useState(false);
  const which = app.latest === app.current
    ? 'The version you are running.'
    : app.behind
      ? `Not installed yet. You are on ${app.current}.`
      : `The latest release. You are on ${app.current}.`;
  const released = app.publishedAt ? ` Released ${new Date(app.publishedAt).toLocaleDateString()}.` : '';

  return (
    <Row label={`What's new in ${app.latest}`} hint={which + released}>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <SparklesIcon className="size-4" /> Release notes
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>What's new in Conn {app.latest}</DialogTitle>
            <DialogDescription>{which + released}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto text-sm">
            <ReleaseNotesText notes={app.notes} />
          </div>
          <DialogFooter>
            {app.page && (
              <Button variant="outline" onClick={openPage}>
                <ExternalLinkIcon className="size-4" /> Release page
              </Button>
            )}
            <Button onClick={() => setOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Row>
  );
}

function Updates({ settings, set, updates }) {
  const { app, claude, codex, cursor, grok, opencode, kind, progress, file, checking } = updates;
  const behind = app.behind;

  return (
    <>
      {updates.restart?.ready && (
        <Alert className="mb-7">
          <RefreshCwIcon />
          <AlertDescription className="flex w-full flex-wrap items-center justify-between gap-3">
            <span>Conn {updates.restart.installed} is installed. Restart to use it.</span>
            <Button size="sm" onClick={updates.relaunch}>Restart now</Button>
          </AlertDescription>
        </Alert>
      )}

      <Section title="Conn">
        <Row
          label={behind ? `${app.latest} is out` : `You are on ${app.current}`}
          hint={behind
            ? `You have ${app.current}. ${HANDOFF[kind] || ''}`
            : updates.checkedAt
              ? `Checked ${new Date(updates.checkedAt).toLocaleString()}.`
              : 'Not checked yet.'}>
          {progress && !progress.done
            ? <Downloading received={progress.received} total={progress.total} />
            : (
              <>
                <Button
                  variant="outline"
                  disabled={checking}
                  onClick={updates.check}>
                  <RefreshCwIcon className={cn('size-4', checking && 'animate-spin')} />
                  Check
                </Button>
                {behind && app.asset && kind !== 'dev' && (
                  file
                    ? (
                      <Button
                        disabled={updates.installing || updates.installed}
                        onClick={() => updates.install()}>
                        {updates.installing
                          ? <RefreshCwIcon className="size-4 animate-spin" />
                          : <CheckIcon className="size-4" />}
                        {updates.installed ? 'Installed' : updates.installing ? 'Installing' : 'Install'}
                      </Button>
                    )
                    : (
                      <Button onClick={updates.download}>
                        <DownloadIcon className="size-4" />
                        Download {app.asset.size ? sizeLabel(app.asset.size) : ''}
                      </Button>
                    )
                )}
              </>
            )}
        </Row>

        {file && (
          <Row
            label="Downloaded"
            hint={updates.installed
              ? 'Installed. Restart Conn to run the new version.'
              : file}>
            <Button
              disabled={updates.installing || updates.installed}
              onClick={() => updates.install()}>
              {updates.installing && <RefreshCwIcon className="size-4 animate-spin" />}
              {kind === 'appimage'
                ? 'Show in folder'
                : updates.installed ? 'Installed' : updates.installing ? 'Installing' : 'Install'}
            </Button>
          </Row>
        )}

        {behind && !app.asset && kind !== 'dev' && (
          <Row
            label="No file for this install"
            hint={`Release ${app.latest} ships nothing matching a ${kind} on this hardware.`}>
            <Button variant="outline" onClick={updates.openPage}>Open release</Button>
          </Row>
        )}

        {app.latest && <ReleaseNotes app={app} openPage={updates.openPage} />}

        <Row label="Check automatically" hint="Asks GitHub when the app starts and every six hours after.">
          <Switch
            checked={settings.startup.checkUpdates}
            onCheckedChange={(checkUpdates) => set({ startup: { checkUpdates } })} />
        </Row>
      </Section>

      <Section title="Agent CLIs" note="Each one is yours to update. Conn only reads the version, so it never replaces a binary under you.">
        {Object.entries(PROVIDERS).map(([id, p]) => {
          const cli = updates[id] || {};
          return (
            <Row
              key={id}
              label={<span className="flex items-center gap-2"><ProviderLogo id={id} />{p.label}</span>}
              hint={cli.missing
                ? 'Not installed.'
                : cli.behind
                  ? `${cli.latest} is out. You have ${cli.running?.version}.`
                  : cli.running?.version
                    ? `${cli.running.version}${cli.latest ? ', the latest' : ''}.`
                    : 'No version reported yet.'}>
              <Button variant="ghost" title={`${p.label}'s models, sign-in and updates`} onClick={() => window.connChat?.settings(`agent-${id}`)}>Manage</Button>
            </Row>
          );
        })}
      </Section>

      {updates.error && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertDescription>{updates.error}</AlertDescription>
        </Alert>
      )}
    </>
  );
}

/* Teammates' computers: one for the whole team or one each, how soon an
   unused one sleeps, rebuilding the image, and what their homes take on disk.

   Main owns the mode: setMode writes the setting itself and puts to sleep the
   computers that are up, so the next start is the new kind. Nothing here
   deletes a home except Remove computer, which asks and defaults to keeping
   it. */
const MODES_COPY = {
  shared: ['One computer for all teammates', 'They take turns at one desktop, each in its own folder under /workspace.'],
  each: ['A computer for each teammate', 'Every teammate gets a desktop and a home of its own. Uses more memory and disk.'],
};
const UP = ['running', 'starting', 'building'];
const STATE_WORD = {
  running: 'Awake', sleeping: 'Asleep', starting: 'Starting', building: 'Building', unavailable: 'Unavailable', error: 'Stopped', absent: 'Off',
};
const bytesLabel = (n) => (n == null ? '' : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : sizeLabel(n));

function ComputerPrefs({ settings, set }) {
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const inv = inventoryNow();
  const build = buildNow();
  const c = settings.computers || {};
  const mode = inv?.mode || c.mode || 'shared';
  const [asking, setAsking] = useState(null);      // the mode waiting on the restart question
  const [switching, setSwitching] = useState(false);
  const [removing, setRemoving] = useState(null);  // a computer row
  const [dropHome, setDropHome] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [idle, setIdle] = useState(String(c.idleMinutes ?? 15));

  useEffect(() => { loadInventory(); checkDocker(); }, []);
  // Without Docker the page says so once, at the top, and Update computer
  // waits for it rather than failing with Docker's own words.
  const docker = dockerAvailable();
  const noDocker = docker?.ok === false;
  useEffect(() => { setIdle(String(c.idleMinutes ?? 15)); }, [c.idleMinutes]);

  const computers = Array.isArray(inv?.computers) ? inv.computers : [];
  const up = computers.filter((x) => UP.includes(x.state));

  const switchTo = async (next) => {
    setSwitching(true);
    const res = await setMode(next);
    setSwitching(false);
    setAsking(null);
    if (res?.error) toast('Could not switch computers', res.error);
  };
  const pick = (next) => {
    if (next === mode) return;
    if (up.length) setAsking(next);
    else switchTo(next);
  };

  const commitIdle = () => {
    const n = Math.min(24 * 60, Math.max(1, Math.round(Number(idle) || 15)));
    setIdle(String(n));
    if (n !== c.idleMinutes) set({ computers: { idleMinutes: n } });
  };

  // Main stops it and starts it again for a teammate it serves.
  const restart = async (row) => {
    setBusyKey(row.computer);
    const res = await restartKey(row.computer);
    setBusyKey(null);
    if (res?.error) toast('Could not restart it', res.error);
  };

  const remove = async () => {
    const row = removing;
    setBusyKey(row.computer);
    const res = await removeKey(row.computer, { volume: dropHome });
    setBusyKey(null);
    setRemoving(null);
    if (res?.error) toast('Could not remove it', res.error);
  };

  const { line, step, total, pct } = buildLine(build);

  return (
    <>
      <Section title="Teammates' computers" note="Teammates can have a Linux desktop of their own, run in Docker on this machine, that you can watch and take over.">
        {noDocker && (
          <div className="py-3">
            <DockerHelp st={docker} align="start" className="max-w-none" onCheck={() => checkDocker().then(() => loadInventory())} />
          </div>
        )}
        <Field className="gap-3 py-2.5">
          <FieldContent>
            <FieldLabel className="font-medium text-[14px]">Computers</FieldLabel>
            <FieldDescription className="text-[13px] text-fg-2">Switching puts the computers that are up to sleep. No home is deleted.</FieldDescription>
          </FieldContent>
          <RadioGroup value={mode} onValueChange={pick} disabled={switching} data-slot="computer-mode" className="gap-2">
            {Object.entries(MODES_COPY).map(([value, [label, hint]]) => (
              <Label
                key={value}
                htmlFor={`computer-mode-${value}`}
                className={cn('flex cursor-pointer items-start gap-3 rounded-[10px] border border-line px-3 py-2.5 font-normal transition-colors hover:bg-hover', mode === value && 'border-primary/50 bg-primary/5')}>
                <RadioGroupItem id={`computer-mode-${value}`} value={value} className="mt-0.5" />
                <span className="flex flex-col gap-0.5">
                  <span className="text-[13px] font-medium">{label}</span>
                  <span className="text-muted-foreground text-xs">{hint}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        </Field>
        <Row label="Sleep after" hint="A computer nobody is watching or using goes to sleep. Its files and browser are kept.">
          <Input
            type="number"
            min={1}
            max={1440}
            value={idle}
            data-slot="computer-idle"
            onChange={(e) => setIdle(e.target.value)}
            onBlur={commitIdle}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className="w-20 text-right tabular-nums" />
          <span className="text-muted-foreground text-sm">minutes</span>
        </Row>
        <Field className="gap-2 py-2.5">
          <div className="flex items-center gap-6">
            <FieldContent className="min-w-0">
              <FieldLabel className="font-medium text-[14px]">Update computer</FieldLabel>
              <FieldDescription className="text-[13px] text-fg-2">
                Builds the desktop again from what this Conn ships. Homes are kept; a computer that is up moves over the next time it starts.
              </FieldDescription>
            </FieldContent>
            <Button
              variant="outline"
              className="shrink-0"
              disabled={!!build || noDocker}
              onClick={async () => {
                const res = await updateImage();
                if (res?.error) toast('Could not update the computer', res.error);
                else if (res?.tag) toast('The computer is up to date', 'Computers pick it up the next time they start.');
              }}>
              <RefreshCwIcon className={cn(build && 'animate-spin motion-reduce:animate-none')} />
              {build ? 'Updating…' : 'Update computer'}
            </Button>
          </div>
          {build && (
            <div data-slot="computer-build" className="flex flex-col gap-1.5">
              <Progress value={total ? pct : 4} className="h-1" />
              <p className="truncate font-mono text-[11px] text-muted-foreground" title={line}>
                {total ? `Step ${step} of ${total} · ` : ''}{line || 'Starting the build'}
              </p>
            </div>
          )}
        </Field>
      </Section>

      <Section
        title="Disk used"
        note={inv?.image?.size ? `The desktop image takes ${bytesLabel(inv.image.size)}, shared by every computer.` : 'Each computer keeps a home: its browser profile, downloads and settings.'}>
        {inv?.error && <p className="py-2.5 text-[13px] text-fg-2">{inv.error}</p>}
        {!inv && <p className="py-2.5 text-[13px] text-fg-2">Asking Docker…</p>}
        {inv && !inv.error && !computers.length && <p className="py-2.5 text-[13px] text-fg-2">No computers yet. One is made the first time a teammate needs it.</p>}
        {computers.map((row) => (
          <Field key={row.computer} orientation="horizontal" data-slot="computer-row" data-key={row.computer} className="gap-4 py-3">
            <FieldContent className="min-w-0">
              <FieldLabel className="truncate font-medium text-[14px]">{row.name}</FieldLabel>
              <FieldDescription className="flex items-center gap-1.5 text-[13px] text-fg-2">
                <span className={cn('size-1.5 rounded-full bg-muted-foreground/40', row.state === 'running' && 'bg-working', UP.includes(row.state) && row.state !== 'running' && 'bg-needs')} />
                {STATE_WORD[row.state] || row.state}
                {row.size != null && ` · ${bytesLabel(row.size)}`}
                {row.computer !== 'shared' && mode === 'shared' && ' · not used while the team shares one'}
                {row.computer === 'shared' && mode === 'each' && ' · not used while each has its own'}
              </FieldDescription>
            </FieldContent>
            <div className="flex shrink-0 items-center gap-1.5">
              {row.state === 'running' && (
                <Button size="sm" variant="ghost" disabled={busyKey === row.computer} onClick={() => restart(row)}>Restart</Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busyKey === row.computer || noDocker}
                onClick={() => { setDropHome(false); setRemoving(row); }}>
                Remove computer
              </Button>
            </div>
          </Field>
        ))}
      </Section>

      <Dialog open={!!asking} onOpenChange={(next) => { if (!next && !switching) setAsking(null); }}>
        <DialogContent role="alertdialog" className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{asking && `Switch to ${MODES_COPY[asking][0].toLowerCase()}?`}</DialogTitle>
            <DialogDescription>
              {up.length === 1 ? '1 computer is up. It goes' : `${up.length} computers are up. They go`} to sleep now and start as the new kind the next time a teammate needs one. No home is deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={switching} onClick={() => setAsking(null)}>Cancel</Button>
            <Button disabled={switching} onClick={() => switchTo(asking)}>{switching ? 'Switching…' : 'Restart and switch'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={(next) => { if (!next && !busyKey) setRemoving(null); }}>
        <DialogContent role="alertdialog" className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove {removing?.name}?</DialogTitle>
            <DialogDescription>
              It stops and its container goes. A teammate that needs it again gets a fresh one.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-start gap-2.5 rounded-md border border-line px-3 py-2.5">
            <Checkbox id="drop-home" checked={dropHome} onCheckedChange={(v) => setDropHome(v === true)} className="mt-0.5" />
            <Label htmlFor="drop-home" className="flex flex-col items-start gap-0.5 font-normal">
              <span className="text-[13px]">Also delete its home{removing?.size != null ? ` (${bytesLabel(removing.size)})` : ''}</span>
              <span className="text-muted-foreground text-xs">The browser profile with its sign-ins, downloads and settings. Teammates' folders are not touched.</span>
            </Label>
          </div>
          <DialogFooter>
            <Button variant="ghost" disabled={!!busyKey} onClick={() => setRemoving(null)}>Cancel</Button>
            <Button variant="destructive" disabled={!!busyKey} onClick={remove}>{dropHome ? 'Remove with its home' : 'Remove computer'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Startup({ settings, set }) {
  const s = settings.startup;
  return (
    <>
    <Section title="When Conn opens">
      <Row
        label="Reopen the last folder"
        hint="Off, a bare launch opens with no folder chosen. Launching from a terminal still uses that folder.">
        <Switch
          checked={s.reopenProject}
          onCheckedChange={(reopenProject) => set({ startup: { reopenProject } })} />
      </Row>
      <Row label="First-run setup" hint="Walk through the agent, the look and your folders again.">
        <Button variant="outline" size="sm" data-slot="run-setup" onClick={() => runCommand('setup')}>Run setup again</Button>
      </Row>
    </Section>
    <RoutinePrefs settings={settings} set={set} />
    </>
  );
}

/* Routines (teammates phase 4). Background mode is off until turned on (the
   owner's decision): closing the window then leaves Conn running, hidden,
   so routines still happen. Start with your computer only means something
   with it on. Hide to tray, beside the window buttons, works either way. */
function RoutinePrefs({ settings, set }) {
  const r = settings.routines || {};
  return (
    <Section title="In the background" note="Teammates' routines run only while Conn is running. Hide to tray, beside the window buttons, hides the window either way.">
      <Row
        label="Keep running in the background"
        hint="Closing the window leaves Conn running, so routines still happen. Quit from the tray or Conn's menu.">
        <Switch
          data-slot="routines-background"
          checked={!!r.background}
          onCheckedChange={(background) => set({ routines: { background, ...(!background && { openAtLogin: false }) } })} />
      </Row>
      {r.background && (
        <Row label="Start with your computer" hint="Conn starts hidden when you sign in.">
          <Switch
            data-slot="routines-login"
            checked={!!r.openAtLogin}
            onCheckedChange={(openAtLogin) => set({ routines: { openAtLogin } })} />
        </Row>
      )}
    </Section>
  );
}

function PhoneQr({ text }) {
  const { size, d } = useMemo(() => {
    const bits = toQR(text);
    const side = Math.round(Math.sqrt(bits.length));
    let path = '';
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        if (bits[y * side + x]) path += `M${x},${y}h1v1h-1z`;
      }
    }
    return { size: side, d: path };
  }, [text]);

  // Scanners need a white quiet zone around the finder patterns even in a dark theme.
  return (
    <svg
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      shapeRendering="crispEdges"
      aria-label="Phone connection QR code"
      className="size-48 shrink-0 rounded-[14px] bg-white text-black shadow-[0_1px_2px_rgb(0_0_0/.12)] ring-1 ring-line">
      <path d={d} fill="currentColor" />
    </svg>
  );
}

const PHONE_STEPS = ['Open Conn on your phone', 'Tap Scan on the pairing screen', 'Point the camera at this code'];

const folderName = (dir) => String(dir || '').split(/[\\/]/).filter(Boolean).pop() || dir;

/* Whether a phone is on the link right now. Main sends the card again when one
   joins or leaves, so this is the gate's own answer and not a guess. */
function PhoneStatus({ linked }) {
  return (
    <span
      data-slot="phone-status"
      data-linked={linked ? '' : undefined}
      className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line bg-muted px-2.5 font-medium text-[12px] text-fg-2 data-[linked]:border-emerald-500/30 data-[linked]:bg-emerald-500/10 data-[linked]:text-emerald-600 dark:data-[linked]:text-emerald-400">
      <span className={`size-1.5 rounded-full ${linked ? 'bg-emerald-500' : 'animate-pulse bg-fg-3'}`} />
      {linked ? 'Phone connected' : 'Waiting for a phone'}
    </span>
  );
}

// A value that is also a key to this computer: shown as dots until asked for.
function PhoneSecret({ label, value, secret = false }) {
  const [shown, setShown] = useState(!secret);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <Row label={label}>
      <span className="max-w-[34ch] truncate font-mono text-[12.5px] text-fg-2" title={shown ? value : undefined}>
        {shown ? value : '•'.repeat(Math.min(24, value.length))}
      </span>
      {secret && (
        <Button variant="ghost" size="sm" onClick={() => setShown((v) => !v)}>{shown ? 'Hide' : 'Show'}</Button>
      )}
      <Button
        variant="outline"
        size="sm"
        className="min-w-[68px]"
        onClick={() => { navigator.clipboard?.writeText(value); setDone(true); }}>
        {done ? <><CheckIcon className="size-3.5" />Copied</> : 'Copy'}
      </Button>
    </Row>
  );
}

function Phone() {
  const [card, setCard] = useState(null);
  const [manual, setManual] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const api = window.conn?.phone;
    if (!api) return undefined;
    let dead = false;
    const read = () => api.card().then((next) => { if (!dead) setCard(next); }).catch(() => {});
    read();
    const stop = api.onCard((next) => { if (!dead) setCard(next); });
    // A phone joining or leaving is not announced: asked for while open.
    const timer = setInterval(read, 3000);
    return () => { dead = true; stop?.(); clearInterval(timer); };
  }, []);

  if (!card) return null;

  if (card.status === 'off') {
    return (
      <section data-slot="phone-off" className="mb-7 flex flex-col items-center rounded-[14px] border border-dashed border-line bg-sheet px-6 py-12 text-center">
        <span className="mb-4 grid size-11 place-items-center rounded-full bg-muted text-fg-3"><SmartphoneIcon className="size-5" /></span>
        <h3 className="font-medium text-[15px]">The phone link is off</h3>
        <p className="mt-1.5 max-w-[42ch] text-[13px] text-fg-2 leading-relaxed">{card.note}</p>
      </section>
    );
  }

  const line = (label) => card.lines.find((l) => l.label === label)?.value || '';
  const folder = line('Folder');
  const unpair = async () => {
    setAsking(false);
    const next = await window.conn.phone.renew().catch(() => null);
    if (next) setCard(next);
    toast('Phone unpaired', 'The old code no longer works. Scan the new one to pair again.');
  };

  return (
    <>
      <section data-slot="phone-pair" className="mb-7 rounded-[14px] border border-line bg-sheet p-6">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-6">
          <PhoneQr text={card.ticket} />
          <div className="min-w-[240px] flex-1">
            <PhoneStatus linked={!!card.paired} />
            <h3 className="mt-3 font-semibold text-[19px] tracking-[-0.01em]">
              {card.paired ? 'Your phone is connected' : 'Connect your phone'}
            </h3>
            <p className="mt-1 text-[13px] text-fg-2 leading-relaxed">
              {card.paired
                ? 'Chats, teammates and anything that needs you show up on it. Scan again to move the link to another phone.'
                : 'Follow your chats, answer what needs you and start new work from your phone.'}
            </p>
            <ol className="mt-4 flex flex-col gap-2.5">
              {PHONE_STEPS.map((step, i) => (
                <li key={step} className="flex items-center gap-2.5 text-[13.5px]">
                  <span className="grid size-[22px] shrink-0 place-items-center rounded-full bg-muted font-medium text-[11.5px] text-fg-2 tabular-nums">{i + 1}</span>
                  {step}
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-line border-t pt-4 text-[12.5px] text-fg-3">
          <span className="inline-flex min-w-0 items-center gap-1.5" title={folder}>
            <FolderOpenIcon className="size-3.5 shrink-0" />
            <span className="truncate">Sharing <span className="font-medium text-fg-2">{folderName(folder)}</span></span>
          </span>
          <span>Phone and computer on the same network</span>
          <span>One phone at a time</span>
        </div>
      </section>

      <Section title="Can't scan?" note="Paste this code on the phone's pairing screen instead. Anyone with it can reach this computer's chats, so treat it like a password.">
        <PhoneSecret label="Pairing code" value={card.ticket} secret />
        <Row label="Connection details" hint="The address, token and folder the code is made of.">
          <Button variant="outline" size="sm" onClick={() => setManual((v) => !v)}>{manual ? 'Hide' : 'Show'}</Button>
        </Row>
        {manual && card.lines.map((l) => (
          <PhoneSecret key={l.label} label={l.label} value={l.value} secret={l.label === 'Token'} />
        ))}
      </Section>

      <Section title="Paired phone">
        <Row
          label={card.paired ? 'A phone is connected' : 'No phone connected'}
          hint="Unpair makes a new code and drops the phone that is on the old one. It has to scan again to come back.">
          <Button variant="outline" data-slot="phone-unpair" onClick={() => setAsking(true)}>Unpair</Button>
        </Row>
      </Section>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Unpair the phone?</DialogTitle>
            <DialogDescription>The code changes and the phone on the old one is disconnected. Pair again by scanning the new code.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
            <Button variant="destructive" onClick={unpair}>Unpair</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function About({ updates, reset }) {
  const [paths, setPaths] = useState(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => { window.conn.settings.paths().then(setPaths).catch(() => {}); }, []);

  return (
    <>
      <Section title="This install">
        <Row label="Conn"><Mono>{updates.app.current}</Mono></Row>
        <Row label="Installed as"><Mono>{updates.kind}</Mono></Row>
        <Row label="Claude CLI" hint={paths?.claude}>
          <Mono>{updates.claude?.running?.version || '—'}</Mono>
        </Row>
        <Row label="Settings file" hint={paths?.settings}>
          <Button
            variant="ghost"
            onClick={() => window.conn.settings.reveal()}>
            <FolderOpenIcon className="size-4" /> Show
          </Button>
        </Row>
      </Section>

      <Section title="Start over">
        <Row
          label="Reset settings"
          hint="Puts everything in Settings back to how Conn ships: the look, shortcuts, agent and model choices, hidden models and custom CLI paths. Chats, teammates, the vault and your folders are not touched.">
          <Button variant="destructive" data-slot="settings-reset" onClick={() => setAsking(true)}>Reset…</Button>
        </Row>
      </Section>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reset every setting?</DialogTitle>
            <DialogDescription>Everything in Settings goes back to its default. This cannot be undone. Chats, teammates, the vault and your folders stay as they are.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
            <Button variant="destructive" data-slot="settings-reset-confirm" onClick={async () => { setAsking(false); await reset(); toast('Settings reset', 'Everything is back to its default.'); }}>Reset</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// An update nobody has looked at yet is the reason the Updates section exists,
// so the nav marks it. An installed-but-not-restarted Conn counts too: it is
// the same "something is waiting on you here" as an update nobody downloaded.
export const updatesBehind = (updates) => !!(updates.app.behind || updates.claude?.behind
  || updates.codex?.behind || updates.cursor?.behind || updates.grok?.behind || updates.opencode?.behind || updates.copilot?.behind
  || updates.restart?.ready);

const AGENT_NAME = { claude: 'Claude', codex: 'ChatGPT', copilot: 'Copilot', cursor: 'Cursor', grok: 'Grok', opencode: 'OpenCode' };
const folderOf = (dir) => (dir ? dir.split(/[/\\]/).filter(Boolean).pop() || dir : null);

/* What deletes left behind. A chat is always removed from the rail when it is
   deleted, but an agent that cannot delete a chat from outside itself keeps
   its copy, and that copy is kept out of the rail. Listed here so it can be
   brought back, or deleted once the agent allows it. */
function HiddenChats() {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = () => window.conn.agent.hidden().then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, []);

  const act = async (session, run, done) => {
    setBusy(session);
    const res = await run(session).catch((e) => ({ error: e.message }));
    setBusy(null);
    if (res?.error) toast('Could not do that', res.error);
    else {
      if (done) toast(done);
      window.connRail?.refresh();
    }
    load();
  };

  return (
    <Section
      title="Hidden chats"
      note="Chats you deleted that their agent kept on disk, because it cannot delete a chat from outside itself. Conn keeps them out of the rail.">
      {rows && !rows.length && (
        <Row label="Nothing hidden" hint="Every chat you deleted is gone from disk too." />
      )}
      {(rows || []).map((h) => (
        <Row
          key={h.session}
          label={h.title || 'Untitled chat'}
          hint={[(h.providers?.length ? h.providers : [h.provider]).map((p) => AGENT_NAME[p] || p || 'Unknown agent').join(' and '),
            folderOf(h.project), h.at && new Date(h.at).toLocaleDateString()]
            .filter(Boolean).join(' · ')}>
          <Button variant="outline" size="sm" disabled={busy === h.session} onClick={() => act(h.session, window.conn.agent.unhide)}>
            Show again
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy === h.session}
            onClick={() => act(h.session, window.conn.agent.deleteHidden, 'Deleted from disk')}>
            Try deleting again
          </Button>
        </Row>
      ))}
    </Section>
  );
}

export function SettingsPanel({ section, ...props }) {
  if (!props.settings) return null;
  return (
    <>
      {section === 'appearance' && <Appearance {...props} />}
      {section === 'agent' && <Agent {...props} />}
      {section?.startsWith('agent-') && PROVIDERS[section.slice(6)] && (
        <AgentPage key={section} provider={section.slice(6)} {...props} />
      )}
      {section === 'permissions' && <PermissionRules />}
      {section === 'vault' && <VaultSettings />}
      {section === 'team' && <TeamPrefs {...props} />}
      {section === 'team' && <WorkPrefs {...props} />}
      {section === 'team' && <MemoryPrefs {...props} />}
      {section === 'team' && <SkillsPrefs {...props} />}
      {section === 'team' && <RecallPrefs {...props} />}
      {section === 'chat' && <ChatPrefs {...props} />}
      {section === 'chat' && <DictationPrefs {...props} />}
      {section === 'chat' && <HiddenChats />}
      {section === 'chat' && <TourPrefs {...props} />}
      {section === 'notifications' && <Notifications {...props} />}
      {section === 'terminal' && <TerminalPrefs {...props} />}
      {section === 'computer' && <ComputerPrefs {...props} />}
      {section === 'keyboard' && <KeyboardPage {...props} />}
      {section === 'updates' && <Updates {...props} />}
      {section === 'startup' && <Startup {...props} />}
      {section === 'phone' && <Phone />}
      {section === 'about' && <About {...props} />}
    </>
  );
}
