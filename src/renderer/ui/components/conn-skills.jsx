/* Customize › Skills › Conn (teammates phase 6): Conn's own skill library,
   the skills teammates use whatever agent they run on. The library lives in
   Conn's data dir and main keeps it (main/skills/); this lists it from the
   skills store, which asks main again whenever anything in it changes.

   A row says where a skill came from (a teammate's face, You, Imported), who
   is given it, which apps it expects, how often it was used, and has the
   switch that keeps it from every teammate without deleting it. Its menu
   holds what is done less often; a click opens the editor. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  CopyIcon, DownloadIcon, EllipsisIcon, ExternalLinkIcon, FileUpIcon, FolderOpenIcon, FolderUpIcon, HistoryIcon,
  LightbulbIcon, PencilIcon, PlusIcon, Trash2Icon, UserCheckIcon, UsersIcon, ZapIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { GlyphTile } from '@/components/brand-tile';
import { Empty, Pills, ROW, RowList, SearchBox, TabHeader, matches } from '@/components/catalog-layout';
import { SkillImportDialog } from '@/components/skill-import-dialog';
import { cn } from '@/lib/utils';
import {
  allSkills, duplicateSkill, editSkill, exportSkill, getSkillsVersion, makeMine, openProposals, openSkillFile,
  removeSkill, searchSkills, setEnabled, setSkillsTab, skillsState, startImport, startSkills, subscribeSkills,
} from '../shell/skills-store.js';
import { getTeammatesVersion, subscribeTeammates, teammateById } from '../shell/teammates-store.js';

// ------------------------------------------------------------ shared bits

// "2 h ago", the way rows say when something last happened.
export function ago(ms, now = Date.now()) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return d === 1 ? 'yesterday' : `${d} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export const usageText = (u) => (u?.count
  ? `Used ${u.count} ${u.count === 1 ? 'time' : 'times'}${u.at ? ` · ${ago(u.at)}` : ''}`
  : 'Not used yet');

// "Ada and Milo", "Ada, Milo and Dex", for confirms and toasts.
export function namesOf(ids) {
  const names = (ids || []).map((id) => teammateById(id)?.name).filter(Boolean);
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/* Where a skill came from, as a chip: the owner's face and name for a
   teammate's, You, Imported. A built-in shows Built in, though none ship
   yet (the owner's decision 1). */
export function Provenance({ skill }) {
  if (skill.source === 'teammate') {
    const mate = teammateById(skill.owner);
    return (
      <span data-slot="skill-provenance" data-source="teammate" className="flex shrink-0 items-center gap-1 text-[12px] text-fg-2">
        {mate && <TeammateAvatar teammate={mate} size={16} />}
        {mate?.name || 'A teammate'}
      </span>
    );
  }
  const label = { person: 'You', imported: 'Imported', builtin: 'Built in', marketplace: 'Marketplace' }[skill.source] || 'You';
  return (
    <span data-slot="skill-provenance" data-source={skill.source} className="shrink-0 rounded-full border border-line px-1.5 text-[11px] leading-[16px] text-fg-3">
      {label}
    </span>
  );
}

/* Who is given it: "All teammates", up to four faces then "+2", or "Nobody
   yet" in the waiting tone, since a skill nobody has does nothing. */
export function GivenTo({ skill }) {
  const ids = skill.given || [];
  if (!skill.enabled) return <span data-slot="skill-given" className="shrink-0 text-[12px] text-fg-3">Off</span>;
  if (skill.assign?.all && !(skill.assign.except || []).length && !skill.problem) {
    return <span data-slot="skill-given" data-given="all" className="flex shrink-0 items-center gap-1 text-[12px] text-fg-2"><UsersIcon className="size-3.5" />All teammates</span>;
  }
  if (!ids.length) return <span data-slot="skill-given" data-given="none" className="shrink-0 text-[12px] text-needs">Nobody yet</span>;
  const faces = ids.slice(0, 4).map(teammateById).filter(Boolean);
  return (
    <span data-slot="skill-given" data-given={ids.length} className="flex shrink-0 items-center gap-0.5" title={namesOf(ids)}>
      {faces.map((m) => <TeammateAvatar key={m.id} teammate={m} size={18} />)}
      {ids.length > 4 && <span className="pl-1 text-[12px] text-fg-3">+{ids.length - 4}</span>}
    </span>
  );
}

// An app the skill expects. No app connects yet (phase 7), so it is said
// quietly and does nothing.
export function AppChip({ app }) {
  return (
    <span data-slot="skill-app" data-app={app.id} className="shrink-0 rounded-full bg-muted px-1.5 text-[11px] leading-[16px] text-fg-3">
      {app.known === false ? `${app.id}: unknown app` : `${app.label}: comes with apps`}
    </span>
  );
}

// ------------------------------------------------------------ a row

function DeleteConfirm({ skill, open, onOpenChange }) {
  const who = namesOf(skill.given);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent role="alertdialog" className="sm:max-w-sm" data-slot="skill-delete">
        <DialogHeader>
          <DialogTitle>Delete {skill.title || skill.name}?</DialogTitle>
          <DialogDescription>
            {who
              ? `${who} ${skill.given.length === 1 ? 'stops' : 'stop'} being told about it from ${skill.given.length === 1 ? 'the' : 'their'} next chat.`
              : 'No teammate is given it now.'}
            {' '}You can bring it back from the toast for a few seconds.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" onClick={() => { onOpenChange(false); removeSkill(skill.name); }}>Delete</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RowMenu({ skill }) {
  const [doomed, setDoomed] = useState(false);
  const open = (section) => editSkill({ name: skill.name, section });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" aria-label={`More for ${skill.name}`} title="More" className="shrink-0 text-fg-3"
            onClick={(e) => e.stopPropagation()}>
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onSelect={() => open(null)}><PencilIcon />Edit</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open('teammates')}><UsersIcon />Assign…</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => duplicateSkill(skill.name)}><CopyIcon />Duplicate</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => exportSkill(skill.name)}><DownloadIcon />Export…</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open('versions')}><HistoryIcon />Versions</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openSkillFile(skill.name)}><ExternalLinkIcon />Open in editor</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openSkillFile(skill.name, true)}><FolderOpenIcon />Show in folder</DropdownMenuItem>
          {skill.source !== 'person' && (
            <DropdownMenuItem onSelect={() => makeMine(skill.name)}><UserCheckIcon />Make it mine</DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDoomed(true)}><Trash2Icon />Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteConfirm skill={skill} open={doomed} onOpenChange={setDoomed} />
    </>
  );
}

function SkillRow({ skill }) {
  const dim = !skill.enabled;
  return (
    <div
      data-conn-skill={skill.name}
      data-source={skill.source}
      role="button"
      tabIndex={0}
      onClick={() => editSkill({ name: skill.name })}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) editSkill({ name: skill.name }); }}
      className={cn(ROW, 'cursor-pointer')}>
      <GlyphTile icon={ZapIcon} hue={skill.source === 'teammate' ? 'purple' : skill.source === 'imported' ? 'orange' : 'blue'} className={cn(dim && 'opacity-50')} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('truncate font-medium text-[14px]', dim && 'opacity-50')}>{skill.title}</span>
          <span className="shrink-0 font-mono text-muted-foreground text-xs">/{skill.name}</span>
          <Provenance skill={skill} />
          {(skill.apps || []).map((a) => <AppChip key={a.id} app={a} />)}
        </div>
        <div className="truncate text-[13px] text-fg-2" title={skill.description}>{skill.description}</div>
        {skill.problem && <div data-slot="skill-problem" className="truncate text-[12px] text-failed" title={skill.problem}>{skill.problem}</div>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <GivenTo skill={skill} />
        <span data-slot="skill-usage" className="text-[11px] text-fg-3 tabular-nums">{usageText(skill.usage)}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Switch
          checked={skill.enabled}
          aria-label={skill.enabled ? `Turn ${skill.name} off` : `Turn ${skill.name} on`}
          title={skill.enabled ? 'Keep it from every teammate' : 'Give it again to the teammates it is assigned to'}
          onCheckedChange={(on) => setEnabled(skill.name, on)} />
        <RowMenu skill={skill} />
      </div>
    </div>
  );
}

// A teammate's suggestion, under Proposed: opens the editor on it.
function ProposalRow({ p }) {
  const mate = teammateById(p.teammate);
  return (
    <div
      data-skill-proposal-row={p.id}
      role="button"
      tabIndex={0}
      onClick={() => editSkill({ proposal: p.id })}
      onKeyDown={(e) => { if (e.key === 'Enter') editSkill({ proposal: p.id }); }}
      className={cn(ROW, 'cursor-pointer')}>
      <GlyphTile icon={LightbulbIcon} hue="yellow" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {mate && <TeammateAvatar teammate={mate} size={16} />}
          <span className="truncate font-medium text-[14px]">
            {p.kind === 'create' ? `${p.teammateName} wants to save a skill` : `${p.teammateName} suggests a change to ${p.title}`}
          </span>
          <span className="shrink-0 font-mono text-muted-foreground text-xs">/{p.name}</span>
        </div>
        <div className="truncate text-[13px] text-fg-2">{p.why || p.draft?.description}</div>
      </div>
      <span className="shrink-0 text-[11px] text-fg-3">{ago(p.at)}</span>
    </div>
  );
}

// ------------------------------------------------------------ the tab

const PILLS = [
  ['teammate', 'Made by teammates'],
  ['person', 'Yours'],
  ['imported', 'Imported'],
];

export function ConnSkills({ query, setQuery, cliLabel }) {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  useEffect(() => { startSkills(); }, []);
  const [pill, setPill] = useState('all');
  // Bodies are searched in main, not sent whole to the window: a body match
  // comes back as a name.
  useEffect(() => {
    const t = setTimeout(() => searchSkills(query), 150);
    return () => clearTimeout(t);
  }, [query]);

  const list = allSkills();
  const st = skillsState();
  const proposals = openProposals();
  const bodyHits = st.search.query === query.trim() ? new Set(st.search.names || []) : new Set();
  const found = (list || []).filter((s) => matches(query, s.name, s.title, s.description) || bodyHits.has(s.name));
  const bySource = (id) => (id === 'person' ? (s) => s.source === 'person' || s.source === 'builtin' : (s) => s.source === id);
  const pills = [
    ['all', 'All', found.length],
    ...PILLS.filter(([id]) => (list || []).some(bySource(id))).map(([id, label]) => [id, label, found.filter(bySource(id)).length]),
    ...(proposals.length ? [['proposed', 'Proposed', proposals.length]] : []),
  ];
  const current = pills.some(([id]) => id === pill) ? pill : 'all';
  const shown = current === 'all' ? found : current === 'proposed' ? [] : found.filter(bySource(current));
  const on = (list || []).filter((s) => s.enabled).length;
  const n = list?.length || 0;

  return (
    <>
      <TabHeader
        title="Conn skills"
        subtitle={`${n} ${n === 1 ? 'skill' : 'skills'}, ${on} on. The skills your teammates use, whatever agent they run on.`}>
        <Pills value={current} onChange={setPill} options={pills} />
        <SearchBox value={query} onChange={setQuery} placeholder="Search Conn skills" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" data-slot="skills-import">Import</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => startImport({ pick: 'folder' })}><FolderUpIcon />From a folder…</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => startImport({ pick: 'file' })}><FileUpIcon />From a SKILL.md…</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setSkillsTab('cli')}><ZapIcon />From {cliLabel}'s skills…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" data-slot="skills-new" onClick={() => editSkill({ create: true })}><PlusIcon />New skill</Button>
      </TabHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {st.error && <p className="mb-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-destructive text-xs">{st.error}</p>}
        {current === 'proposed' ? (
          <RowList>{proposals.map((p) => <ProposalRow key={p.id} p={p} />)}</RowList>
        ) : list === null ? null : shown.length === 0 ? (
          <Empty>
            {n ? 'Nothing matches that.' : 'No skills yet. Make one, import one, or ask a teammate to save one after a job you will want done the same way.'}
          </Empty>
        ) : (
          <RowList>{shown.map((s) => <SkillRow key={s.name} skill={s} />)}</RowList>
        )}
      </div>

      <p className="mt-3 flex-none px-0.5 text-[12px] text-fg-3 leading-relaxed">
        Conn skills live in Conn's folder and reach the teammates you give them to, on any agent. {cliLabel}'s own
        skills are on the next tab; teammates stop using those in bot mode.
      </p>
      <SkillImportDialog />
    </>
  );
}
