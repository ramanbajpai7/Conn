/* Settings: how the app behaves, in a modal over whatever is on screen. The
   nav splits it into what is yours, what belongs to this machine and the
   agents; each section is a title over card groups of rows. The box at the
   top of the nav searches every section's rows. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { SearchIcon, SquareTerminalIcon, XIcon } from 'lucide-react';

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { NavItem, NavLabel, PageHead, PageNav, SETTINGS_COLUMN } from '@/components/page';
import { ProviderLogo } from '@/components/provider-logo';
import { cn } from '@/lib/utils';
import { ABOUT, PROVIDERS, SETTINGS_GROUPS, SETTINGS_SECTIONS, SettingsPanel, updatesBehind } from '@/components/settings-panel';
import { searchSettings } from '@/components/settings-search';
import { focusDialog, modalStore } from '../shell/modal-store';

// The section on screen while Settings is open.
export const settingsModal = modalStore();

const Dot = () => <span className="size-2 shrink-0 rounded-full bg-info" />;

const titleOf = (section) => SETTINGS_SECTIONS.find(([id]) => id === section)?.[1] || 'Settings';

export function SettingsDialog(props) {
  const section = settingsModal.use();
  return (
    <Dialog open={section !== null} onOpenChange={(next) => { if (!next) settingsModal.close(); }}>
      <DialogContent
        data-slot="settings-dialog"
        className="flex h-[min(88vh,960px)] gap-0 overflow-hidden bg-sheet p-0 sm:max-w-[min(92vw,1080px)]"
        onOpenAutoFocus={focusDialog}>
        <DialogTitle className="sr-only">Settings</DialogTitle>
        {section !== null && <SettingsPage section={section} {...props} />}
      </DialogContent>
    </Dialog>
  );
}

/* The CLIs share one nav entry; this strip under the title moves between
   them. The one new chats start on says so. */
function CliTabs({ provider, updates, agent }) {
  return (
    <div role="tablist" aria-label="Agent CLIs" data-slot="settings-cli-tabs" className="-mt-2 mb-6 flex flex-wrap gap-1.5">
      {Object.entries(PROVIDERS).map(([id, p]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === provider}
          data-cli={id}
          onClick={() => settingsModal.open(`agent-${id}`)}
          className={cn(
            'flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] text-fg-2 transition-colors hover:bg-hover hover:text-foreground',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5',
            id === provider && 'border-transparent bg-hover font-medium text-foreground',
          )}>
          <ProviderLogo id={id} />
          {p.label}
          {agent.provider === id && <span className="text-[11px] text-fg-3">default</span>}
          {updates[id]?.behind && <Dot />}
        </button>
      ))}
    </div>
  );
}

function SettingsPage({ section, settings, set, reset, agent, updates }) {
  const panel = useRef(null);
  const [query, setQuery] = useState('');
  // The row a search hit named, picked out once its section is drawn.
  const [wanted, setWanted] = useState(null);

  useEffect(() => { updates.check(); }, []);
  useEffect(() => { panel.current?.scrollTo?.(0, 0); }, [section]);

  useEffect(() => {
    if (!wanted || wanted.id !== section) return undefined;
    let tries = 0;
    let timer = null;
    const look = () => {
      const want = wanted.row.toLowerCase();
      const el = [...(panel.current?.querySelectorAll('[data-slot=field-label], h3, [data-slot=cli-install] > button') || [])]
        .find((n) => n.textContent.toLowerCase().includes(want));
      if (!el) {
        if (tries++ < 20) timer = setTimeout(look, 100);
        return;
      }
      const row = el.closest('[data-slot=field]') || el;
      row.scrollIntoView({ block: 'center' });
      row.setAttribute('data-flash', '');
      timer = setTimeout(() => row.removeAttribute('data-flash'), 1600);
      setWanted(null);
    };
    look();
    return () => clearTimeout(timer);
  }, [wanted, section]);

  const provider = section?.startsWith('agent-') ? section.slice(6) : null;
  const note = (id) => {
    if (id === 'updates') return updatesBehind(updates) && <Dot />;
    if (id === 'clis') return Object.keys(PROVIDERS).some((p) => updates[p]?.behind) && <Dot />;
    return null;
  };
  const item = ([id, label, icon]) => (
    <NavItem key={id} on={section === id} icon={icon} label={label} note={note(id)} onClick={() => settingsModal.open(id)} />
  );
  const hits = useMemo(() => searchSettings(query, SETTINGS_SECTIONS), [query]);
  const go = (hit) => {
    settingsModal.open(hit.id);
    setWanted(hit.row ? { id: hit.id, row: hit.row } : null);
  };

  return (
    <div data-slot="settings-page" className="flex min-h-0 min-w-0 flex-1 text-foreground">
      <PageNav title="Settings">
        <div className="relative mb-1 flex-none px-0.5">
          <SearchIcon className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 size-3.5 text-fg-3" aria-hidden />
          <input
            type="search"
            data-slot="settings-search"
            aria-label="Search settings"
            placeholder="Search settings"
            value={query}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hits[0]) go(hits[0]);
              if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
            }}
            className="h-8 w-full rounded-[6px] border border-line bg-sheet pr-7 pl-8 text-[13px] outline-none placeholder:text-fg-3 focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-search-cancel-button]:hidden" />
          {query && (
            <button type="button" aria-label="Clear the search" onClick={() => setQuery('')} className="-translate-y-1/2 absolute top-1/2 right-2 text-fg-3 hover:text-foreground">
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>
        {query.trim() ? (
          <div data-slot="settings-hits" className="mt-1 flex flex-col gap-px">
            {hits.map((hit) => (
              <button
                key={`${hit.id}:${hit.row || ''}`}
                type="button"
                data-hit={hit.id}
                onClick={() => go(hit)}
                className="flex w-full flex-none flex-col rounded-[6px] px-2.5 py-1.5 text-left transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                <span className="truncate text-[13px] text-foreground">{hit.row || hit.label}</span>
                {hit.row && <span className="truncate text-[11.5px] text-fg-3">{hit.label}</span>}
              </button>
            ))}
            {!hits.length && <p className="px-2.5 py-2 text-[13px] text-fg-3">Nothing matches.</p>}
          </div>
        ) : (
          <>
            {SETTINGS_GROUPS.map(([label, rows]) => (
              <div key={label} className="flex flex-col gap-px">
                <NavLabel>{label}</NavLabel>
                {rows.map(item)}
                {label === 'Agents' && (
                  <NavItem
                    on={!!provider}
                    icon={SquareTerminalIcon}
                    label="Agent CLIs"
                    note={note('clis')}
                    onClick={() => settingsModal.open(`agent-${PROVIDERS[agent.provider] ? agent.provider : 'claude'}`)} />
                )}
              </div>
            ))}
            <div className="flex-1" />
            <div className="mt-3 border-line border-t pt-2">{item(ABOUT)}</div>
          </>
        )}
      </PageNav>

      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={panel} className="min-h-0 flex-1 overflow-y-auto pt-5">
          {/* Beside the nav, not centred in what is left of the page: centred,
              a wide window left a dead band between the nav and the rows. */}
          <div className={cn(SETTINGS_COLUMN, 'pt-2 pb-16')}>
            <PageHead title={provider && PROVIDERS[provider] ? PROVIDERS[provider].label : titleOf(section)} />
            {provider && PROVIDERS[provider] && <CliTabs provider={provider} updates={updates} agent={agent} />}
            <SettingsPanel section={section} settings={settings} set={set} reset={reset} agent={agent} updates={updates} />
          </div>
        </div>
      </div>
    </div>
  );
}
