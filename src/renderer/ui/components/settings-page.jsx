/* Settings: how the app behaves, in a modal over whatever is on screen. The
   nav splits it into what is yours, what belongs to this machine and the
   agents; each section is a title over card groups of rows. */
import { useEffect, useRef } from 'react';

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { NavItem, NavLabel, PageHead, PageNav, SETTINGS_COLUMN } from '@/components/page';
import { cn } from '@/lib/utils';
import { ABOUT, PROVIDERS, SETTINGS_GROUPS, SettingsPanel, updatesBehind } from '@/components/settings-panel';
import { focusDialog, modalStore } from '../shell/modal-store';

// The section on screen while Settings is open.
export const settingsModal = modalStore();

const Dot = () => <span className="size-2 shrink-0 rounded-full bg-info" />;

const titleOf = (section) => {
  for (const [, rows] of SETTINGS_GROUPS) {
    const row = rows.find(([id]) => id === section);
    if (row) return row[1];
  }
  return section === ABOUT[0] ? ABOUT[1] : 'Settings';
};

export function SettingsDialog(props) {
  const section = settingsModal.use();
  return (
    <Dialog open={section !== null} onOpenChange={(next) => { if (!next) settingsModal.close(); }}>
      <DialogContent
        data-slot="settings-dialog"
        className="flex h-[min(86vh,820px)] gap-0 overflow-hidden bg-sheet p-0 sm:max-w-[960px]"
        onOpenAutoFocus={focusDialog}>
        <DialogTitle className="sr-only">Settings</DialogTitle>
        {section !== null && <SettingsPage section={section} {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function SettingsPage({ section, settings, set, reset, agent, updates }) {
  const panel = useRef(null);

  useEffect(() => { updates.check(); }, []);
  useEffect(() => { panel.current?.scrollTo?.(0, 0); }, [section]);

  const note = (id) => {
    if (id === 'updates') return updatesBehind(updates) && <Dot />;
    if (id.startsWith('agent-')) return updates[id.slice(6)]?.behind && <Dot />;
    return null;
  };
  const item = ([id, label, icon]) => (
    <NavItem key={id} on={section === id} icon={icon} label={label} note={note(id)} onClick={() => settingsModal.open(id)} />
  );
  const provider = section?.startsWith('agent-') ? section.slice(6) : null;

  return (
    <div data-slot="settings-page" className="flex min-h-0 min-w-0 flex-1 text-foreground">
      <PageNav title="Settings">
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
        <div ref={panel} className="min-h-0 flex-1 overflow-y-auto pt-5">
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
