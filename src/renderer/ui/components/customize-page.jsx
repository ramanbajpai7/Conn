/* The Marketplace: teammates, apps, Conn's skills, MCP servers and CLI
   helpers, picked from the catalogue or added by hand. It opens as a modal
   over whatever is on screen, so closing it leaves the chat, its draft and
   the panes beside it as they were. How the app itself behaves is on
   Settings. */
import { BotIcon, LayoutGridIcon, LockKeyholeIcon, PlugIcon, SettingsIcon, UsersRoundIcon, ZapIcon } from 'lucide-react';

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { NavItem, NavLabel, PageNav } from '@/components/page';
import { CatalogPanel } from '@/components/catalog-panel';
import { escapeBack, focusDialog, modalStore } from '../shell/modal-store';

// The section on screen while the Marketplace is open.
export const marketplaceModal = modalStore();

const SECTIONS = [
  ['templates', 'Teammates', UsersRoundIcon],
  ['apps', 'Apps', LayoutGridIcon],
  ['skills', 'Skills', ZapIcon],
];

export function MarketplaceDialog(props) {
  const section = marketplaceModal.use();
  return (
    <Dialog open={section !== null} onOpenChange={(next) => { if (!next) marketplaceModal.close(); }}>
      <DialogContent
        data-slot="marketplace-dialog"
        className="flex h-[min(88vh,900px)] gap-0 overflow-hidden bg-sheet p-0 sm:max-w-[min(1180px,calc(100%-4rem))]"
        onOpenAutoFocus={focusDialog}
        onEscapeKeyDown={escapeBack}>
        <DialogTitle className="sr-only">Marketplace</DialogTitle>
        {section !== null && <CustomizePage section={section} {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function CustomizePage({ section, catalog, provider }) {
  const item = ([id, label, icon]) => (
    <NavItem key={id} on={section === id} icon={icon} label={label} onClick={() => marketplaceModal.open(id)} />
  );
  return (
    <div data-slot="customize-page" className="flex min-h-0 min-w-0 flex-1 text-foreground">
      <PageNav title="Marketplace">
        <div className="flex flex-col gap-px">{SECTIONS.map(item)}</div>
        <NavLabel>Developer tools</NavLabel>
        {item(['mcp', 'MCP servers', PlugIcon])}
        {item(['agents', 'CLI helpers', BotIcon])}
        <div className="flex-1" />
        {/* Settings opens over the Marketplace, which is still there when it
            closes. */}
        <div className="mt-3 border-line border-t pt-2">
          <NavItem icon={LockKeyholeIcon} label="Vault" onClick={() => window.connChat?.settings('vault')} />
          <NavItem icon={SettingsIcon} label="Settings" onClick={() => window.connChat?.settings('appearance')} />
        </div>
      </PageNav>

      {/* The lists scroll inside themselves, under their header and search
          box, so they get the height. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col px-7 pt-5 pr-14 pb-6">
        <CatalogPanel catalog={catalog} section={section} provider={provider} />
      </div>
    </div>
  );
}
