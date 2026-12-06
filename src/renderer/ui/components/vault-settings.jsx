import { useEffect, useRef, useState } from 'react';
import { KeyRoundIcon, LockKeyholeIcon, PlusIcon } from 'lucide-react';

import { Group } from '@/components/page';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

const LOAD_ERROR = 'Could not open the vault.';

function CredentialDialog({ action, onClose, onSaved }) {
  const { entry, kind } = action;
  const deleting = kind === 'delete';
  const replacing = kind === 'replace';
  const password = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let result;
      if (deleting) {
        result = await window.conn.vault.remove(entry.id);
      } else {
        const secret = password.current.value;
        password.current.value = '';
        const name = new FormData(event.currentTarget).get('name');
        result = await window.conn.vault.save({ id: entry?.id, name, secret });
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      await onSaved();
    } catch {
      setError(deleting ? 'Could not delete the credential.' : 'Could not save the credential.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent showCloseButton={!busy} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{deleting ? 'Delete credential?' : replacing ? 'Replace credential' : 'Add credential'}</DialogTitle>
          <DialogDescription>
            {deleting
              ? `“${entry.name}” will be removed from this vault.`
              : replacing ? 'Enter the new value for this credential.' : 'Save a token, password, or API key for use in Conn.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {!deleting && (
            <FieldGroup className="gap-4">
              <Field data-disabled={busy}>
                <FieldLabel htmlFor="vault-name">Name</FieldLabel>
                <Input id="vault-name" name="name" required maxLength={80} disabled={busy} autoComplete="off" defaultValue={entry?.name} placeholder="GitHub work token" />
              </Field>
              <Field data-disabled={busy}>
                <FieldLabel htmlFor="vault-secret">{replacing ? 'New value' : 'Secret value'}</FieldLabel>
                <Input
                  id="vault-secret" ref={password} type="password" required maxLength={16384}
                  autoComplete="off" spellCheck={false} disabled={busy}
                />
              </Field>
            </FieldGroup>
          )}
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={deleting ? 'destructive' : 'default'} disabled={busy}>
              {deleting ? 'Delete credential' : 'Save credential'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VaultSettings() {
  const [result, setResult] = useState(null);
  const [action, setAction] = useState(null);
  const add = useRef(null);
  const opener = useRef(null);

  async function load() {
    const next = await window.conn.vault.list().catch(() => ({ error: LOAD_ERROR }));
    setResult(next);
  }

  useEffect(() => { load(); }, []);

  function start(event, next) {
    opener.current = event.currentTarget;
    setAction(next);
  }

  function close() {
    setAction(null);
    requestAnimationFrame(() => {
      const target = opener.current?.isConnected ? opener.current : add.current;
      target?.focus();
    });
  }

  return (
    <div data-slot="vault-settings">
      {result && !result.available && (
        <Alert variant="destructive" className="mb-5">
          <LockKeyholeIcon />
          <AlertTitle>{result.error || 'Secure storage is unavailable'}</AlertTitle>
          <AlertDescription>
            {result.error ? (
              <Button size="sm" variant="outline" onClick={load}>Try again</Button>
            ) : <p>Unlock or enable your system keyring and reopen Conn to save credentials.</p>}
          </AlertDescription>
        </Alert>
      )}
      <Group
        label="Credentials"
        note="Secrets are encrypted with this computer’s system credential storage."
        action={
          <Button ref={add} size="sm" disabled={!result?.available} onClick={(event) => start(event, { kind: 'add' })}>
            <PlusIcon data-icon="inline-start" />
            Add credential
          </Button>
        }>
        {result?.entries?.map((entry) => (
          <div key={entry.id} data-credential={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <KeyRoundIcon className="size-4 shrink-0 text-fg-3" />
              <span className="break-words [overflow-wrap:anywhere]">{entry.name}</span>
            </div>
            <div className="flex items-center gap-1">
              {!entry.app && (
                <Button
                  size="xs" variant="ghost" aria-label={`Replace ${entry.name}`}
                  disabled={!result.available || entry.unreadable}
                  onClick={(event) => start(event, { kind: 'replace', entry })}>
                  Replace
                </Button>
              )}
              <Button size="xs" variant="ghost" aria-label={`Delete ${entry.name}`} onClick={(event) => start(event, { kind: 'delete', entry })}>
                Delete
              </Button>
            </div>
          </div>
        ))}
        {!result?.entries?.length && (
          <p className="px-3 py-3 text-sm text-fg-3">
            {result?.error ? 'Credential list unavailable.' : result ? 'No credentials saved.' : 'Loading credentials…'}
          </p>
        )}
      </Group>
      {action && <CredentialDialog action={action} onClose={close} onSaved={async () => { await load(); close(); }} />}
    </div>
  );
}
