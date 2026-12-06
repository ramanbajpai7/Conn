/* Marketplace apps and their existing MCP connection controls. */
import { useEffect, useState } from 'react';
import { CheckIcon, KeyRoundIcon, PlusIcon, RefreshCwIcon, RotateCwIcon, TriangleAlertIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { BrandTile } from '@/components/brand-tile';
import { Empty, Pills, ROW, RowList, SearchBox, TabHeader, matches } from '@/components/catalog-layout';
import { MCP_GALLERY } from '../../../shared/mcp-gallery';
// Signing in to a CLI's own server happens in a shell, and the shells are the
// vanilla half's.
import { runCommand } from '../../app.js';

// A server's colour is its connection, and until a chat has run there is no
// connection to report: what the config says is all anyone knows.
const STATUS = {
  connected: ['bg-working', 'connected'],
  failed: ['bg-failed', 'failed'],
  'needs-auth': ['bg-needs', 'needs sign-in'],
  pending: ['bg-working/50', 'connecting'],
  disabled: ['bg-muted-foreground/40', 'off'],
  configured: ['bg-muted-foreground/40', 'configured'],
  absent: ['bg-muted-foreground/40', 'not in this chat'],
};

const BLANK = { name: '', scope: 'conn', type: 'stdio', command: '', url: '', env: '' };

function parsePairs(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return Object.keys(out).length ? out : undefined;
}

// A command line typed as one string. Quotes are the only nicety worth having:
// arguments with spaces in them are common enough in MCP launch lines.
function splitCommand(line) {
  const parts = line.match(/"[^"]*"|'[^']*'|\S+/g) || [];
  return parts.map((p) => (/^["'].*["']$/.test(p) ? p.slice(1, -1) : p));
}

function AddServer({ catalog, onDone }) {
  const [form, setForm] = useState(BLANK);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  // Select hands back the value on its own rather than an event.
  const pick = (k) => (value) => setForm({ ...form, [k]: value });
  const stdio = form.type === 'stdio';

  const submit = async (e) => {
    e.preventDefault();
    const [command, ...args] = splitCommand(form.command);
    const config = stdio
      ? { type: 'stdio', command, args, env: parsePairs(form.env) }
      : { type: form.type, url: form.url.trim(), headers: parsePairs(form.env) };
    await catalog.addMcp({ name: form.name.trim(), scope: form.scope, config });
    setForm(BLANK);
    onDone();
  };

  const ready = form.name.trim() && (stdio ? form.command.trim() : form.url.trim());

  return (
    <form onSubmit={submit} className="mb-3 rounded-[10px] border border-line bg-sheet p-4">
      <div className="flex gap-2">
        <Input value={form.name} onChange={set('name')} placeholder="name" className="h-8 flex-1" autoFocus />
        <Select value={form.type} onValueChange={pick('type')}>
          <SelectTrigger size="sm"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="stdio">stdio</SelectItem>
              <SelectItem value="http">http</SelectItem>
              <SelectItem value="sse">sse</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select value={form.scope} onValueChange={pick('scope')}>
          <SelectTrigger size="sm"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="conn">Conn, every agent</SelectItem>
              <SelectItem value="project">.mcp.json</SelectItem>
              <SelectItem value="user">yours</SelectItem>
              <SelectItem value="local">this folder</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <Input
        value={stdio ? form.command : form.url}
        onChange={set(stdio ? 'command' : 'url')}
        placeholder={stdio ? 'npx -y @scope/server --flag' : 'https://mcp.example.com/mcp'}
        className="mt-2 h-8 font-mono text-xs" />

      <Textarea
        value={form.env}
        onChange={set('env')}
        rows={2}
        placeholder={stdio ? 'API_KEY=… one per line' : 'Authorization=Bearer … one per line'}
        className="mt-2 min-h-0 resize-none py-1.5 font-mono text-xs" />

      <div className="mt-2 flex items-center gap-2">
        <Button type="submit" size="sm" variant="outline" className="h-7" disabled={!ready}>Add</Button>
        <Button type="button" size="sm" variant="ghost" className="h-7" onClick={onDone}>Cancel</Button>
        <span className="ml-auto text-muted-foreground text-xs">
          {form.scope === 'conn' ? 'every agent Conn runs; a Claude chat gets it now, others on the next chat'
            : form.scope === 'project' ? 'written to .mcp.json, shared with the repo'
            : form.scope === 'user' ? 'written to ~/.claude.json, every folder'
              : 'written to ~/.claude.json, this folder only'}
        </span>
      </div>
    </form>
  );
}

// Where a gallery server stands. An add or a sign-in in flight comes first,
// since the listing only changes once it finishes.
function galleryState(entry, row, pending) {
  if (pending?.busy) return row ? 'signing-in' : 'adding';
  if (!row) return 'available';
  if (entry.auth === 'oauth' && (!row.signedIn || row.status === 'needs-auth')) return 'needs-sign-in';
  if (row.config?.tokenFrom && !row.signedIn) return 'cli-signed-out';
  if (row.status === 'failed') return 'failed';
  return row.status === 'connected' ? 'connected' : 'added';
}

function RemoveButton({ name, onClick }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="size-7 p-0 text-muted-foreground hover:text-destructive"
      aria-label={`Remove ${name}`}
      title="Remove"
      onClick={onClick}>
      <XIcon className="size-3.5" />
    </Button>
  );
}

const SigningIn = () => (
  <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
    <Spinner className="size-3.5" /> Finish in your browser
  </span>
);

function TokenDialog({ entry, onClose, catalog }) {
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const save = async (event) => {
    event.preventDefault();
    if (!token.trim() || busy) return;
    setBusy(true);
    setToken('');
    await catalog.addTokenMcp(entry.id, token);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Add {entry.name}</DialogTitle>
          <DialogDescription>Use a token to set up the MCP connection for this app.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="flex flex-col gap-4">
          <Field className="gap-1.5">
            <FieldLabel htmlFor="marketplace-app-token">{entry.name} token</FieldLabel>
            <Input id="marketplace-app-token" type="password" value={token} autoComplete="off"
              onChange={(event) => setToken(event.target.value)} disabled={busy} required />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => catalog.openTokenPage(entry.id)}>Create a token</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !token.trim()}>Add app</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GalleryRow({ entry, row, pending, catalog, featured = false }) {
  const state = galleryState(entry, row, pending);
  const [viaCli, setViaCli] = useState(false);
  const [pasting, setPasting] = useState(false);

  useEffect(() => {
    if (!entry.token || state !== 'available') return undefined;
    let active = true;
    catalog.cliSignedIn(entry.id).then((signedIn) => { if (active) setViaCli(signedIn); }).catch(() => {});
    return () => { active = false; };
  }, [entry, state]);

  const add = () => {
    if (!entry.token) return catalog.addGalleryMcp(entry.id, { type: entry.type || 'http', url: entry.url });
    if (viaCli) return catalog.addTokenMcp(entry.id);
    setPasting(true);
  };
  const signedOut = state === 'cli-signed-out' && `Run ${entry.token.login} to sign in again.`;
  const note = pending?.error || row?.error || signedOut;
  return (
    <article
      data-app={entry.id}
      data-app-state={state}
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-line px-3.5 py-3',
        featured ? 'bg-list @[820px]/catalog:flex-col @[820px]/catalog:items-start @[820px]/catalog:p-4' : 'bg-sheet',
      )}>
      <div className={cn('flex min-w-0 flex-1 items-start gap-3', featured && '@[820px]/catalog:flex-col')}>
        <BrandTile icon={entry.icon} name={entry.name} />
        <div className="min-w-0">
          <h3 className={cn('break-words font-semibold text-[14px]', featured && 'text-base')}>{entry.name}</h3>
          <p className={cn('mt-0.5 text-[13px] leading-snug', note ? 'text-failed' : 'text-fg-2')} title={note || entry.description}>
            {note || entry.description}
          </p>
        </div>
      </div>
      <div className={cn('ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5', featured && '@[820px]/catalog:mt-1 @[820px]/catalog:ml-0')}>
        {state === 'available' && (
          <Button size="sm" variant={featured ? 'outline' : 'secondary'} aria-label={`Add ${entry.name}`} onClick={add}>
            <PlusIcon data-icon="inline-start" /> Add
          </Button>
        )}
        {state === 'adding' && <Button size="sm" variant="secondary" disabled><Spinner data-icon="inline-start" /> Adding</Button>}
        {state === 'needs-sign-in' && (
          <Button size="sm" variant="outline" onClick={() => catalog.authMcp(entry.id)}>
            <KeyRoundIcon data-icon="inline-start" /> Sign in
          </Button>
        )}
        {state === 'signing-in' && <SigningIn />}
        {state === 'cli-signed-out' && <span className="text-xs text-needs">Signed out</span>}
        {state === 'failed' && (
          <Button size="sm" variant="outline" onClick={() => catalog.reconnectMcp(entry.id)}>
            <TriangleAlertIcon data-icon="inline-start" className="text-needs" /> Reconnect
          </Button>
        )}
        {(state === 'connected' || state === 'added') && (
          <span className="flex items-center gap-1.5 text-xs text-fg-2">
            <CheckIcon className={cn('size-3.5', state === 'connected' && 'text-working')} />
            {state === 'connected' ? 'Connected' : 'Added'}
          </span>
        )}
        {row && !pending?.busy && <RemoveButton name={entry.name} onClick={() => catalog.removeMcp(entry.id, 'conn')} />}
      </div>
      {pasting && <TokenDialog entry={entry} catalog={catalog} onClose={() => setPasting(false)} />}
    </article>
  );
}

// A server set up some other way: from .mcp.json, ~/.claude.json, a plugin, or
// by hand into Conn's own list.
function ConfiguredRow({ s, pending, catalog }) {
  const [dot, label] = STATUS[s.status] || STATUS.configured;
  const error = pending?.error || s.error;
  // Conn's remote servers run behind a local proxy, so the session reports
  // them as plain processes and never says they need a sign-in. The button is
  // there for them until a token is.
  const signIn = s.status === 'needs-auth' || (s.scope === 'conn' && s.type !== 'stdio' && !s.signedIn);
  return (
    <div className={ROW}>
      <BrandTile name={s.name} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="font-medium text-[14px]">{s.name}</span>
          <span className="text-muted-foreground text-xs">{s.scope} · {s.type}{s.tools != null && ` · ${s.tools} tools`}</span>
        </div>
        <div className={cn('truncate text-[12.5px]', error ? 'text-destructive' : 'font-mono text-fg-2')} title={error || s.target}>
          {error || s.target}
        </div>
      </div>

      {pending?.busy ? <SigningIn /> : (
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {signIn && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5"
              title={s.scope === 'conn' ? 'Sign in to this server in your browser' : "Open a shell and run the CLI's sign-in for this server"}
              onClick={async () => {
                if (s.scope === 'conn') return catalog.authMcp(s.name);
                const command = await catalog.loginMcp(s.name);
                if (command) runCommand('runInTerminal', command);
              }}>
              <KeyRoundIcon className="size-3.5" /> Sign in
            </Button>
          )}
          {/* Reconnect only where there is something to reconnect to. A server
              the session never loaded answers "not found", and one waiting on
              sign-in answers "needs-auth". */}
          <Button
            size="sm"
            variant="ghost"
            className="size-7 p-0"
            aria-label={`Reconnect ${s.name}`}
            title={s.status === 'absent' ? 'This chat did not load this server; a new chat will'
              : s.status === 'needs-auth' ? 'Sign in first'
                : 'Reconnect'}
            disabled={s.status === 'absent' || s.status === 'needs-auth' || s.status === 'configured'}
            onClick={() => catalog.reconnectMcp(s.name)}>
            <RotateCwIcon className="size-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="size-7 p-0 text-muted-foreground hover:text-destructive"
            aria-label={`Remove ${s.name}`}
            title={s.removable ? 'Remove from the config' : `${s.scope} servers are not configured here`}
            disabled={!s.removable}
            onClick={() => catalog.removeMcp(s.name, s.scope)}>
            <XIcon className="size-3.5" />
          </Button>
        </div>
      )}

      <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs" title={s.error || label}>
        <span className={cn('size-2 rounded-full', dot)} /> {label}
      </span>
      <Checkbox
        checked={s.enabled}
        disabled={!s.editable}
        aria-label={`${s.enabled ? 'Disable' : 'Enable'} ${s.name}`}
        title={s.scope === 'conn' ? 'Conn starts every chat with this server'
          : !s.editable ? 'The browser tools this app provides'
            : s.enabled ? 'Stop using this server' : 'Use this server again'}
        onCheckedChange={(enabled) => catalog.toggleMcp(s.name, enabled === true)} />
    </div>
  );
}

const FEATURED = ['github', 'notion', 'linear'];
const CATEGORIES = [
  ['workspace', 'Work and planning', ['notion', 'linear', 'atlassian', 'clickup', 'todoist', 'airtable', 'granola', 'zapier']],
  ['build', 'Development', ['github', 'gitlab', 'sentry', 'jam', 'netlify', 'cloudflare-docs', 'context7', 'deepwiki']],
  ['data', 'Data and research', ['supabase', 'neon', 'prisma', 'huggingface', 'posthog', 'exa']],
  ['design', 'Design and files', ['canva', 'miro', 'webflow', 'wix', 'dropbox']],
  ['business', 'Sales and support', ['intercom', 'stripe', 'paypal', 'square']],
];
const CATEGORY_OF = new Map(CATEGORIES.flatMap(([category, , ids]) => ids.map((id) => [id, category])));
const FILTERS = [['all', 'All apps'], ...CATEGORIES.map(([id, label]) => [id, label])];
const GALLERY_IDS = new Set(MCP_GALLERY.map((g) => g.id));

function AppSection({ title, children, featured = false }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className={cn('grid gap-2.5', featured ? '@[820px]/catalog:grid-cols-3' : '@[640px]/catalog:grid-cols-2')}>
        {children}
      </div>
    </section>
  );
}

export function Servers({ catalog, query, setQuery }) {
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState('all');

  const ours = new Map(catalog.mcp.filter((server) => server.scope === 'conn').map((server) => [server.name, server]));
  const gallery = MCP_GALLERY.filter((entry) => matches(query, entry.name, entry.description));
  const added = gallery.filter((entry) => ours.has(entry.id));
  const available = gallery.filter((entry) => !ours.has(entry.id) && (filter === 'all' || CATEGORY_OF.get(entry.id) === filter));
  const featured = !query.trim() && filter === 'all'
    ? FEATURED.map((id) => available.find((entry) => entry.id === id)).filter(Boolean)
    : [];
  const browse = available.filter((entry) => !featured.includes(entry));
  const configured = catalog.mcp
    .filter((server) => !(server.scope === 'conn' && GALLERY_IDS.has(server.name)))
    .filter((server) => matches(query, server.name, server.target));

  const app = (entry, standout = false) => (
    <GalleryRow key={entry.id} entry={entry} row={ours.get(entry.id)} pending={catalog.pending[entry.id]} catalog={catalog} featured={standout} />
  );
  const browseTitle = filter === 'all' ? 'Browse apps' : CATEGORIES.find(([id]) => id === filter)?.[1];
  return (
    <>
      <TabHeader title="Apps" subtitle="Add the tools and services you use in Conn chats.">
        <SearchBox value={query} onChange={setQuery} placeholder="Search apps" className="ml-0 w-auto flex-1" />
        <Button size="sm" variant="outline" aria-expanded={adding} onClick={() => setAdding((open) => !open)}>
          <PlusIcon data-icon="inline-start" /> Add custom
        </Button>
        <Button size="icon-sm" variant="ghost" title="Refresh app statuses" aria-label="Refresh app statuses" onClick={catalog.refresh}>
          <RefreshCwIcon />
        </Button>
      </TabHeader>

      <div className="min-h-0 flex-1 overflow-y-auto pr-1 pb-5">
        <div className="flex flex-col gap-6">
          {adding && <AddServer catalog={catalog} onDone={() => setAdding(false)} />}
          {!!added.length && <AppSection title="Your apps">{added.map((entry) => app(entry))}</AppSection>}
          {!!featured.length && <AppSection title="Featured apps" featured>{featured.map((entry) => app(entry, true))}</AppSection>}
          <div className="flex flex-col gap-3">
            <Pills value={filter} onChange={setFilter} options={FILTERS} />
            {browse.length > 0 ? (
              <AppSection title={browseTitle}>
                {browse.map((entry) => app(entry))}
              </AppSection>
            ) : <Empty>{added.length ? 'No additional apps match these filters.' : 'No apps match these filters.'}</Empty>}
          </div>
          {(!query.trim() || configured.length > 0) && (
            <section aria-label="MCP servers" className="flex flex-col gap-3 border-t border-line pt-4">
              <h2 className="text-sm font-semibold">MCP servers</h2>
              {!!configured.length && (
                <RowList>
                  {configured.map((server) => <ConfiguredRow key={`${server.scope}:${server.name}`} s={server} pending={catalog.pending[server.name]} catalog={catalog} />)}
                </RowList>
              )}
              {!query.trim() && (
                <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
                  <Checkbox checked={catalog.connectors} onCheckedChange={(on) => catalog.setConnectors(on === true)} />
                  Use connectors from your Claude account
                </label>
              )}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
