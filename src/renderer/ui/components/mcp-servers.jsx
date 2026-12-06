/* Manage MCP servers that are already configured, or add one by hand. */
import { useState } from 'react';
import { KeyRoundIcon, PlusIcon, RefreshCwIcon, RotateCwIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { BrandTile } from '@/components/brand-tile';
import { Empty, ROW, RowList, SearchBox, TabHeader, matches } from '@/components/catalog-layout';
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

const SigningIn = () => (
  <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
    <Spinner className="size-3.5" /> Finish in your browser
  </span>
);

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

export function Servers({ catalog, query, setQuery }) {
  const [adding, setAdding] = useState(false);
  const configured = catalog.mcp.filter((server) => matches(query, server.name, server.target));

  return (
    <>
      <TabHeader title="MCP servers" subtitle="Manage servers configured for your chats.">
        <SearchBox value={query} onChange={setQuery} placeholder="Search servers" className="ml-0 w-auto flex-1" />
        <Button size="sm" variant="outline" aria-expanded={adding} onClick={() => setAdding((open) => !open)}>
          <PlusIcon data-icon="inline-start" /> Add custom
        </Button>
        <Button size="icon-sm" variant="ghost" title="Refresh server statuses" aria-label="Refresh server statuses" onClick={catalog.refresh}>
          <RefreshCwIcon />
        </Button>
      </TabHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1 pb-5">
        {adding && <AddServer catalog={catalog} onDone={() => setAdding(false)} />}
        {configured.length ? (
          <RowList>
            {configured.map((server) => <ConfiguredRow key={`${server.scope}:${server.name}`} s={server} pending={catalog.pending[server.name]} catalog={catalog} />)}
          </RowList>
        ) : <Empty>{query.trim() ? 'No servers match this search.' : 'No MCP servers configured.'}</Empty>}
        <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
          <Checkbox checked={catalog.connectors} onCheckedChange={(on) => catalog.setConnectors(on === true)} />
          Use connectors from your Claude account
        </label>
      </div>
    </>
  );
}
