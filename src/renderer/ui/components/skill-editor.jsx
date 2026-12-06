/* One Conn skill, opened as a page inside Customize (phase 6, spec 7.2),
   not a small dialog: a skill is steps, files, who gets it and its history,
   and each wants room. Opened from a row of the Conn tab, New skill, the
   Profile, a teammate's suggestion card (Edit…) or the palette, through the
   skills store's `editing`.

   The left column is the skill itself, the folder's SKILL.md and files;
   the right column is what Conn keeps about it (who is given it, apps, the
   switch, where it came from, its uses and versions). Nothing is written
   until Save, which sends the whole change at once, so Discard changes
   really discards and a save is one new version. The checks are the ones
   save_skill runs (shared/conn-skill.js), shown under each field as you type.

   A teammate's suggestion opens here prefilled with its draft; Save then
   approves it with whatever the person changed. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeftIcon, FileIcon, FilePlusIcon, FileUpIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { MessageResponse } from '@/components/ai-elements/message';
import { DiffView } from '@/components/diff-view';
import { Seg } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { AppChip, ago } from '@/components/conn-skills';
import { cn } from '@/lib/utils';
import { toast } from '../shell/toast';
import { SHOW_ROW } from '../shell/team-jump.js';
import {
  allSkills, closeEditor, decide, editSkill, getSkillsVersion, loadSkills, proposalById, restoreVersion, skillByName,
  skillsState, subscribeSkills,
} from '../shell/skills-store.js';
import { getTeammatesVersion, subscribeTeammates, teammateById, teammatesState } from '../shell/teammates-store.js';
import { APPS, LIMITS, appLabel, problems, slugify, validName } from '../../../shared/conn-skill.js';

const api = () => window.conn.skills;
const SKILL = 'SKILL.md';
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const isMarkdown = (p) => p === SKILL || /\.(md|markdown|txt)$/i.test(p);
const KIND = { read: 'Read', loaded: 'Loaded', asked: 'Asked' };

// ------------------------------------------------------------ the form

const blank = (teammate = null) => ({
  name: '',
  description: '',
  body: '',
  apps: [],
  enabled: true,
  assign: teammate ? { all: false, only: [teammate] } : { all: true, except: [] },
});

const formOf = (s) => ({
  name: s.name,
  description: s.description || '',
  body: s.body || '',
  apps: (s.apps || []).map((a) => a.id),
  enabled: s.enabled !== false,
  assign: s.assign || { all: false, only: [] },
});

/* The editor's files: what the folder had (`orig`), renamed (`path`),
   removed, added from disk (`from`) or made new, and text edited (`text`
   with `dirty`). Turned into the library's file operations on Save. */
function fileOps(files) {
  const ops = { write: [], copy: [], rename: [], remove: [] };
  for (const f of files) {
    if (f.orig && f.removed) { ops.remove.push(f.orig); continue; }
    if (f.removed) continue;
    if (f.orig && f.path !== f.orig) ops.rename.push({ from: f.orig, to: f.path });
    if (f.from) ops.copy.push({ from: f.from, path: f.path });
    else if (!f.orig || f.dirty) ops.write.push({ path: f.path, text: f.text ?? '' });
  }
  return ops;
}
const hasOps = (ops) => Object.values(ops).some((l) => l.length);

// ------------------------------------------------------------ pieces

function Box({ title, children, className, innerRef, ...props }) {
  return (
    <section ref={innerRef} className={cn('flex scroll-mt-2 flex-col gap-2 rounded-[10px] border border-line bg-sheet p-3', className)} {...props}>
      <h3 className="font-medium text-[12px] text-fg-3 uppercase tracking-wide">{title}</h3>
      {children}
    </section>
  );
}

function Hint({ tone = 'muted', children, ...props }) {
  return <p className={cn('text-[12px]', tone === 'error' ? 'text-failed' : tone === 'warn' ? 'text-needs' : 'text-fg-3')} {...props}>{children}</p>;
}

// Tab in the steps indents instead of leaving the field.
function indentOnTab(e, value, set) {
  if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  const el = e.currentTarget;
  const { selectionStart: a, selectionEnd: b } = el;
  set(`${value.slice(0, a)}  ${value.slice(b)}`);
  requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 2; });
}

/* The steps or a file: Write (a monospace field), Preview (the chat's own
   Markdown renderer, so it reads the way a person sees it in chat) or both
   side by side. */
function Doc({ value, onChange, path, readOnly = false, view, setView }) {
  const md = isMarkdown(path);
  const write = (
    <Textarea
      data-slot="skill-write"
      value={value}
      readOnly={readOnly}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => indentOnTab(e, value, onChange)}
      className="min-h-[360px] flex-1 resize-y font-mono text-[12.5px] leading-relaxed"
      placeholder={path === SKILL ? '1. What to do first…' : ''} />
  );
  const preview = (
    <div data-slot="skill-preview" className="min-h-[360px] flex-1 overflow-auto rounded-md border border-line bg-raised px-4 py-3 text-[14px]">
      {value.trim() ? <MessageResponse>{value}</MessageResponse> : <span className="text-fg-3 text-[13px]">Nothing to preview yet.</span>}
    </div>
  );
  const mode = md ? view : 'write';
  return (
    <div className="flex flex-col gap-2">
      {md && (
        <div className="flex">
          <Seg label="Steps view" value={view} onChange={setView} options={[['write', 'Write'], ['preview', 'Preview'], ['split', 'Split']]} />
        </div>
      )}
      <div className={cn('flex gap-3', mode === 'split' ? 'flex-row' : 'flex-col')}>
        {mode !== 'preview' && write}
        {mode !== 'write' && preview}
      </div>
    </div>
  );
}

// "All teammates", then a checkbox per teammate, writing `assign`.
function TeammatesBox({ assign, onChange, boxRef }) {
  const team = teammatesState().list || [];
  const all = !!assign?.all;
  const has = (id) => (all ? !(assign.except || []).includes(id) : (assign.only || []).includes(id));
  const toggle = (id, on) => {
    if (all) {
      const except = (assign.except || []).filter((x) => x !== id);
      onChange({ all: true, except: on ? except : [...except, id] });
    } else {
      const only = (assign.only || []).filter((x) => x !== id);
      onChange({ all: false, only: on ? [...only, id] : only });
    }
  };
  return (
    <Box title="Teammates" data-slot="skill-teammates" innerRef={boxRef}>
      <label className="flex items-center justify-between gap-2 text-[13px]">
        <span>All teammates</span>
        <Switch
          data-slot="skill-all-teammates"
          checked={all}
          onCheckedChange={(on) => onChange(on ? { all: true, except: [] } : { all: false, only: team.filter((t) => has(t.id)).map((t) => t.id) })} />
      </label>
      {team.length === 0 && <Hint>No teammates yet. New ones get every skill set to All teammates.</Hint>}
      <div className="flex flex-col gap-1.5">
        {team.map((t) => (
          <label key={t.id} data-skill-teammate={t.id} className="flex items-center gap-2 text-[13px]">
            <Checkbox checked={has(t.id)} onCheckedChange={(v) => toggle(t.id, v === true)} />
            <TeammateAvatar teammate={t} size={18} />
            <span className="truncate">{t.name}</span>
          </label>
        ))}
      </div>
      {all && <Hint>A new teammate gets it too.</Hint>}
    </Box>
  );
}

function AppsBox({ apps, onChange }) {
  const known = APPS.filter((a) => !apps.includes(a.id));
  return (
    <Box title="Needs apps" data-slot="skill-apps">
      <div className="flex flex-wrap gap-1.5">
        {apps.length === 0 && <Hint>None. Add one if the steps rely on it.</Hint>}
        {apps.map((id) => (
          <span key={id} className="inline-flex items-center gap-0.5">
            <AppChip app={{ id, label: appLabel(id), known: APPS.some((a) => a.id === id) }} />
            <button type="button" aria-label={`Remove ${id}`} className="rounded-full p-0.5 text-fg-3 hover:bg-hover" onClick={() => onChange(apps.filter((a) => a !== id))}>
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
      </div>
      {known.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="self-start"><PlusIcon />Add</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {known.map((a) => <DropdownMenuItem key={a.id} onSelect={() => onChange([...apps, a.id])}>{a.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Hint>Apps connect in a later version. Until then the teammate is told the app is not connected.</Hint>
    </Box>
  );
}

function provenanceText(s) {
  if (!s) return '';
  if (s.found) return 'Found in the folder, copied there by hand.';
  if (s.source === 'teammate') return `Made by ${teammateById(s.owner)?.name || 'a teammate'} from a chat on ${day(s.createdAt)}.`;
  if (s.source === 'imported') return `Imported${s.imported?.from ? ` from ${s.imported.from}` : ''} on ${day(s.imported?.at || s.createdAt)}.`;
  if (s.source === 'builtin') return 'Shipped with Conn.';
  return `Made by you on ${day(s.createdAt)}.`;
}

/* The chat a use happened in, at its row when the call is known: the
   transcript draws back to it and scrolls it into view. */
async function openUse(u) {
  const chat = window.connChat;
  if (!u.chat || !chat?.chatOf?.(u.chat)) {
    toast('That chat is not open here', 'Open it from the list first; it may be in another folder.');
    return;
  }
  const key = await chat.open({ key: u.chat });
  if (!u.item || !key) return;
  await new Promise((r) => setTimeout(r, 120));
  const id = u.item.replace(/^row-/, '');
  window.dispatchEvent(new CustomEvent(SHOW_ROW, { detail: { id, selector: `#${CSS.escape(u.item)}`, done: () => {} } }));
}

function UsageBox({ name, version }) {
  const [u, setU] = useState(null);
  useEffect(() => {
    let live = true;
    api().usage(name).then((res) => { if (live) setU(res?.error ? null : res); }).catch(() => {});
    return () => { live = false; };
  }, [name, version]);
  const teammates = Object.keys(u?.byTeammate || {}).length;
  return (
    <Box title="Usage" data-slot="skill-usage-box">
      {!u?.count ? <Hint>Not used yet.</Hint> : (
        <>
          <ul className="flex flex-col gap-1">
            {u.recent.map((r, i) => {
              const mate = teammateById(r.teammate);
              return (
                <li key={`${r.at}-${i}`} data-skill-use={r.kind} className="flex items-center gap-2 text-[12.5px]">
                  {mate && <TeammateAvatar teammate={mate} size={16} />}
                  <span className="text-fg-2">{KIND[r.kind] || 'Read'}</span>
                  {r.origin === 'routine' && <span className="text-fg-3">· From a routine</span>}
                  <span className="text-fg-3">· {ago(r.at)}</span>
                  {r.chat && <button type="button" className="ml-auto text-[12px] text-fg-3 underline-offset-2 hover:text-foreground hover:underline" onClick={() => openUse(r)}>Open chat</button>}
                </li>
              );
            })}
          </ul>
          <Hint>Used {u.count} {u.count === 1 ? 'time' : 'times'} by {teammates} {teammates === 1 ? 'teammate' : 'teammates'}.</Hint>
        </>
      )}
    </Box>
  );
}

function byText(by) {
  if (by === 'person') return 'you';
  if (by === 'conn') return 'Conn';
  return teammateById(by)?.name || 'a teammate';
}

function VersionsBox({ name, version, current, boxRef }) {
  const [list, setList] = useState(null);
  const [viewing, setViewing] = useState(null);
  useEffect(() => {
    let live = true;
    api().versions(name).then((res) => { if (live) setList(Array.isArray(res) ? res : []); }).catch(() => live && setList([]));
    return () => { live = false; };
  }, [name, version]);
  const view = async (v) => {
    const res = await api().version(name, v.version).catch(() => null);
    setViewing({ ...v, text: res?.text ?? '' });
  };
  return (
    <Box title="Versions" data-slot="skill-versions" innerRef={boxRef}>
      {list === null ? <Spinner className="size-3.5 text-fg-3" /> : list.length === 0 ? <Hint>No earlier versions kept.</Hint> : (
        <ul className="flex flex-col gap-1">
          {list.map((v) => (
            <li key={v.version} data-skill-version={v.version} className="flex items-center gap-2 text-[12.5px]">
              <span className="font-medium tabular-nums">v{v.version}</span>
              <span className="min-w-0 truncate text-fg-3" title={v.why || ''}>
                by {byText(v.by)}{v.from ? `, from ${teammateById(v.from)?.name || 'a teammate'}'s suggestion` : ''}{v.at ? `, ${ago(v.at)}` : ''}
              </span>
              {v.current ? <span className="ml-auto text-[11px] text-fg-3">Now</span> : (
                <span className="ml-auto flex shrink-0 gap-1">
                  <Button variant="ghost" size="xs" onClick={() => view(v)}>View</Button>
                  <Button variant="ghost" size="xs" onClick={() => restoreVersion(name, v.version)}>Restore</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="sm:max-w-3xl" data-slot="skill-version-view">
          <DialogHeader>
            <DialogTitle>v{viewing?.version} of {name}</DialogTitle>
            <DialogDescription>What changed from this version to the one saved now. Restore saves it as a new version.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-auto">
            {viewing && <DiffView hunks={[{ before: viewing.text, after: current || '' }]} />}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setViewing(null)}>Close</Button>
            <Button onClick={() => { restoreVersion(name, viewing.version); setViewing(null); }}>Restore</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Box>
  );
}

// ------------------------------------------------------------ the page

export function SkillEditor() {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const editing = skillsState().editing;
  const key = editing?.name ? `n:${editing.name}` : editing?.proposal ? `p:${editing.proposal}` : `c:${editing?.teammate || ''}`;
  return editing ? <Editor key={key} editing={editing} /> : null;
}

function Editor({ editing }) {
  const proposal = editing.proposal ? proposalById(editing.proposal) : null;
  const creating = !!editing.create;
  const target = editing.name || proposal?.name || null;
  const [skill, setSkill] = useState(creating ? false : null);
  const [initial, setInitial] = useState(() => (creating ? blank(editing.teammate) : null));
  const [form, setForm] = useState(() => (creating ? blank(editing.teammate) : null));
  const [rawName, setRawName] = useState('');
  const [files, setFiles] = useState([]);
  const [active, setActive] = useState(SKILL);
  const [view, setView] = useState('write');
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState(null);
  const [asking, setAsking] = useState(false);
  const [renaming, setRenaming] = useState(null);
  const teammatesRef = useRef(null);
  const versionsRef = useRef(null);
  const live = skillByName(target);

  // The skill as main has it, read again when its version moves (a save
  // here, a restore, or a teammate's save while the page is open).
  const load = useCallback(async () => {
    if (!target) return;
    const s = await api().get(target).catch(() => null);
    if (!s || s.error) { setSkill(false); return; }
    setSkill(s);
    const f = formOf(s);
    if (proposal) Object.assign(f, { description: proposal.draft?.description ?? f.description, body: proposal.draft?.body ?? f.body });
    setInitial(formOf(s));
    setForm(f);
    setRawName(s.name);
    setFiles((s.files || []).map((x) => ({ path: x.path, orig: x.path, size: x.size })));
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (proposal && proposal.kind === 'create' && !skillByName(proposal.name)) {
      const f = { ...blank(proposal.teammate), name: proposal.name, description: proposal.draft?.description || '', body: proposal.draft?.body || '' };
      setSkill(false); setInitial(blank(proposal.teammate)); setForm(f); setRawName(proposal.name);
      return;
    }
    load();
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (skill && live && live.version !== skill.version && !saving) load(); }, [live?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Assign… and Versions in a row's menu open the page at that box.
  useEffect(() => {
    if (!skill) return;
    const ref = editing.section === 'teammates' ? teammatesRef : editing.section === 'versions' ? versionsRef : null;
    ref?.current?.scrollIntoView({ block: 'start' });
  }, [skill, editing.section]);

  // What is typed, as the slug it is saved under: "Weekly report" is
  // weekly-report.
  const name = validName(rawName.trim()) ? rawName.trim() : slugify(rawName);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const ops = useMemo(() => fileOps(files), [files]);
  const dirty = !!form && (JSON.stringify({ ...form, name }) !== JSON.stringify({ ...initial, name: skill?.name || initial?.name || '' }) || hasOps(ops));

  const writeTexts = files.filter((f) => !f.removed && typeof f.text === 'string').map((f) => ({ path: f.path, text: f.text }));
  const wrong = form ? problems({ name, description: form.description, body: form.body, files: writeTexts }, { by: 'person' }) : [];
  const fieldWrong = (field) => wrong.filter((w) => w.field === field && w.code !== 'secret');
  const secrets = wrong.filter((w) => w.code === 'secret');
  const taken = creating && name && skillByName(name) ? `a skill called ${name} is already in the library.` : '';
  const blocking = wrong.some((w) => w.code !== 'secret') || !!taken;

  // A file's text is read the first time it is opened.
  const openFile = async (path) => {
    setActive(path);
    const f = files.find((x) => x.path === path);
    if (!f || typeof f.text === 'string' || f.from || !f.orig) return;
    const res = await api().file(target, f.orig).catch((e) => ({ error: e.message }));
    setFiles((fs) => fs.map((x) => (x.path === path ? { ...x, text: res?.text ?? '', binary: !!res?.error, error: res?.error } : x)));
  };
  const editFile = (path, text) => setFiles((fs) => fs.map((x) => (x.path === path ? { ...x, text, dirty: true } : x)));
  const freePath = (base) => {
    let p = base;
    for (let i = 2; files.some((f) => !f.removed && f.path === p) || p === SKILL; i++) p = base.replace(/(\.[^.]+)?$/, `-${i}$1`);
    return p;
  };
  const addFromDisk = async () => {
    const picked = await api().pickFile().catch(() => null);
    if (!picked) return;
    if (picked.size > LIMITS.folderBytes) { toast('That file is too large', `A skill folder holds at most ${Math.round(LIMITS.folderBytes / 1024)} KB.`); return; }
    const path = freePath(picked.name);
    setFiles((fs) => [...fs, { path, from: picked.path, size: picked.size }]);
  };
  const newFile = () => {
    const path = freePath('notes.md');
    setFiles((fs) => [...fs, { path, text: '', size: 0 }]);
    setActive(path);
  };
  const removeFile = (path) => {
    setFiles((fs) => fs.flatMap((x) => (x.path !== path ? [x] : x.orig ? [{ ...x, removed: true }] : [])));
    if (active === path) setActive(SKILL);
  };
  const renameFile = (from, to) => {
    const t = to.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!t || t === from) return;
    if (t === SKILL || t.split('/').includes('..') || files.some((f) => !f.removed && f.path === t)) { toast('Pick another name', `${t} is taken or not a name inside the skill.`); return; }
    setFiles((fs) => fs.map((x) => (x.path === from ? { ...x, path: t } : x)));
    if (active === from) setActive(t);
  };

  const close = () => closeEditor();
  const leave = () => (dirty ? setAsking(true) : close());

  const save = async (force = false) => {
    if (!form || saving || blocking) return;
    setSaving(true);
    setServerError(null);
    const skillIn = { name, description: form.description, body: form.body, apps: form.apps, enabled: form.enabled, assign: form.assign, ...(hasOps(ops) && { files: ops }) };
    let res;
    if (proposal && proposal.state === 'open') {
      res = await decide(proposal.id, 'save', skillIn);
    } else {
      res = await api().save(skillIn, { from: skill ? skill.name : null, create: creating, force }).catch((e) => ({ error: e.message }));
    }
    setSaving(false);
    if (res?.secret) { setServerError({ text: res.error, secret: true }); return; }
    if (res?.error) { setServerError({ text: res.error }); return; }
    loadSkills();
    if (creating || proposal) {
      toast(proposal ? `Saved ${res.name || name}` : `Made ${res.name}`, 'Teammates see it from their next chat.');
      close();
      return;
    }
    // A rename reopens the page under the new name; anything else rereads
    // the skill as saved, with its new version.
    if (res?.name && res.name !== target) { editSkill({ name: res.name }); return; }
    load();
  };

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save(false);
      return;
    }
    // Escape asks before throwing edits away, and never also closes
    // Customize, which listens for it further up.
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      // A dialog or menu of this page closes itself; the page stays.
      if (e.target?.closest?.('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]')) return;
      leave();
    }
  };

  // "Start from" on a new skill: blank, or a copy of any skill's text.
  const startFrom = async (from) => {
    if (from === '__blank') { setForm((f) => ({ ...f, description: '', body: '', apps: [] })); return; }
    const s = await api().get(from).catch(() => null);
    if (s && !s.error) setForm((f) => ({ ...f, description: s.description, body: s.body, apps: (s.apps || []).map((a) => a.id) }));
  };

  if (skill === null || !form) {
    return <div data-slot="skill-editor" className="flex flex-1 items-center justify-center"><Spinner className="size-4 text-fg-3" /></div>;
  }
  if (skill === false && !creating && !proposal) {
    return (
      <div data-slot="skill-editor" className="flex flex-col gap-3">
        <Button variant="ghost" size="sm" className="self-start" onClick={close}><ArrowLeftIcon />Back to skills</Button>
        <p className="text-[13px] text-fg-3">This skill is gone.</p>
      </div>
    );
  }

  const activeFile = files.find((f) => f.path === active && !f.removed);
  const mate = proposal ? teammateById(proposal.teammate) : null;
  const descLen = Array.from(form.description).length;

  return (
    <div data-slot="skill-editor" data-skill={skill?.name || ''} className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="flex flex-none items-center gap-2 pb-4">
        <Button variant="ghost" size="sm" onClick={leave}><ArrowLeftIcon />Back to skills</Button>
        <h1 className="min-w-0 truncate font-semibold text-[18px]">
          {creating ? 'New skill' : proposal ? (proposal.kind === 'create' ? `${proposal.teammateName} wants to save a skill` : `${proposal.teammateName} suggests a change`) : skill.title}
        </h1>
        {skill && <span className="shrink-0 text-[12px] text-fg-3">v{skill.version}</span>}
        <div className="flex-1" />
        {proposal?.state === 'open' && (
          <Button variant="ghost" size="sm" onClick={async () => { const r = await decide(proposal.id, 'discard'); if (r?.ok) close(); }}>Discard suggestion</Button>
        )}
        {dirty && <Button variant="ghost" size="sm" onClick={() => setAsking(true)}>Discard changes</Button>}
        <Button size="sm" data-slot="skill-save" disabled={saving || blocking} onClick={() => save(false)} title="Save (Ctrl+S)">
          {saving && <Spinner className="size-3.5" />}Save
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        {proposal && (
          <div data-slot="skill-proposal-banner" className="mb-4 flex flex-col gap-1 rounded-[10px] border border-line bg-raised p-3 text-[13px]">
            <span className="flex items-center gap-2">
              {mate && <TeammateAvatar teammate={mate} size={18} />}
              <span className="font-medium">{proposal.kind === 'create' ? `${proposal.teammateName} wants to save ${proposal.name}` : `${proposal.teammateName} suggests a change to ${proposal.title}`}</span>
            </span>
            {proposal.why && <span className="text-fg-2">{proposal.why}</span>}
            {proposal.baseText && <span className="text-needs">Changed since {proposal.teammateName} suggested this. Saving writes the suggestion as it is; merge by hand below.</span>}
            {proposal.state !== 'open' && <span className="text-fg-3">This suggestion was {proposal.state === 'saved' ? 'saved' : 'discarded'}.</span>}
            {proposal.current && (
              <details className="mt-1">
                <summary className="cursor-pointer text-fg-3">What it changes from v{proposal.current.version}</summary>
                <div className="mt-2"><DiffView hunks={[{ before: proposal.current.body, after: proposal.draft?.body || '' }]} /></div>
              </details>
            )}
          </div>
        )}

        <div className="grid grid-cols-[minmax(0,1fr)_300px] gap-5">
          <div className="flex min-w-0 flex-col gap-4">
            {creating && (allSkills() || []).length > 0 && (
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-fg-3">Start from</span>
                <Select defaultValue="__blank" onValueChange={startFrom}>
                  <SelectTrigger size="sm" className="w-64" data-slot="skill-start-from"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__blank">A blank skill</SelectItem>
                    {(allSkills() || []).map((s) => <SelectItem key={s.name} value={s.name}>A copy of {s.title}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="skill-name" className="font-medium text-[13px]">Name</label>
              <Input
                id="skill-name"
                data-slot="skill-name"
                value={rawName}
                disabled={!!proposal}
                spellCheck={false}
                onChange={(e) => setRawName(e.target.value)}
                onBlur={() => { if (rawName && name) setRawName(name); }}
                placeholder="weekly-report"
                className="font-mono" />
              {rawName && name !== rawName.trim() && <Hint>Saved as <span className="font-mono">{name || '…'}</span></Hint>}
              {skill && name && name !== skill.name && <Hint>Renaming keeps {skill.name} working as another name for it.</Hint>}
              {rawName && fieldWrong('name').map((w) => <Hint key={w.code} tone="error">{cap(w.why)}</Hint>)}
              {taken && <Hint tone="error">{cap(taken)}</Hint>}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="skill-description" className="flex items-center justify-between font-medium text-[13px]">
                Description
                <span className={cn('font-normal text-[11px] tabular-nums', descLen > LIMITS.descMax ? 'text-failed' : 'text-fg-3')}>{descLen} / {LIMITS.descMax}</span>
              </label>
              <Input
                id="skill-description"
                data-slot="skill-description"
                value={form.description}
                onChange={(e) => set({ description: e.target.value.replace(/[\r\n]+/g, ' ') })}
                placeholder="Use when the person asks for the weekly sales report." />
              <Hint>One line on when to use it, best begun "Use when". Teammates choose a skill by this line.</Hint>
              {descLen > LIMITS.indexDesc && <Hint tone="warn">Past {LIMITS.indexDesc} characters the list a teammate is told cuts it short; read_skill still gives all of it.</Hint>}
              {form.description && fieldWrong('description').map((w) => <Hint key={w.code} tone="error">{cap(w.why)}</Hint>)}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-2 font-medium text-[13px]">Steps and files</span>
                <button type="button" data-skill-file={SKILL} onClick={() => setActive(SKILL)}
                  className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[12px]', active === SKILL ? 'bg-hover text-foreground' : 'text-fg-3 hover:bg-hover')}>
                  <FileIcon className="size-3" />{SKILL}
                </button>
                {files.filter((f) => !f.removed).map((f) => (
                  <span key={f.path} className="inline-flex items-center">
                    <button type="button" data-skill-file={f.path} onClick={() => openFile(f.path)}
                      className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[12px]', active === f.path ? 'bg-hover text-foreground' : 'text-fg-3 hover:bg-hover')}>
                      <FileIcon className="size-3" />{f.path}
                    </button>
                  </span>
                ))}
                <span className="flex-1" />
                <Button variant="ghost" size="xs" onClick={newFile}><FilePlusIcon />New file</Button>
                <Button variant="ghost" size="xs" onClick={addFromDisk}><FileUpIcon />Add file…</Button>
              </div>

              {active === SKILL ? (
                <Doc path={SKILL} value={form.body} onChange={(body) => set({ body })} view={view} setView={setView} />
              ) : activeFile ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 text-[12px] text-fg-3">
                    <span className="font-mono">{activeFile.path}</span>
                    <Button variant="ghost" size="xs" onClick={() => setRenaming({ from: activeFile.path, to: activeFile.path })}><PencilIcon />Rename</Button>
                    <Button variant="ghost" size="xs" onClick={() => removeFile(activeFile.path)}><Trash2Icon />Remove</Button>
                  </div>
                  {activeFile.from ? (
                    <Hint>Copied in from {activeFile.from} when you save.</Hint>
                  ) : activeFile.binary ? (
                    <Hint>{activeFile.error === 'big' ? 'Too large to edit here.' : 'Not a text file, so it is not shown here.'}</Hint>
                  ) : typeof activeFile.text !== 'string' ? (
                    <Spinner className="size-3.5 text-fg-3" />
                  ) : (
                    <Doc path={activeFile.path} value={activeFile.text} onChange={(t) => editFile(activeFile.path, t)} view={view} setView={setView} />
                  )}
                </div>
              ) : null}
              {form.body && active === SKILL && fieldWrong('body').map((w) => <Hint key={w.code} tone="error">{cap(w.why)}</Hint>)}
              {secrets.map((w) => (
                <Hint key={`${w.field}:${w.file || ''}:${w.line}`} tone="warn" data-slot="skill-secret">
                  {cap(w.why)} {w.file ? `${w.file}, line ${w.line}` : w.field === 'description' ? 'In the description.' : `Line ${w.line} of the steps.`}
                </Hint>
              ))}
              {serverError && (
                <div className="flex items-center gap-2" data-slot="skill-save-error">
                  <Hint tone="error">{cap(serverError.text)}</Hint>
                  {serverError.secret && <Button variant="outline" size="xs" onClick={() => save(true)}>Save anyway</Button>}
                </div>
              )}
              <Hint>Teammates see changes from their next chat.</Hint>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <TeammatesBox assign={form.assign} onChange={(assign) => set({ assign })} boxRef={teammatesRef} />
            <Box title="On" data-slot="skill-on">
              <label className="flex items-center justify-between gap-2 text-[13px]">
                <span>{form.enabled ? 'Given to the teammates above' : 'Kept from every teammate'}</span>
                <Switch checked={form.enabled} onCheckedChange={(enabled) => set({ enabled })} />
              </label>
              {skill?.problem && <Hint tone="error">{skill.problem}</Hint>}
            </Box>
            <AppsBox apps={form.apps} onChange={(apps) => set({ apps })} />
            {skill && (
              <>
                <Box title="Provenance" data-slot="skill-provenance-box">
                  <p className="text-[13px] text-fg-2">{provenanceText(skill)}</p>
                  {skill.aliases?.length > 0 && <Hint>Also answers to {skill.aliases.join(', ')}.</Hint>}
                </Box>
                <UsageBox name={skill.name} version={skill.version} />
                <VersionsBox name={skill.name} version={skill.version} current={skill.text} boxRef={versionsRef} />
              </>
            )}
          </div>
        </div>
      </div>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent role="alertdialog" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard your changes?</DialogTitle>
            <DialogDescription>What you changed on this page is not saved.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAsking(false)}>Keep editing</Button>
            <Button variant="destructive" onClick={() => { setAsking(false); close(); }}>Discard</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename {renaming?.from}</DialogTitle>
            <DialogDescription>A path inside the skill folder, such as examples/good.md.</DialogDescription>
          </DialogHeader>
          <Input value={renaming?.to || ''} onChange={(e) => setRenaming((r) => ({ ...r, to: e.target.value }))} className="font-mono"
            onKeyDown={(e) => { if (e.key === 'Enter') { renameFile(renaming.from, renaming.to); setRenaming(null); } }} />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button onClick={() => { renameFile(renaming.from, renaming.to); setRenaming(null); }}>Rename</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
