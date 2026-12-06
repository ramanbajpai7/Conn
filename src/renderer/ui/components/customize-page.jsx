/* Customize: what the agent is offered in this folder, its skills, agents and
   MCP servers, picked from the marketplace or added by hand. It takes the
   chat's place rather than floating over it, so the preview and the terminals
   beside it stay where they are, and a server that needs signing in to can do
   it in a shell you can see. How the app itself behaves is on Settings. */
import { BotIcon, LayoutGridIcon, LockKeyholeIcon, PlugIcon, SettingsIcon, UsersRoundIcon, ZapIcon } from 'lucide-react';

import { NavItem, NavLabel, PAGE_COLUMN, PageNav, PageTop } from '@/components/page';
import { cn } from '@/lib/utils';
import { CatalogPanel } from '@/components/catalog-panel';

const SECTIONS = [
  ['apps', 'Apps', LayoutGridIcon],
  ['skills', 'Skills', ZapIcon],
  ['templates', 'Teammate templates', UsersRoundIcon],
];

export function CustomizePage({ section, onSection, onClose, catalog, provider }) {
  // Escape goes back to the chat, unless something inside the page is using it:
  // a menu, a select, a field being cleared.
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) onClose();
  };

  return (
    <div data-slot="customize-page" className="flex h-full min-h-0 bg-sheet text-foreground" onKeyDown={onKeyDown}>
      <PageNav title="Marketplace" onBack={onClose}>
        <div className="flex flex-col gap-px">
          {SECTIONS.map(([id, label, icon]) => (
            <NavItem key={id} on={section === id} icon={icon} label={label} onClick={() => onSection(id)} />
          ))}
        </div>
        <NavLabel>Developer tools</NavLabel>
        <NavItem on={section === 'mcp'} icon={PlugIcon} label="MCP servers" onClick={() => onSection('mcp')} />
        <NavItem on={section === 'agents'} icon={BotIcon} label="CLI helpers" onClick={() => onSection('agents')} />
        <div className="flex-1" />
        <div className="mt-3 border-line border-t pt-2">
          <NavItem icon={LockKeyholeIcon} label="Vault" onClick={() => window.connChat?.settings('vault')} />
          <NavItem icon={SettingsIcon} label="Settings" onClick={() => window.connChat?.settings('appearance')} />
        </div>
      </PageNav>

      {/* The lists scroll inside themselves, under their header and search
          box, so they get the height. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <PageTop />
        <div className={cn(PAGE_COLUMN, 'flex min-h-0 flex-1 flex-col pt-2 pb-6')}>
          <CatalogPanel catalog={catalog} section={section} onSection={onSection} provider={provider} />
        </div>
      </div>
    </div>
  );
}
