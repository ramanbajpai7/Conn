/* Settings: how the app behaves, on a page of its own in the sheet. The nav
   splits it into what is yours, what belongs to this machine and the agents;
   each section is a title over card groups of rows. */
import { useEffect, useRef } from 'react';

import { NavItem, NavLabel, PageHead, PageNav, PageTop, SETTINGS_COLUMN } from '@/components/page';
import { cn } from '@/lib/utils';
import { ABOUT, PROVIDERS, SETTINGS_GROUPS, SettingsPanel, updatesBehind } from '@/components/settings-panel';

const Dot = () => <span className="size-2 shrink-0 rounded-full bg-info" />;

const titleOf = (section) => {
  for (const [, rows] of SETTINGS_GROUPS) {
    const row = rows.find(([id]) => id === section);
    if (row) return row[1];
  }
  return section === ABOUT[0] ? ABOUT[1] : 'Settings';
};

export function SettingsPage({ section, onSection, onClose, settings, set, reset, agent, updates }) {
  const panel = useRef(null);

  useEffect(() => { updates.check(); }, []);
  useEffect(() => { panel.current?.scrollTo?.(0, 0); }, [section]);

  // Escape goes back to the chat, unless something inside the page is using it:
  // a menu, a select, a field being cleared.
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) onClose();
  };

  const note = (id) => {
    if (id === 'updates') return updatesBehind(updates) && <Dot />;
    if (id.startsWith('agent-')) return updates[id.slice(6)]?.behind && <Dot />;
    return null;
  };
  const item = ([id, label, icon]) => (
    <NavItem key={id} on={section === id} icon={icon} label={label} note={note(id)} onClick={() => onSection(id)} />
  );
  const provider = section?.startsWith('agent-') ? section.slice(6) : null;

  return (
    <div data-slot="settings-page" className="flex h-full min-h-0 bg-sheet text-foreground" onKeyDown={onKeyDown}>
      <PageNav title="Settings" onBack={onClose}>
        {SETTINGS_GROUPS.map(([label, rows]) => (
          <div key={label} className="flex flex-col gap-px">
            <NavLabel>{label}</NavLabel>
            {rows.map(item)}
          </div>
        ))}
        <div className="flex-1" />
        <div className="mt-3 border-line border-t pt-2">{item(ABOUT)}</div>
      </PageNav>

      <div className="flex min-w-0 flex-1 flex-col">
        <PageTop />
        <div ref={panel} className="min-h-0 flex-1 overflow-y-auto">
          {/* Beside the nav, not centred in what is left of the page: centred,
              a wide window left a dead band between the nav and the rows. */}
          <div className={cn(SETTINGS_COLUMN, 'pt-2 pb-16')}>
            <PageHead title={provider && PROVIDERS[provider] ? PROVIDERS[provider].label : titleOf(section)} />
            <SettingsPanel section={section} settings={settings} set={set} reset={reset} agent={agent} updates={updates} />
          </div>
        </div>
      </div>
    </div>
  );
}
