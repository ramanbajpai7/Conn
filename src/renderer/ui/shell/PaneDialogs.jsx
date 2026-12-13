// The browser pane menu's two dialogs: Clear browsing data, and Import
// cookies from Chrome. Both act on the one tab the menu was opened from.
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { usePaneCover } from './Shell';
import { clearRecents } from './browser-store';
import { toast } from './toast.jsx';

const act = (action, arg, tab) => window.conn.browser.action(action, arg, tab);

const KINDS = [
  { id: 'history', label: 'Browsing history', hint: "This tab's back and forward, and the address bar's recent pages" },
  { id: 'cookies', label: 'Cookies', hint: 'Signs you out of sites in this store' },
  { id: 'cache', label: 'Cached files', hint: 'Pages and images saved to load faster' },
];

export function ClearDataDialog({ tab, open, onOpenChange }) {
  usePaneCover(open);
  const [picked, setPicked] = useState({ history: true, cookies: false, cache: true });
  const [busy, setBusy] = useState(false);
  const any = Object.values(picked).some(Boolean);

  const clear = async () => {
    setBusy(true);
    for (const k of KINDS) {
      if (!picked[k.id]) continue;
      if (k.id === 'history') clearRecents();
      await act('clearData', k.id, tab);
    }
    setBusy(false);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-slot="clear-browsing-data">
        <DialogHeader>
          <DialogTitle>Clear browsing data</DialogTitle>
          <DialogDescription>From the preview&apos;s browser. This cannot be undone.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {KINDS.map((k) => (
            <label key={k.id} className="flex items-start gap-3 text-sm">
              <Checkbox
                className="mt-0.5"
                checked={!!picked[k.id]}
                onCheckedChange={(v) => setPicked((p) => ({ ...p, [k.id]: !!v }))} />
              <span className="flex flex-col">
                {k.label}
                <span className="text-xs text-muted-foreground">{k.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" disabled={!any || busy} onClick={clear}>Clear data</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* Pick a Chrome or Chromium profile, then the sites whose cookies come over.
   Listing sites reads host names only; the keyring is asked, and values
   decrypted, only on Import, which the text above the button says. */
export function ImportCookiesDialog({ tab, open, onOpenChange }) {
  usePaneCover(open);
  const [profiles, setProfiles] = useState(null);
  const [profile, setProfile] = useState(null);
  const [sites, setSites] = useState(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState(() => new Set());
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProfiles(null); setProfile(null); setSites(null); setError(''); setChosen(new Set()); setFilter('');
    act('chromeProfiles').then((list) => setProfiles(Array.isArray(list) ? list : []));
  }, [open]);

  useEffect(() => {
    if (!profile) return;
    setSites(null); setError(''); setChosen(new Set());
    act('chromeSites', { browser: profile.browser, profile: profile.profile }).then((res) => {
      if (res?.error) setError(res.error);
      else setSites(res.sites || []);
    });
  }, [profile]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (sites || []).filter((s) => !q || s.site.includes(q));
  }, [sites, filter]);

  const toggle = (site, on) => setChosen((prev) => {
    const next = new Set(prev);
    if (on) next.add(site); else next.delete(site);
    return next;
  });

  const run = async () => {
    setBusy(true);
    const res = await act('importCookies', { browser: profile.browser, profile: profile.profile, sites: [...chosen] }, tab);
    setBusy(false);
    if (res?.error) { setError(res.error); return; }
    onOpenChange(false);
    const skipped = res.skipped ? ` ${res.skipped} could not be read.` : '';
    toast(`Imported ${res.imported} cookie${res.imported === 1 ? '' : 's'}`, (res.note || 'Reload the page to use them.') + skipped);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] flex-col sm:max-w-lg" data-slot="import-cookies">
        <DialogHeader>
          <DialogTitle>Import cookies from Chrome</DialogTitle>
          <DialogDescription>
            Copies the chosen sites&apos; cookies into this preview, so you stay signed in. Chrome itself is not changed.
          </DialogDescription>
        </DialogHeader>

        {profiles === null && <p className="text-sm text-muted-foreground">Looking for profiles…</p>}
        {profiles?.length === 0 && (
          <p className="text-sm text-muted-foreground">No Chrome or Chromium profile was found in ~/.config.</p>
        )}
        {profiles?.length > 0 && (
          <div className="flex flex-wrap gap-1.5" data-slot="import-profiles">
            {profiles.map((p) => {
              const on = profile?.browser === p.browser && profile?.profile === p.profile;
              return (
                <Button key={`${p.browser}/${p.profile}`} size="sm" variant={on ? 'default' : 'outline'} onClick={() => setProfile(p)}>
                  {p.name}
                  <span className="text-xs opacity-70">{p.browserLabel}</span>
                </Button>
              );
            })}
          </div>
        )}

        {profile && sites === null && !error && <p className="text-sm text-muted-foreground">Reading sites…</p>}
        {sites && (
          <>
            <Input placeholder="Filter sites" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <ScrollArea className="min-h-0 flex-1 rounded-md border" style={{ maxHeight: 280 }}>
              <div className="flex flex-col p-1" data-slot="import-sites">
                {shown.map((s) => (
                  <label key={s.site} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent">
                    <Checkbox checked={chosen.has(s.site)} onCheckedChange={(v) => toggle(s.site, !!v)} />
                    <span className="truncate">{s.site}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{s.count}</span>
                  </label>
                ))}
                {!shown.length && <p className="px-2 py-1 text-sm text-muted-foreground">No sites match.</p>}
              </div>
            </ScrollArea>
            <p className="text-xs text-muted-foreground">
              Chrome locks most cookies with a password in your system keyring. Importing asks the keyring for it once
              (through secret-tool), and only the sites you ticked are read.
            </p>
          </>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!chosen.size || busy} onClick={run}>
            Import {chosen.size ? `${chosen.size} site${chosen.size === 1 ? '' : 's'}` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
