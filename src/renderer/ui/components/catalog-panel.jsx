import { useEffect, useState, useSyncExternalStore } from 'react';
import { BotIcon, CopyPlusIcon, EllipsisIcon, SquareSlashIcon, ZapIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConnSkills } from '@/components/conn-skills';
import { SkillEditor } from '@/components/skill-editor';
import {
  getSkillsVersion, setSkillsTab, skillsState, startImport, startSkills, subscribeSkills,
} from '../shell/skills-store.js';
import { providerLabel } from '../shell/teammates-store.js';
import { cn } from '@/lib/utils';
import { GlyphTile, HUES } from '@/components/brand-tile';
import { Empty, Pills, ROW, RowList, SearchBox, TabHeader, matches } from '@/components/catalog-layout';
import { Apps } from '@/components/marketplace-apps';
import { Servers } from '@/components/mcp-servers';
import { MarketplaceTemplates } from '@/components/teammate-templates';

const SOURCES = [
  ['project', 'This project'],
  ['user', 'Yours'],
  ['plugin', 'Plugins'],
  ['synced', 'Synced'],
  ['builtin', 'Built in'],
];

const SOURCE_HUE = { project: 'green', user: 'blue', synced: 'cyan', builtin: 'slate' };
// Kept apart from the source hues, so a plugin's items never pass for yours.
const PLUGIN_HUES = ['purple', 'orange', 'pink', 'teal', 'indigo', 'yellow', 'red'];

// Every item from one plugin shares a hue, and it is the same one on every run.
function hueOf(item) {
  if (HUES[item.color]) return item.color;
  if (item.plugin) {
    const sum = [...item.plugin].reduce((n, ch) => n + ch.charCodeAt(0), 0);
    return PLUGIN_HUES[sum % PLUGIN_HUES.length];
  }
  return SOURCE_HUE[item.source] || 'slate';
}

const bare = (item) => (item.plugin ? item.name.slice(item.plugin.length + 1) : item.name);

// Names are lowercase slugs, so an acronym in one would otherwise read as
// "Aws cdk".
const ACRONYMS = new Set([
  'ab', 'ai', 'api', 'aws', 'cdk', 'ci', 'cli', 'crm', 'cro', 'css', 'html', 'js', 'mcp', 'pdf', 'pr',
  'sdk', 'seo', 'sql', 'tdd', 'ui', 'ux',
]);

function titleOf(item) {
  const words = bare(item).split(/[-_:]+/).filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w))
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// The pills are the sources the list has at all, so they hold still while a
// search narrows it. Their counts follow the search.
function useSources(list, query) {
  const [source, setSource] = useState('all');
  const found = list.filter((x) => matches(query, x.name, x.description));
  const pills = [
    ['all', 'All', found.length],
    ...SOURCES
      .filter(([id]) => list.some((x) => x.source === id))
      .map(([id, label]) => [id, label, found.filter((x) => x.source === id).length]),
  ];
  const shown = source === 'all' ? found : found.filter((x) => x.source === source);
  return { pills, source, setSource, shown };
}

function Item({ item, icon, slug, dim, children }) {
  return (
    <div className={ROW}>
      <GlyphTile icon={icon} hue={hueOf(item)} className={cn(dim && 'opacity-50')} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={cn('truncate font-medium text-[14px]', dim && 'opacity-50')}>{titleOf(item)}</span>
          {slug && <span className="shrink-0 font-mono text-muted-foreground text-xs">/{bare(item)}</span>}
          {item.plugin && <Badge variant="outline" className="h-4 px-1.5 py-0 font-normal text-[10px] text-muted-foreground">{item.plugin}</Badge>}
        </div>
        <div className="truncate text-[13px] text-fg-2" title={item.description}>{item.description}</div>
      </div>
      {children}
    </div>
  );
}

// Conn's own skill views list these already: the conn-skills plugin view a
// teammate's Claude session loads (phase 6) and phase 5's per-teammate
// plugins, which a session started before the move may still report.
const CONN_PLUGIN = /^conn-(?:skills|teammate-)/;

/* The agent the CLI tab speaks for: the chat's when Customize was opened
   with one, else the agent new chats start on. Claude's CLI is Claude Code. */
function cliLabelOf(provider) {
  const id = provider || window.conn?.settings?.snapshot?.()?.agent?.provider || 'claude';
  return id === 'claude' ? 'Claude Code' : providerLabel(id);
}

/* Copy to Conn on a CLI row: the skill's folder (or a command's file) goes
   through the same import review as any other, and the Conn tab shows it. */
function CopyToConn({ item }) {
  if (!item.path) return null;
  const from = item.kind === 'command' ? item.path : item.path.replace(/[\\/]SKILL\.md$/i, '');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`More for ${item.name}`} title="More" className="shrink-0 text-fg-3">
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem data-slot="copy-to-conn" onSelect={() => { setSkillsTab('conn'); startImport({ path: from }); }}>
          <CopyPlusIcon />Copy to Conn
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// What the CLI offers in this folder, for project chats: today's list.
function CliSkills({ catalog, query, setQuery, cliLabel }) {
  const list = catalog.skills.filter((s) => !CONN_PLUGIN.test(s.plugin || s.name));
  const { pills, source, setSource, shown } = useSources(list, query);
  const off = list.filter((s) => !s.enabled).length;

  return (
    <>
      <TabHeader
        title="Skills"
        subtitle={`${list.length - off} of ${list.length} on. What ${cliLabel} offers in this folder, for project chats.`}>
        <Pills value={source} onChange={setSource} options={pills} />
        <SearchBox value={query} onChange={setQuery} placeholder="Search skills and commands" />
      </TabHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          <Empty>{list.length ? 'Nothing matches that.' : 'No skills in this folder or your home directory yet.'}</Empty>
        ) : (
          <RowList>
            {shown.map((s) => (
              <Item key={s.name} item={s} icon={s.kind === 'command' ? SquareSlashIcon : ZapIcon} slug dim={!s.enabled}>
                <Switch
                  checked={s.enabled}
                  title={s.enabled ? 'Hide this from the agent' : 'Offer this to the agent again'}
                  onCheckedChange={(enabled) => catalog.setSkill(s.name, enabled)} />
                <CopyToConn item={s} />
              </Item>
            ))}
          </RowList>
        )}
      </div>

      <p className="mt-3 flex-none px-0.5 text-[12px] text-fg-3 leading-relaxed">
        Switching a skill off hides it from the agent in this folder. The files stay where they are, and
        the {cliLabel} CLI outside this app is not affected. Copy to Conn brings one into Conn's library, for teammates.
      </p>
    </>
  );
}

/* Customize › Skills: Conn's own library first (the skills teammates use,
   whatever agent they run on), then what the CLI offers in this folder.
   The Conn tab turns into the skill editor while a skill is open. */
function Skills({ catalog, query, setQuery, provider }) {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useEffect(() => { startSkills(); }, []);
  const { tab, editing } = skillsState();
  const cliLabel = cliLabelOf(provider);
  return (
    <>
      <Tabs value={tab} onValueChange={setSkillsTab} className="mb-4 flex-none">
        <TabsList data-slot="skills-tabs">
          <TabsTrigger value="conn" data-tab="conn">Your library</TabsTrigger>
          <TabsTrigger value="cli" data-tab="cli">From {cliLabel}</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'cli'
        ? <CliSkills catalog={catalog} query={query} setQuery={setQuery} cliLabel={cliLabel} />
        : editing ? <SkillEditor /> : <ConnSkills query={query} setQuery={setQuery} cliLabel={cliLabel} />}
    </>
  );
}

const MODELS = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
const modelLabel = (model) => (!model || model === 'inherit' ? "Chat's model" : MODELS[model] || model);

// The subagents this folder can call on. Read only: nothing in the CLI's
// settings turns an agent off, so this says what is there rather than
// pretending to a control it does not have.
function Agents({ catalog, query, setQuery }) {
  const list = catalog.agents || [];
  const { pills, source, setSource, shown } = useSources(list, query);

  return (
    <>
      <TabHeader title="CLI helpers" subtitle="Subagents available to project chats.">
        <Pills value={source} onChange={setSource} options={pills} />
        <SearchBox value={query} onChange={setQuery} placeholder="Search agents" />
      </TabHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          <Empty>{list.length ? 'Nothing matches that.' : 'No agents in this folder or your home directory yet.'}</Empty>
        ) : (
          <RowList>
            {shown.map((a) => (
              <Item key={a.name} item={a} icon={BotIcon}>
                <span className="shrink-0 text-muted-foreground text-xs">{modelLabel(a.model)}</span>
              </Item>
            ))}
          </RowList>
        )}
      </div>

      <p className="mt-3 flex-none px-0.5 text-[12px] text-fg-3 leading-relaxed">
        Agents come from .claude/agents here, ~/.claude/agents, and the plugins you have on. The agent
        picks one for itself; ask for a named agent in a message and it will use that one.
      </p>
    </>
  );
}

// The section IDs are also used by shortcuts that open a Marketplace page.
const TABS = { apps: Apps, mcp: Servers, skills: Skills, templates: MarketplaceTemplates, agents: Agents };
export const CATALOG_SECTIONS = Object.keys(TABS);

// Keep each Marketplace section’s search when the person switches sections.
export function CatalogPanel({ catalog, section, provider }) {
  const [queries, setQueries] = useState({});
  const query = queries[section] || '';
  const setQuery = (value) => setQueries((prev) => ({ ...prev, [section]: value }));
  const Tab = TABS[section] || Apps;

  return (
    <div className="@container/catalog flex h-full min-h-0 flex-col">
      {section !== 'apps' && catalog.error && (
        <p className="mb-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-destructive text-xs">
          {catalog.error}
        </p>
      )}
      <Tab catalog={catalog} query={query} setQuery={setQuery} provider={provider} />
    </div>
  );
}
