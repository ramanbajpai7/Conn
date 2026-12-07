import { useEffect, useState, useSyncExternalStore } from 'react';
import { CheckIcon, ExternalLinkIcon, LockKeyholeIcon, PlusIcon, RefreshCwIcon } from 'lucide-react';

import { AppCard } from '@/components/catalog-layout';
import { CopyButton } from '@/components/copy-button';
import { PageHead } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { getTeammatesVersion, subscribeTeammates, teammatesState } from '../shell/teammates-store';
import { repositoryOf } from '../../../shared/github-tool.js';

const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new';
const LOAD_ERROR = 'Could not read the GitHub connection.';

function ConnectionCard({ app, info, onOpen }) {
  const connection = info?.connection;
  const note = info?.error || (connection && !connection.available ? 'The Vault credential is unavailable.' : '');
  return (
    <AppCard
      entry={{ ...app, description: connection?.repo || connection?.email || app.description }}
      state={connection ? connection.available ? 'connected' : 'unavailable' : 'available'}
      note={note}>
      {connection?.available && (
        <span className="flex items-center gap-1 text-xs text-fg-2"><CheckIcon className="size-3.5 text-working" /> Connected</span>
      )}
      <Button
        size="sm"
        variant="outline"
        aria-label={`${connection ? 'Manage' : 'Connect'} ${app.name}`}
        disabled={!info || !!info.error}
        onClick={onOpen}>
        {!connection && <PlusIcon data-icon="inline-start" />}
        {connection ? 'Manage' : 'Connect'}
      </Button>
    </AppCard>
  );
}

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

const GITHUB = { id: 'github', icon: 'siGithub', name: 'GitHub', description: 'Read issues and pull requests from one repository.' };
const GMAIL = { id: 'gmail', icon: 'siGmail', name: 'Gmail', description: 'Search and read one mailbox for inbox triage.' };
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

export function Apps() {
  const [github, setGithub] = useState(null);
  const [gmail, setGmail] = useState(null);
  const [open, setOpen] = useState(null);

  function refresh() {
    window.conn.githubApp.status().then(setGithub).catch(() => setGithub({ error: LOAD_ERROR }));
    window.conn.gmailApp.status().then(setGmail).catch(() => setGmail({ error: GMAIL_LOAD_ERROR }));
  }

  useEffect(() => { refresh(); }, []);

  return (
    <>
      <PageHead title="Apps" className="max-w-xl">
        <Button size="icon-sm" variant="ghost" title="Refresh app status" aria-label="Refresh app status" onClick={refresh}>
          <RefreshCwIcon />
        </Button>
      </PageHead>
      <div className="flex w-full max-w-xl flex-col gap-2">
        <ConnectionCard app={GITHUB} info={github} onOpen={() => setOpen('github')} />
        <ConnectionCard app={GMAIL} info={gmail} onOpen={() => setOpen('gmail')} />
      </div>
      {open === 'github' && <GithubDialog info={github} onChange={setGithub} onClose={() => setOpen(null)} />}
      {open === 'gmail' && <GmailDialog info={gmail} onChange={setGmail} onClose={() => setOpen(null)} />}
    </>
  );
}
