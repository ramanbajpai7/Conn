import { useEffect, useState, useSyncExternalStore } from 'react';
import { CheckIcon, ExternalLinkIcon, LockKeyholeIcon, PlusIcon, RefreshCwIcon } from 'lucide-react';

import { AppCard } from '@/components/catalog-layout';
import { PageHead } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { getTeammatesVersion, subscribeTeammates, teammatesState } from '../shell/teammates-store';
import { repositoryOf } from '../../../shared/github-tool.js';

const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new';
const LOAD_ERROR = 'Could not read the GitHub connection.';

function GithubCard({ info, onOpen }) {
  const connection = info?.connection;
  const note = info?.error || (connection && !connection.available ? 'The Vault credential is unavailable.' : '');
  return (
    <AppCard
      entry={{
        id: 'github', icon: 'siGithub', name: 'GitHub',
        description: connection?.repo || 'Read issues and pull requests from one repository.',
      }}
      state={connection ? connection.available ? 'connected' : 'unavailable' : 'available'}
      note={note}>
      {connection?.available && (
        <span className="flex items-center gap-1 text-xs text-fg-2"><CheckIcon className="size-3.5 text-working" /> Connected</span>
      )}
      <Button
        size="sm"
        variant="outline"
        aria-label={connection ? 'Manage GitHub' : 'Connect GitHub'}
        disabled={!info || !!info.error}
        onClick={onOpen}>
        {!connection && <PlusIcon data-icon="inline-start" />}
        {connection ? 'Manage' : 'Connect'}
      </Button>
    </AppCard>
  );
}

function GithubDialog({ connection, onChange, onClose }) {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const [setup, setSetup] = useState(!connection);
  const [vault, setVault] = useState(null);
  const [credential, setCredential] = useState(connection?.credential || '');
  const [repo, setRepo] = useState(connection?.repo || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const team = teammatesState().list;
  const entries = vault?.entries?.filter((entry) => !entry.unreadable) || [];
  const selected = entries.some((entry) => entry.id === credential) ? credential : '';
  const ready = vault?.available && selected && repositoryOf(repo);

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
    }
  }

  function connect(event) {
    event.preventDefault();
    if (!ready) return;
    act(() => window.conn.githubApp.connect({ credential: selected, repo, expected: connection?.id ?? null }), () => setSetup(false));
  }

  function cancelEdit() {
    if (!connection) return onClose();
    setSetup(false);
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
            {setup ? 'Connect one repository using a Vault credential with read access to Issues and Pull requests.'
              : `Signed in as ${connection.login} for ${connection.repo}.`}
          </DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {setup ? (
          <form onSubmit={connect} className="flex flex-col gap-4">
            <FieldGroup className="gap-4">
              <Field data-disabled={busy || !vault?.available}>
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
                {vault?.error && <FieldDescription>{vault.error}</FieldDescription>}
                {vault && !vault.error && !vault.available && <FieldDescription>Unlock the system keyring and reopen Conn.</FieldDescription>}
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
              </Field>
              <Field data-disabled={busy}>
                <FieldLabel htmlFor="github-repository">Repository</FieldLabel>
                <Input id="github-repository" value={repo} placeholder="owner/repository" required disabled={busy}
                  maxLength={140} autoComplete="off" spellCheck={false} onChange={(event) => setRepo(event.target.value)} />
                {connection && repositoryOf(repo) && repo.trim().toLowerCase() !== connection.repo.toLowerCase() && (
                  <FieldDescription>Changing the repository clears teammate access.</FieldDescription>
                )}
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={cancelEdit}>Cancel</Button>
              <Button type="submit" disabled={!ready || busy}>{busy ? 'Checking access…' : connection ? 'Save connection' : 'Connect GitHub'}</Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            {!connection.available && <Alert variant="destructive"><AlertDescription>The Vault credential is unavailable. Edit the connection to choose another.</AlertDescription></Alert>}
            <section aria-labelledby="github-teammate-access" className="flex flex-col gap-2">
              <h3 id="github-teammate-access" className="text-sm font-medium">Teammate access</h3>
              <p className="text-sm text-fg-2">Granted teammates can read this repository from their next chat.</p>
              <div className="divide-y divide-line rounded-lg border border-line">
                {team.length ? team.map((mate) => (
                  <div key={mate.id} className="flex items-center gap-2 px-3 py-2">
                    <TeammateAvatar teammate={mate} size={24} />
                    <span className="min-w-0 flex-1 truncate text-sm">{mate.name}</span>
                    <Switch
                      aria-label={`GitHub access for ${mate.name}`}
                      checked={connection.teammates.includes(mate.id)}
                      disabled={busy || confirming}
                      onCheckedChange={(allow) => act(() => window.conn.githubApp.setAccess({
                        expected: connection.id, teammate: mate.id, allow,
                      }))} />
                  </div>
                )) : <p className="p-3 text-sm text-fg-3">Create a teammate to grant access.</p>}
              </div>
            </section>
            {confirming && <p className="text-sm text-fg-2">Disconnect GitHub for all teammates? The token stays in your Vault.</p>}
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
                  <Button variant="outline" disabled={busy} onClick={() => { setError(''); setSetup(true); }}>Edit connection</Button>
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
  const [open, setOpen] = useState(false);

  async function refresh() {
    setGithub(await window.conn.githubApp.status().catch(() => ({ error: LOAD_ERROR })));
  }

  useEffect(() => { refresh(); }, []);

  return (
    <>
      <PageHead title="Apps" className="max-w-xl">
        <Button size="icon-sm" variant="ghost" title="Refresh app status" aria-label="Refresh app status" onClick={refresh}>
          <RefreshCwIcon />
        </Button>
      </PageHead>
      <div className="w-full max-w-xl">
        <GithubCard info={github} onOpen={() => setOpen(true)} />
      </div>
      {open && <GithubDialog connection={github?.connection} onChange={setGithub} onClose={() => setOpen(false)} />}
    </>
  );
}
