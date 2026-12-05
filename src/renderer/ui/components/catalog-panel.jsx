import { useEffect, useState, useSyncExternalStore } from 'react';
import { BotIcon, EllipsisIcon, ExternalLinkIcon, FolderOpenIcon, PencilIcon, SquareSlashIcon, Trash2Icon, ZapIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { TeammateAvatar } from '@/components/teammate-avatar';
import {
  getMemoryVersion, loadAllSkills, memoryState, openSkill, openSkillDialog, removeSkill, startMemory, subscribeMemory,
} from '../shell/memory-store.js';
import { getTeammatesVersion, subscribeTeammates, teammateById } from '../shell/teammates-store.js';
import { cn } from '@/lib/utils';
import { GlyphTile, HUES } from '@/components/brand-tile';
import { Empty, Pills, ROW, RowList, SearchBox, TabHeader, matches } from '@/components/catalog-layout';
import { Servers } from '@/components/mcp-servers';

const SOURCES = [
  ['project', 'This project'],
  ['teammate', 'Teammates'],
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

function TeammateChip({ id }) {
  const mate = teammateById(id);
  if (!mate) return null;
  return (
    <span data-slot="skill-teammate" data-teammate={id} className="flex shrink-0 items-center gap-1 text-[12px] text-fg-2">
      <TeammateAvatar teammate={mate} size={16} />
      {mate.name}
    </span>
  );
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
          {item.teammate && <TeammateChip id={item.teammate} />}
        </div>
        <div className="truncate text-[13px] text-fg-2" title={item.description}>{item.description}</div>
      </div>
      {children}
    </div>
  );
}

// A Claude session reports a teammate's skills under the plugin Conn loads
// them as (conn-teammate-tm-…:name); the Teammates source lists them already.
const TEAMMATE_PLUGIN = /^conn-teammate-/;

/* A teammate's own skill (phase 5), kept in its folder in Conn's data dir:
   its face and name after the slug, and a menu to read, edit, open or
   delete it, rather than a switch. */
function TeammateSkillMenu({ skill }) {
  const [doomed, setDoomed] = useState(false);
  const mate = teammateById(skill.teammate);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" aria-label={`More for ${skill.name}`} title="More" className="shrink-0 text-fg-3">
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => openSkillDialog(skill.teammate, skill.name)}><PencilIcon />View and edit</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openSkill(skill.teammate, skill.name)}><ExternalLinkIcon />Open</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openSkill(skill.teammate, skill.name, true)}><FolderOpenIcon />Show in folder</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDoomed(true)}><Trash2Icon />Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={doomed} onOpenChange={setDoomed}>
        <DialogContent role="alertdialog" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete the skill {skill.name}?</DialogTitle>
            <DialogDescription>It goes from {mate?.name || 'the teammate'}'s skills in Conn's data folder, and from what {mate?.name || 'it'} is told in the next chat.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDoomed(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => { setDoomed(false); removeSkill(skill.teammate, skill.name); }}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Skills({ catalog, query, setQuery }) {
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useEffect(() => { startMemory(); loadAllSkills(); }, []);
  const mates = (memoryState().allSkills || []).filter((s) => teammateById(s.teammate)).map((s) => ({
    kind: 'skill', name: s.name, description: s.description, source: 'teammate', teammate: s.teammate, enabled: true, path: s.path,
  }));
  const list = [...catalog.skills.filter((s) => !TEAMMATE_PLUGIN.test(s.plugin || s.name)), ...mates];
  const { pills, source, setSource, shown } = useSources(list, query);
  const off = list.filter((s) => !s.enabled).length;

  return (
    <>
      <TabHeader
        title="Skills"
        subtitle={`${list.length - off} of ${list.length} on. Skills and commands the agent can use in this folder, and each teammate's own.`}>
        <Pills value={source} onChange={setSource} options={pills} />
        <SearchBox value={query} onChange={setQuery} placeholder="Search skills and commands" />
      </TabHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          <Empty>{list.length ? 'Nothing matches that.' : 'No skills in this folder or your home directory yet.'}</Empty>
        ) : (
          <RowList>
            {shown.map((s) => (s.source === 'teammate' ? (
              <Item key={`${s.teammate}:${s.name}`} item={s} icon={ZapIcon} slug>
                <TeammateSkillMenu skill={s} />
              </Item>
            ) : (
              <Item key={s.name} item={s} icon={s.kind === 'command' ? SquareSlashIcon : ZapIcon} slug dim={!s.enabled}>
                <Switch
                  checked={s.enabled}
                  title={s.enabled ? 'Hide this from the agent' : 'Offer this to the agent again'}
                  onCheckedChange={(enabled) => catalog.setSkill(s.name, enabled)} />
              </Item>
            )))}
          </RowList>
        )}
      </div>

      <p className="mt-3 flex-none px-0.5 text-[12px] text-fg-3 leading-relaxed">
        Switching a skill off hides it from the agent in this folder. The files stay where they are, and
        the Claude CLI outside this app is not affected. A teammate's own skills are kept in Conn's folder and
        reach only that teammate, in any folder it works in.
      </p>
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
      <TabHeader title="Agents" subtitle={`${list.length} on disk. Helpers the agent can hand part of a task to.`}>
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

// The marketplace tabs. Their ids are the sections Customize can be opened at.
const TABS = [
  ['skills', 'Skills', Skills],
  ['agents', 'Agents', Agents],
  ['mcp', 'MCP servers', Servers],
];
export const CATALOG_SECTIONS = TABS.map(([id]) => id);

// One search text for every tab, so switching tabs keeps what was typed. The
// tabs themselves are the Customize page's nav.
export function CatalogPanel({ catalog, section }) {
  const [query, setQuery] = useState('');
  const Tab = (TABS.find(([id]) => id === section) || TABS[2])[2];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {catalog.error && (
        <p className="mb-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-destructive text-xs">
          {catalog.error}
        </p>
      )}
      <Tab catalog={catalog} query={query} setQuery={setQuery} />
    </div>
  );
}
