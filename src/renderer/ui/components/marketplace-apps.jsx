import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  BookOpenIcon, CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, LinkIcon, LockKeyholeIcon, PlugIcon,
} from 'lucide-react';

import { BrandTile } from '@/components/brand-tile';
import { Empty, SearchBox, matches } from '@/components/catalog-layout';
import { CopyButton } from '@/components/copy-button';
import { PageHead } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useEscapeBack } from '../shell/modal-store';
import { getSkillsVersion, skillsState, startSkills, subscribeSkills } from '../shell/skills-store.js';
import { getTeammatesVersion, subscribeTeammates, teammatesState } from '../shell/teammates-store';
import { repositoryOf } from '../../../shared/github-tool.js';
import { tourArea } from '../tours/tour-store.js';
import { CATEGORIES, MCP_GALLERY, RECOMMENDED } from '../../../shared/mcp-gallery';

const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new';
const LOAD_ERROR = 'Could not read the GitHub connection.';

function GithubDialog({ info, onChange, onClose }) {
  const { connection, signInConfigured, installUrl } = info;
  const [setup, setSetup] = useState(!connection);
  const [manual, setManual] = useState(false);
  const [vault, setVault] = useState(null);
  const [credential, setCredential] = useState(connection?.credential || '');
  const [repo, setRepo] = useState(connection?.repo || '');
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const entries = vault?.entries?.filter((entry) => !entry.unreadable && !entry.app) || [];
  const selected = entries.some((entry) => entry.id === credential) ? credential : '';
  const ready = vault?.available && (manual ? selected : signInConfigured) && repositoryOf(repo);
  const app = window.conn.githubApp;

  useEffect(() => app.onConnectProgress(({ code: next }) => setCode(next)), [app]);

  useEffect(() => {
    if (!setup) return undefined;
    let current = true;
    window.conn.vault.list().then((info) => {
      if (current) setVault(info);
    }).catch(() => {
      if (current) setVault({ error: 'Could not open the Vault.' });
    });
    return () => { current = false; };
  }, [setup]);

  async function act(operation, after) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await operation();
      if (result.error) {
        setError(result.error);
        return;
      }
      onChange(result);
      after?.();
    } catch {
      setError(LOAD_ERROR);
    } finally {
      setBusy(false);
      setSigningIn(false);
      setCode('');
    }
  }

  function connect(event) {
    event.preventDefault();
    if (!ready || busy) return;
    setSigningIn(!manual);
    act(() => app.connect({
      repo, expected: connection?.id ?? null, ...(manual && { credential: selected }),
    }), () => setSetup(false));
  }

  function cancelEdit() {
    if (!connection) return onClose();
    setSetup(false);
    setManual(false);
    setError('');
    setRepo(connection.repo);
    setCredential(connection.credential);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent showCloseButton={!busy} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{setup && !connection ? 'Connect GitHub' : 'Manage GitHub'}</DialogTitle>
          <DialogDescription>
            {setup ? 'Read issues and pull requests from one repository.'
              : `Signed in as ${connection.login} for ${connection.repo}.`}
          </DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {setup ? (
          <form onSubmit={connect} className="flex flex-col gap-4">
            <FieldGroup className="gap-4">
              {manual && <Field data-disabled={busy || !vault?.available}>
                <FieldLabel htmlFor="github-credential">Vault credential</FieldLabel>
                <Select value={selected || undefined} onValueChange={setCredential} disabled={busy || !vault?.available || !entries.length}>
                  <SelectTrigger id="github-credential" className="w-full">
                    <SelectValue placeholder="Choose a saved credential" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {entries.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <div className="flex flex-wrap gap-3">
                  <Button type="button" variant="link" size="xs" className="px-0" onClick={() => window.conn.links.openExternal(TOKEN_PAGE)}>
                    Create a GitHub token <ExternalLinkIcon data-icon="inline-end" />
                  </Button>
                  <Button type="button" variant="link" size="xs" className="px-0" onClick={() => {
                    onClose();
                    window.connChat?.settings('vault');
                  }}>
                    Open Vault <LockKeyholeIcon data-icon="inline-end" />
                  </Button>
                </div>
              </Field>}
              <Field data-disabled={busy}>
                <FieldLabel htmlFor="github-repository">Repository</FieldLabel>
                <Input id="github-repository" value={repo} placeholder="owner/repository" required disabled={busy}
                  maxLength={140} autoComplete="off" spellCheck={false} onChange={(event) => setRepo(event.target.value)} />
                {connection && repositoryOf(repo) && repo.trim().toLowerCase() !== connection.repo.toLowerCase() && (
                  <FieldDescription>Changing the repository clears teammate access.</FieldDescription>
                )}
              </Field>
            </FieldGroup>
            {vault?.error && <Alert variant="destructive"><AlertDescription>{vault.error}</AlertDescription></Alert>}
            {vault && !vault.error && !vault.available && (
              <Alert variant="destructive"><AlertDescription>Unlock the system keyring and reopen Conn.</AlertDescription></Alert>
            )}
            {!manual && !signInConfigured && <Alert><AlertDescription>GitHub sign-in is unavailable in this build.</AlertDescription></Alert>}
            {!manual && installUrl && !signingIn && (
              <Button type="button" variant="link" size="xs" className="self-start px-0"
                onClick={() => window.conn.links.openExternal(installUrl)}>
                Install the Conn GitHub App <ExternalLinkIcon data-icon="inline-end" />
              </Button>
            )}
            {signingIn && (
              <Alert role="status">
                <AlertDescription>
                  {code ? (
                    <>
                      <p>Enter this one-time code in your browser to approve Conn.</p>
                      <div className="flex items-center gap-2">
                        <code className="font-semibold text-foreground">{code}</code>
                        <CopyButton text={code} label="Copy GitHub sign-in code" />
                        <Button type="button" variant="link" size="xs"
                          onClick={() => window.conn.links.openExternal('https://github.com/login/device')}>Open GitHub</Button>
                      </div>
                    </>
                  ) : 'Starting GitHub sign-in…'}
                </AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              {!busy && <Button type="button" variant="ghost" onClick={() => { setError(''); setManual(!manual); }}>
                {manual ? 'Use browser sign-in' : 'Use a Vault token'}
              </Button>}
              <Button type="button" variant="outline" disabled={busy && !signingIn} onClick={signingIn
                ? () => { app.cancelConnect().catch(() => setError(LOAD_ERROR)); }
                : cancelEdit}>{signingIn ? 'Cancel sign-in' : 'Cancel'}</Button>
              <Button type="submit" disabled={!ready || busy}>{signingIn ? 'Waiting for GitHub…'
                : busy ? 'Checking access…' : manual ? 'Connect with token' : 'Continue to GitHub'}</Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            {!connection.available && <Alert variant="destructive"><AlertDescription>GitHub access is unavailable. Edit the connection to reconnect.</AlertDescription></Alert>}
            <TeammateAccess app={GITHUB} connection={connection} disabled={busy || confirming}
              onAccess={(teammate, allow) => act(() => window.conn.githubApp.setAccess({ expected: connection.id, teammate, allow }))} />
            {confirming && <p className="text-sm text-fg-2">Disconnect GitHub for all teammates?</p>}
            <DialogFooter>
              {confirming ? (
                <>
                  <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
                  <Button variant="destructive" disabled={busy}
                    onClick={() => act(() => window.conn.githubApp.disconnect(connection.id), onClose)}>Disconnect GitHub</Button>
                </>
              ) : (
                <>
                  <Button variant="ghost" disabled={busy} onClick={() => { setError(''); setConfirming(true); }}>Disconnect</Button>
                  <Button variant="outline" disabled={busy} onClick={() => {
                    setError('');
                    setRepo(connection.repo);
                    setCredential(connection.credential);
                    setManual(!signInConfigured && connection.auth !== 'browser');
                    setSetup(true);
                  }}>Edit connection</Button>
                  <Button disabled={busy} onClick={onClose}>Done</Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const GITHUB = {
  id: 'github', icon: 'siGithub', name: 'GitHub', description: 'Read issues and pull requests from one repository.',
  vendor: 'Conn', docs: 'https://github.com', signIn: 'Sign in with GitHub', capability: 'Read issues and pull requests',
};
const GMAIL = {
  id: 'gmail', icon: 'siGmail', name: 'Gmail', description: 'Search and read one mailbox for inbox triage.',
  vendor: 'Conn', docs: 'https://mail.google.com', signIn: 'Sign in with Google', capability: 'Search and read one mailbox',
};
const GOOGLE_CLIENTS = 'https://console.cloud.google.com/auth/clients';
const GMAIL_LOAD_ERROR = 'Could not read the Gmail connection.';

function TeammateAccess({ app, connection, disabled, onAccess }) {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const team = teammatesState().list;
  const heading = `${app.id}-teammate-access`;
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h3 id={heading} className="text-sm font-medium">Teammate access</h3>
      <p className="text-sm text-fg-2">
        Granted teammates can read this {app.id === 'gmail' ? 'mailbox' : 'repository'} from their next chat.
      </p>
      <div className="divide-y divide-line rounded-lg border border-line">
        {team.length ? team.map((mate) => (
          <div key={mate.id} className="flex items-center gap-2 px-3 py-2">
            <TeammateAvatar teammate={mate} size={24} />
            <span className="min-w-0 flex-1 truncate text-sm">{mate.name}</span>
            <Switch aria-label={`${app.name} access for ${mate.name}`}
              checked={connection.teammates.includes(mate.id)}
              disabled={disabled}
              onCheckedChange={(allow) => onAccess(mate.id, allow)} />
          </div>
        )) : <p className="p-3 text-sm text-fg-3">Create a teammate to grant access.</p>}
      </div>
    </section>
  );
}

function GmailDialog({ info, onChange, onClose }) {
  const { connection, available, signInConfigured } = info;
  const [setup, setSetup] = useState(!connection);
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const app = window.conn.gmailApp;
  const canSignIn = signInConfigured || connection?.available;

  async function act(operation, after) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await operation();
      if (result.error) {
        setError(result.error);
        return;
      }
      onChange(result);
      after?.();
    } catch {
      setError(GMAIL_LOAD_ERROR);
    } finally {
      setBusy(false);
      setAuthorizing(false);
    }
  }

  function connect(event) {
    event.preventDefault();
    if (!available || busy || !(canSignIn || custom)) return;
    const fields = new FormData(event.currentTarget);
    const clientId = fields.get('clientId')?.trim();
    const clientSecret = fields.get('clientSecret')?.trim();
    if (custom && !(clientId && clientSecret)) {
      setError('Enter both the Google OAuth client ID and client secret.');
      return;
    }
    setAuthorizing(true);
    act(() => app.connect({
      expected: connection?.id ?? null,
      ...(clientId && { clientId, clientSecret }),
    }), () => setSetup(false));
  }

  function cancel() {
    if (!connection) return onClose();
    setError('');
    setCustom(false);
    setSetup(false);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent showCloseButton={!busy} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{connection ? 'Manage Gmail' : 'Connect Gmail'}</DialogTitle>
          <DialogDescription>{setup ? 'Sign in with Google to grant Conn read-only access to one mailbox.'
            : `Connected mailbox ${connection.email}`}</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {setup ? (
          <form onSubmit={connect} className="flex flex-col gap-4">
            {custom && <FieldSet disabled={busy || !available}>
              <FieldLegend>Google OAuth credentials</FieldLegend>
              <FieldDescription>
                Enable the Gmail API in Google Cloud and create a Desktop app OAuth client.
              </FieldDescription>
              <FieldGroup className="gap-4">
                <Field>
                  <FieldLabel htmlFor="gmail-client-id">Client ID</FieldLabel>
                  <Input id="gmail-client-id" name="clientId" required maxLength={225}
                    autoComplete="off" spellCheck={false} placeholder="…apps.googleusercontent.com" />
                </Field>
                <Field>
                  <FieldLabel htmlFor="gmail-client-secret">Client secret</FieldLabel>
                  <Input id="gmail-client-secret" name="clientSecret" type="password" required
                    maxLength={256} autoComplete="off" spellCheck={false} />
                </Field>
              </FieldGroup>
              <Button type="button" variant="link" size="xs" className="self-start px-0"
                onClick={() => window.conn.links.openExternal(GOOGLE_CLIENTS)}>
                Open Google Cloud Console <ExternalLinkIcon data-icon="inline-end" />
              </Button>
            </FieldSet>}
            {!available && <Alert variant="destructive"><AlertDescription>Unlock the system keyring and reopen Conn.</AlertDescription></Alert>}
            {!custom && !canSignIn && <Alert><AlertDescription>Google sign-in is unavailable in this build.</AlertDescription></Alert>}
            {authorizing && <p role="status" className="text-sm text-fg-2">Finish signing in to Google in your browser.</p>}
            <DialogFooter>
              {!busy && <Button type="button" variant="ghost" onClick={() => { setError(''); setCustom(!custom); }}>
                {custom ? 'Use browser sign-in' : 'Use a custom OAuth client'}
              </Button>}
              <Button type="button" variant="outline" disabled={busy && !authorizing} onClick={authorizing
                ? () => { app.cancelConnect().catch(() => setError(GMAIL_LOAD_ERROR)); }
                : cancel}>{authorizing ? 'Cancel sign-in' : 'Cancel'}</Button>
              <Button type="submit" disabled={busy || !available || !(canSignIn || custom)}>
                {authorizing ? 'Waiting for Google…' : 'Continue to Google'}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            {!connection.available && <Alert variant="destructive"><AlertDescription>The Gmail credential is unavailable. Reconnect to restore access.</AlertDescription></Alert>}
            <TeammateAccess app={GMAIL} connection={connection} disabled={busy || confirming}
              onAccess={(teammate, allow) => act(() => app.setAccess({ expected: connection.id, teammate, allow }))} />
            {confirming && <p className="text-sm text-fg-2">Disconnect Gmail for all teammates and remove its credential from Vault?</p>}
            <DialogFooter>
              {confirming ? (
                <>
                  <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
                  <Button variant="destructive" disabled={busy}
                    onClick={() => act(() => app.disconnect(connection.id), onClose)}>Disconnect Gmail</Button>
                </>
              ) : (
                <>
                  <Button variant="ghost" disabled={busy} onClick={() => { setError(''); setConfirming(true); }}>Disconnect</Button>
                  <Button variant="outline" disabled={busy} onClick={() => { setError(''); setCustom(false); setSetup(true); }}>Reconnect</Button>
                  <Button disabled={busy} onClick={onClose}>Done</Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}


function TokenDialog({ app, catalog, onClose }) {
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const save = async (event) => {
    event.preventDefault();
    if (!token.trim() || busy) return;
    setBusy(true);
    setToken('');
    await catalog.addTokenMcp(app.id, token);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Connect {app.name}</DialogTitle>
          <DialogDescription>Paste a token. Conn checks it with {app.vendor} before saving it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="flex flex-col gap-4">
          <Field className="gap-1.5">
            <FieldLabel htmlFor="marketplace-app-token">{app.name} token</FieldLabel>
            <Input id="marketplace-app-token" type="password" value={token} autoComplete="off"
              onChange={(event) => setToken(event.target.value)} disabled={busy} required />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => catalog.openTokenPage(app.id)}>Create a token</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !token.trim()}>Connect</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Natives come first so RECOMMENDED's github finds Conn's own app rather than
// the gallery's GitHub MCP server.
const APPS = [
  { ...GITHUB, kind: 'native', category: 'developer' },
  { ...GMAIL, kind: 'native', category: 'communication' },
  ...MCP_GALLERY.map((entry) => ({ ...entry, kind: 'mcp' })),
];
const keyOf = (app) => `${app.kind}:${app.id}`;
const RECOMMENDED_APPS = RECOMMENDED.map((id) => APPS.find((app) => app.id === id)).filter(Boolean);
const SHOWN_CATEGORIES = CATEGORIES.filter((category) => APPS.some((app) => app.category === category.id));
const LABEL = Object.fromEntries(CATEGORIES.map((category) => [category.id, category.label]));
const PER_SECTION = 4;

// Where a gallery server stands. An add or a sign-in in flight comes first,
// since the listing only changes once it finishes. A server Conn has saved
// counts as connected until a chat reports otherwise.
function galleryState(entry, row, pending) {
  if (pending?.busy) return row ? 'signing-in' : 'adding';
  if (!row) return 'available';
  if (entry.auth === 'oauth' && (!row.signedIn || row.status === 'needs-auth')) return 'needs-sign-in';
  if (row.config?.tokenFrom && !row.signedIn) return 'cli-signed-out';
  if (row.status === 'failed') return 'failed';
  return 'connected';
}

function nativeState(info) {
  const connection = info?.connection;
  if (info?.error || (connection && !connection.available)) return 'failed';
  return connection ? 'connected' : 'available';
}

// What a row's right side shows in each state: a button that runs the state's
// action, a spinner, or a quiet status.
const SHOWS = {
  available: { button: 'Connect' },
  adding: { busy: 'Adding…' },
  'needs-sign-in': { button: 'Sign in' },
  'signing-in': { busy: 'Signing in…' },
  connected: { status: 'Connected', icon: CheckIcon },
  failed: { button: 'Reconnect' },
  'cli-signed-out': { status: 'Signed out', tone: 'text-needs' },
};

function RowEnd({ app, state, onAct }) {
  const shows = SHOWS[state];
  if (shows.button) {
    return (
      <Button size="sm" variant="secondary" className="h-8 min-w-[84px] shrink-0 rounded-full px-5 text-[13px]"
        aria-label={`${shows.button} ${app.name}`}
        data-tour={state === 'available' ? 'app-connect' : undefined}
        onClick={(event) => { event.stopPropagation(); onAct(); }}>
        {shows.button}
      </Button>
    );
  }
  if (shows.busy) {
    return <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-2"><Spinner className="size-3.5" /> {shows.busy}</span>;
  }
  const Icon = shows.icon;
  return (
    <span className={cn('flex shrink-0 items-center gap-1 text-xs', shows.tone || 'text-fg-2')}>
      {Icon && <Icon className="size-3.5" />} {shows.status}
    </span>
  );
}

const ROW = 'flex min-w-0 items-center gap-3.5 rounded-xl px-2 py-2.5';

// One line per app. Clicking anywhere but its button opens the app's page.
function AppRow({ app, state, note, onAct, onOpen }) {
  return (
    <div role="button" tabIndex={0} data-app={keyOf(app)} data-app-state={state} data-tour="app-row" title={app.description}
      className={cn(ROW, 'cursor-pointer hover:bg-hover')}
      onClick={onOpen} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(); }}>
      <BrandTile icon={app.icon} name={app.name} className="size-10 rounded-xl [&_svg]:size-5" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{app.name}</span>
        {note && <span className="block truncate text-failed text-xs" title={note}>{note}</span>}
      </span>
      <RowEnd app={app} state={state} onAct={onAct} />
    </div>
  );
}

// The category chips, with the ones that do not fit on one line in a More
// menu. A hidden copy of the row measures every chip.
function Chips({ value, onChange, options }) {
  const box = useRef(null);
  const sizer = useRef(null);
  const [fit, setFit] = useState(options.length);
  const ids = options.map(([id]) => id).join();

  useLayoutEffect(() => {
    const GAP = 6;
    const measure = () => {
      const widths = [...sizer.current.children].map((el) => el.offsetWidth);
      const more = widths.pop();
      const room = box.current.clientWidth;
      let used = -GAP;
      let n = 0;
      while (n < widths.length && used + GAP + widths[n] <= room) used += GAP + widths[n++];
      if (n < widths.length) {
        while (n > 1 && used + GAP + more > room) used -= GAP + widths[--n];
      }
      setFit(n);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [ids]);

  const chip = (on) => cn('h-8 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] transition-colors',
    on ? 'bg-foreground text-background' : 'bg-transparent text-fg-2 ring-1 ring-inset ring-line hover:text-foreground');
  const hidden = options.slice(fit);
  const hiddenOn = hidden.find(([id]) => id === value);
  return (
    <div ref={box} className="relative flex min-w-0 items-center gap-1.5" role="toolbar" aria-label="Filter apps" data-tour="apps-chips">
      {options.slice(0, fit).map(([id, label]) => (
        <button key={id} type="button" aria-pressed={id === value} className={chip(id === value)} onClick={() => onChange(id)}>{label}</button>
      ))}
      {!!hidden.length && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(chip(!!hiddenOn), 'flex items-center gap-1')}>
              {hiddenOn ? hiddenOn[1] : 'More'} <ChevronDownIcon className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {hidden.map(([id, label]) => <DropdownMenuItem key={id} onSelect={() => onChange(id)}>{label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <div ref={sizer} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 flex">
        {options.map(([id, label]) => <span key={id} className={chip(false)}>{label}</span>)}
        <span className={cn(chip(false), 'flex items-center gap-1')}>More <ChevronDownIcon className="size-3.5" /></span>
      </div>
    </div>
  );
}

function Section({ title, apps, more, onMore, row }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-2">
        <h2 className="font-medium text-[15px]">{title}</h2>
        {more && <Button variant="link" size="xs" className="h-auto px-0 text-fg-2" onClick={onMore}>View all</Button>}
      </div>
      <div className="grid gap-x-10 gap-y-1 @[640px]/catalog:grid-cols-2">{apps.map(row)}</div>
    </section>
  );
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function signInOf(app) {
  if (app.signIn) return app.signIn;
  return { oauth: `Sign in with ${app.vendor}`, none: 'No account needed', token: 'Token' }[app.auth];
}

function Share({ url }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button variant="secondary" className="rounded-full" aria-live="polite"
      onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(() => {})}>
      {copied ? <CheckIcon data-icon="inline-start" /> : <LinkIcon data-icon="inline-start" />}
      {copied ? 'Copied' : 'Share'}
    </Button>
  );
}

// The page's main button: the row's action at full size, or once nothing
// needs doing, what the app is with a menu to manage or remove it.
function DetailAction({ app, state, onAct, onManage, onDisconnect }) {
  const shows = SHOWS[state];
  if (shows.button) return <Button className="rounded-full px-5" onClick={onAct}>{shows.button}</Button>;
  if (shows.busy) return <Button className="rounded-full px-5" disabled><Spinner data-icon="inline-start" /> {shows.busy}</Button>;
  const Icon = shows.icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className={cn('rounded-full px-4', shows.tone)}>
          {Icon && <Icon data-icon="inline-start" />} {shows.status} <ChevronDownIcon data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onManage && <DropdownMenuItem onSelect={onManage}>Manage {app.name}</DropdownMenuItem>}
        {onDisconnect && <DropdownMenuItem variant="destructive" onSelect={onDisconnect}>Disconnect {app.name}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DetailList({ title, count, children }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="px-1 font-medium text-sm">{title} <span className="ml-1 text-fg-3 tabular-nums">{count}</span></h2>
      {children}
    </section>
  );
}

function DetailItem({ icon: Icon, name, description }) {
  return (
    <div className="flex items-start gap-3 px-4 py-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-fg-3" aria-hidden="true" />
      <div className="min-w-0">
        <div className="truncate text-[14px]">{name}</div>
        {description && <div className="truncate text-fg-2 text-xs" title={description}>{description}</div>}
      </div>
    </div>
  );
}

// One app's page: what it does, its tools and skills when Conn knows them, and
// where it comes from.
function AppDetail({ app, state, note, tools, skills, onBack, onAct, onManage, onDisconnect }) {
  useEscapeBack(onBack);
  const capabilities = [tools && plural(tools.length, 'tool'), skills.length && plural(skills.length, 'skill')].filter(Boolean);
  const info = [
    ['Capabilities', capabilities.join(', ') || app.capability || (state === 'connected' ? 'Shown once a chat uses it' : 'Shown once connected')],
    ['Developer', app.vendor],
    ['Category', LABEL[app.category]],
    ['Sign-in', signInOf(app)],
    ['Website', (
      <Button variant="link" size="xs" className="h-auto px-0" onClick={() => window.conn.links.openExternal(app.docs)}>
        {app.docs.replace(/^https:\/\/(www\.)?/, '')} <ExternalLinkIcon data-icon="inline-end" />
      </Button>
    )],
    ...(app.url ? [['Server', <span className="truncate font-mono text-xs">{app.url}</span>]] : []),
  ];
  return (
    <div data-slot="app-detail" data-app={keyOf(app)} data-app-state={state} className="flex min-h-0 flex-1 flex-col">
      <div className="flex-none pb-2">
        <Button variant="ghost" size="icon-sm" aria-label="Back to apps" title="Back to apps" data-tour="apps-back" onClick={onBack}><ChevronLeftIcon /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-1">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-4">
              <BrandTile icon={app.icon} name={app.name} className="size-14 rounded-2xl text-xl [&_svg]:size-8" />
              <h1 className="min-w-0 flex-1 truncate font-semibold text-[20px]">{app.name}</h1>
              <Share url={app.docs} />
              <DetailAction app={app} state={state} onAct={onAct} onManage={onManage} onDisconnect={onDisconnect} />
            </div>
            <p className="text-[14px] text-fg-2">{app.description}</p>
            {note && <p className="text-failed text-sm">{note}</p>}
          </div>
          <DetailList title="Tools" count={tools?.length ?? ''}>
            {tools?.length ? (
              <div className="divide-y divide-line rounded-xl border border-line">
                {tools.map((tool) => <DetailItem key={tool.name} icon={PlugIcon} name={tool.name} description={tool.description} />)}
              </div>
            ) : (
              <p className="px-1 text-[13px] text-fg-3">
                {app.kind === 'native' ? 'Conn gives this app’s tools to the teammates you grant it.'
                  : state === 'connected' ? 'Its tools show here once a chat has started with it.' : 'Connect to see its tools.'}
              </p>
            )}
          </DetailList>
          {!!skills.length && (
            <DetailList title="Skills" count={skills.length}>
              <div className="divide-y divide-line rounded-xl border border-line">
                {skills.map((skill) => <DetailItem key={skill.name} icon={BookOpenIcon} name={skill.name} description={skill.description} />)}
              </div>
            </DetailList>
          )}
          <section aria-label="Information" data-tour="app-info" className="flex flex-col gap-2">
            <h2 className="px-1 font-medium text-sm">Information</h2>
            <dl className="divide-y divide-line rounded-xl border border-line">
              {info.map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-6 px-4 py-2.5 text-[14px]">
                  <dt>{label}</dt>
                  <dd className="min-w-0 truncate text-right text-fg-2">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}

// Marketplace › Apps: every app Conn can connect, the gallery's MCP servers
// and Conn's own GitHub and Gmail apps, in one catalogue.
export function Apps({ catalog, query, setQuery }) {
  const [native, setNative] = useState({});
  const [open, setOpen] = useState(null);
  const [pasting, setPasting] = useState(null);
  const [filter, setFilter] = useState('all');
  const [detail, setDetail] = useState(null);
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useEffect(() => { startSkills(); }, []);

  function refresh() {
    window.conn.githubApp.status().catch(() => ({ error: LOAD_ERROR }))
      .then((github) => setNative((prev) => ({ ...prev, github })));
    window.conn.gmailApp.status().catch(() => ({ error: GMAIL_LOAD_ERROR }))
      .then((gmail) => setNative((prev) => ({ ...prev, gmail })));
  }
  useEffect(() => { refresh(); }, []);
  // The first time the catalogue is shown, its tour (tours.js).
  useEffect(() => { tourArea('apps'); }, []);

  const rows = new Map(catalog.mcp.filter((server) => server.scope === 'conn').map((server) => [server.name, server]));
  const stateOf = (app) => (app.kind === 'native'
    ? nativeState(native[app.id])
    : galleryState(app, rows.get(app.id), catalog.pending[app.id]));

  async function connect(app) {
    if (app.auth === 'token') {
      if (await catalog.cliSignedIn(app.id)) catalog.addTokenMcp(app.id);
      else setPasting(app);
      return;
    }
    const failed = await catalog.addGalleryMcp(app.id, { type: app.type || 'http', url: app.url });
    if (!failed && app.auth === 'oauth') catalog.authMcp(app.id);
  }
  const acts = {
    available: connect,
    'needs-sign-in': (app) => catalog.authMcp(app.id),
    failed: (app) => catalog.reconnectMcp(app.id),
  };
  const openNative = (app) => (native[app.id] && !native[app.id].error ? setOpen(app.id) : refresh());

  // What the row and the app's page both show and do for one app.
  const view = (app) => {
    const state = stateOf(app);
    if (app.kind === 'native') {
      return {
        state, note: native[app.id]?.error, onAct: () => openNative(app),
        onManage: state === 'connected' ? () => openNative(app) : null,
      };
    }
    const saved = rows.get(app.id);
    const pending = catalog.pending[app.id];
    const signedOut = state === 'cli-signed-out' && `Run ${app.token.login} to sign in again.`;
    return {
      state,
      note: pending?.error || saved?.error || signedOut,
      onAct: () => acts[state]?.(app),
      onDisconnect: saved && !pending?.busy ? () => catalog.removeMcp(app.id, 'conn') : null,
    };
  };
  const row = (app) => {
    const { state, note, onAct } = view(app);
    return <AppRow key={keyOf(app)} app={app} state={state} note={note} onAct={onAct} onOpen={() => setDetail(keyOf(app))} />;
  };
  const shown = APPS.find((app) => keyOf(app) === detail);

  const connected = APPS.filter((app) => stateOf(app) === 'connected');
  const searching = !!query.trim();
  const found = APPS.filter((app) => matches(query, app.name, app.description, LABEL[app.category]));
  const inCategory = (id) => found.filter((app) => app.category === id);
  let sections;
  if (filter === 'connected') {
    sections = [{ id: 'connected', title: 'Connected', apps: found.filter((app) => connected.includes(app)) }];
  } else if (filter === 'all') {
    sections = [
      ...(searching ? [] : [{ id: 'recommended', title: 'Recommended for you', apps: RECOMMENDED_APPS }]),
      ...SHOWN_CATEGORIES.map(({ id, label }) => ({ id, title: label, apps: inCategory(id), more: !searching })),
    ];
  } else {
    sections = [{ id: filter, title: LABEL[filter], apps: inCategory(filter) }];
  }
  sections = sections.filter((section) => section.apps.length);
  const chips = [['all', 'All'], ...SHOWN_CATEGORIES.map(({ id, label }) => [id, label])];

  // The catalogue stays mounted under an app's page, so Back finds its scroll
  // where it was.
  return (
    <>
      {shown && (
        <AppDetail app={shown} {...view(shown)} onBack={() => setDetail(null)}
          tools={shown.kind === 'mcp' ? rows.get(shown.id)?.toolList : null}
          skills={(skillsState().skills || []).filter((skill) => skill.apps?.some((a) => (a.id || a) === shown.id))} />
      )}
      <div className={cn('mx-auto flex min-h-0 w-full max-w-[960px] flex-1 flex-col', shown && 'hidden')}>
        <div className="flex flex-none flex-col gap-3 pb-4">
          <PageHead title="Connect apps" className="items-center pb-1">
            {!!connected.length && (
              <Button variant="ghost" size="sm" className="gap-2 text-fg-2" aria-pressed={filter === 'connected'}
                onClick={() => setFilter(filter === 'connected' ? 'all' : 'connected')}>
                <span className="flex">
                  {connected.slice(0, 4).map((app) => (
                    <BrandTile key={keyOf(app)} icon={app.icon} name={app.name}
                      className="-ml-1.5 size-5 rounded-md text-[10px] ring-2 ring-sheet first:ml-0 [&_svg]:size-3" />
                  ))}
                </span>
                {connected.length} connected <ChevronRightIcon />
              </Button>
            )}
          </PageHead>
          <SearchBox value={query} onChange={setQuery} placeholder="Search apps" className="ml-0 h-9 w-full" data-tour="apps-search" />
          <Chips value={filter} onChange={setFilter} options={chips} />
        </div>
        <div className="-mx-2 min-h-0 flex-1 overflow-y-auto pb-5">
          {sections.length ? (
            <div className="flex flex-col gap-9">
              {sections.map((section) => {
                const more = section.more && section.apps.length > PER_SECTION;
                return (
                  <Section key={section.id} title={section.title} row={row}
                    apps={more ? section.apps.slice(0, PER_SECTION) : section.apps}
                    more={more} onMore={() => setFilter(section.id)} />
                );
              })}
            </div>
          ) : <Empty>{searching ? `No apps match “${query.trim()}”.` : 'No apps here yet.'}</Empty>}
        </div>
      </div>
      {open === 'github' && <GithubDialog info={native.github} onChange={(github) => setNative((prev) => ({ ...prev, github }))} onClose={() => setOpen(null)} />}
      {open === 'gmail' && <GmailDialog info={native.gmail} onChange={(gmail) => setNative((prev) => ({ ...prev, gmail }))} onClose={() => setOpen(null)} />}
      {pasting && <TokenDialog app={pasting} catalog={catalog} onClose={() => setPasting(null)} />}
    </>
  );
}
