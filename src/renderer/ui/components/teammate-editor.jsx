/* Making a teammate and changing one. One dialog for both, mounted once in the
   shell and opened through teammates-store, so the rail's plus, its context
   menu and the chat header's pill all land on the same form.

   The pickers offer what the composer offers: the agents Conn knows, with the
   ones not installed shown and locked rather than left off, the models that
   agent lists, and the same four modes. The folder is picked with the system
   picker and not opened until a chat needs it.

   The checks are shared/teammate.js's, run here as you type once you have
   tried to save, and again by main, which has the last word. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { FolderIcon, InfoIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { ProviderLogo } from '@/components/provider-logo';
import { PROVIDERS } from '@/components/settings-panel';
import { MODES } from '@/components/composer';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { TemplateGallery } from '@/components/teammate-templates';
import { fill, freeName, templateById } from '../../../shared/teammate-templates.js';
import { loadRoutines } from '../shell/routines-store.js';
import { TeammateBot } from '@/components/teammate-bot';
import { cn } from '@/lib/utils';
import {
  COLORS, INSTRUCTIONS_MAX, MARKS, NAME_MAX, PROJECTS_MAX, ROLE_MAX, clip, colorOf, hexOf, markOf, problems,
} from '../../../shared/teammate.js';
import {
  askRemoveTeammate, closeEditor, getTeammatesVersion, subscribeTeammates, teammatesState,
} from '../shell/teammates-store.js';
import { project } from '../../project.js';
import { checkDocker, dockerAvailable, getComputersVersion, subscribeComputers } from '../shell/computers-store.js';
import { getMemoryVersion, loadCounts, memoryCount, startMemory, subscribeMemory } from '../shell/memory-store.js';
import { countsOf, getSkillsVersion, startSkills, subscribeSkills } from '../shell/skills-store.js';
import { SkillAssignDialog } from '@/components/skill-assign';
import { providerLabel } from '../shell/teammates-store.js';
import { COMPUTER_NEEDS_DOCKER, FixText, getDocker } from '../shell/computer-screen.jsx';

// Radix will not take an empty string as an item's value, and empty is what
// "whatever the CLI picks" is stored as.
const DEFAULT_MODEL = '__default';

// A new teammate's folder until it is saved: ~/Conn/<name>, made then, so
// what it saves on its computer never lands in whatever project was open.
const OWN = '__own';

const shortDir = (dir, home) => (home && dir?.startsWith(home) ? `~${dir.slice(home.length)}` : dir);

function blank() {
  const settings = window.conn?.settings?.snapshot?.() || {};
  return {
    name: '',
    role: '',
    color: null,
    mark: null,
    provider: settings.agent?.provider || 'claude',
    model: '',
    mode: settings.agent?.mode || 'ask',
    effort: '',
    dir: OWN,
    instructions: '',
    // Settled once Docker has answered: on where it can run, off where not.
    computer: null,
    lead: false,
    hires: false,
    // The template it started from, whose routines are made with it when
    // `routines` is on.
    template: null,
    routines: false,
    // Memory and Learn from chats (phase 5), both on by default on every agent.
    memory: true,
    review: true,
    // Keep history (phase 5b): Conn's own copy of its chats, on by default.
    history: true,
    // Full Claude setup: off, so a teammate starts light.
    fullSetup: false,
    // Projects it may hand work to (phase 6c).
    projects: [],
  };
}

export function TeammateEditor() {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  const { editor } = teammatesState();
  return editor ? <EditorDialog key={editor.teammate?.id || editor.template?.id || 'new'} editing={editor.teammate} template={editor.template} /> : null;
}

/* A new teammate starts on the first colour and the first mark nobody has,
   so the first twelve never share either unless someone picks it. */
function firstFree(others) {
  const color = COLORS.find((c) => !others.some((t) => t.color === c.id))?.id || COLORS[others.length % COLORS.length].id;
  const mark = MARKS.find((m) => !others.some((t) => t.mark === m)) || MARKS[others.length % MARKS.length];
  return { color, mark };
}

function applyTemplate(form, template, list) {
  if (!template || template.id === 'blank') return form;
  const taken = (key, value) => list.some((mate) => mate[key] === value);
  return {
    ...form,
    name: freeName(template, list.map((mate) => mate.name)),
    role: template.role,
    color: template.color && !taken('color', template.color) ? template.color : form.color,
    mark: template.mark && !taken('mark', template.mark) ? template.mark : form.mark,
    instructions: template.instructions,
    lead: !!template.lead && !list.some((mate) => mate.lead),
    hires: !!template.hires,
    // A template that works on the web asks for a computer; where Docker is
    // away the switch stays off whatever this says.
    computer: template.computer ? true : form.computer,
    template: template.id,
    routines: (template.routines || []).length > 0,
  };
}

function EditorDialog({ editing, template }) {
  const [form, setForm] = useState(() => {
    if (editing) return { ...editing, color: colorOf(editing.color, editing.id), mark: markOf(editing.mark, editing.id) };
    const list = teammatesState().list;
    return applyTemplate({ ...blank(), ...firstFree(list) }, template, list);
  });
  const [picking, setPicking] = useState(!editing && !template);
  const pick = (t) => {
    setForm((f) => applyTemplate(f, t, teammatesState().list));
    setPicking(false);
  };
  // The mark to go back to when Initials is switched off again.
  const [lastMark, setLastMark] = useState(() => (form.mark && form.mark !== 'initials' ? form.mark : MARKS[0]));
  const [catalog, setCatalog] = useState({ providers: [], models: [] });
  // Errors show once a save has been tried, then follow the typing, so the
  // form does not open on a wall of red.
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState(null);
  const [saving, setSaving] = useState(false);
  const home = project.home || '';

  useEffect(() => {
    window.conn.agent.models().then((d) => setCatalog({ providers: d?.providers || [], models: d?.models || [] })).catch(() => {});
  }, []);

  // Whether Docker can run a computer here, asked fresh each time the editor
  // opens so one started meanwhile is seen. A new teammate gets one by
  // default when it can.
  useSyncExternalStore(subscribeComputers, getComputersVersion, getComputersVersion);
  const docker = dockerAvailable();
  useEffect(() => {
    checkDocker().then((a) => setForm((f) => (f.computer === null ? { ...f, computer: !!a?.ok } : f)));
  }, []);
  const computerOn = docker?.ok === false ? false : !!form.computer;

  /* A folder a computer may not share (the home folder itself, a system
     folder, anything holding keys) is said under the field as soon as it is
     picked, not only on save: with Computer on it would be mounted read-write
     into the container. Main judges it again before every start. Off, the
     folder is only where the chats run, so it is not asked about. */
  const [mount, setMount] = useState({ dir: null, problem: null });
  useEffect(() => {
    if (!computerOn || !form.dir || form.dir === OWN) return undefined;
    let live = true;
    window.conn.computers?.checkFolder?.(form.dir)
      .then((r) => { if (live) setMount({ dir: form.dir, problem: r?.problem || null }); })
      .catch(() => {});
    return () => { live = false; };
  }, [computerOn, form.dir]);
  const mountProblem = computerOn && mount.dir === form.dir ? mount.problem : null;

  const others = teammatesState().list.filter((t) => t.id !== editing?.id);
  const check = (f) => problems({ ...f, dir: f.dir === OWN ? '/own' : f.dir }, others);
  const local = tried ? check(form) : null;
  const errors = { ...(mountProblem && { dir: mountProblem }), ...(local || {}), ...(refused || {}) };
  const set = (key) => (value) => { setRefused(null); setForm((f) => ({ ...f, [key]: value })); };

  const known = Object.keys(PROVIDERS);
  const installed = new Set(catalog.providers.filter((p) => p.installed).map((p) => p.id));
  const models = catalog.models.filter((m) => (m.provider || 'claude') === form.provider);
  // A teammate saved on a model the list no longer has keeps it on show,
  // rather than reading as reset to the default.
  const shownModels = form.model && !models.some((m) => m.value === form.model)
    ? [...models, { value: form.model, displayName: form.model }]
    : models;

  const pickProvider = (id) => setForm((f) => ({ ...f, provider: id, model: '' }));

  const pickFolder = async () => {
    const dir = await window.conn.teammates.pickFolder(form.dir && form.dir !== OWN ? form.dir : undefined).catch(() => null);
    if (dir) set('dir')(dir);
  };

  const save = async (e) => {
    e?.preventDefault?.();
    setTried(true);
    if (check(form) || mountProblem || saving) return;
    setSaving(true);
    let dir = form.dir;
    if (dir === OWN) {
      const own = await window.conn.onboarding.ownFolder(form.name.trim()).catch((err) => ({ error: err.message }));
      if (own?.error) { setSaving(false); return setRefused({ dir: own.error }); }
      dir = own.dir;
    }
    const body = {
      name: form.name, role: form.role, color: form.color, mark: form.mark, provider: form.provider, model: form.model, mode: form.mode,
      effort: form.effort, dir, instructions: form.instructions, lead: !!form.lead, hires: !!form.hires,
      memory: form.memory !== false, review: form.review !== false, history: form.history !== false,
      fullSetup: !!form.fullSetup,
      projects: (form.projects || []).map(({ dir, name, provider }) => ({ dir, name, ...(provider ? { provider } : {}) })),
      // Docker being away today does not take the computer off a teammate
      // that had one; only the switch does. Nor does a template turn one on
      // before Docker has answered: the switch is not live until it has.
      computer: docker?.ok ? !!form.computer : !!editing?.computer,
    };
    const res = editing
      ? await window.conn.teammates.update(editing.id, body).catch((err) => ({ error: err.message }))
      : await window.conn.teammates.create(body).catch((err) => ({ error: err.message }));
    setSaving(false);
    if (res?.fields) return setRefused(res.fields);
    // A save main could not write (a full disk, a read-only folder) is said
    // here, over the buttons, so the form and what was typed stay put.
    if (res?.error) return setRefused({ form: res.error });
    // Its template's routines, made on and in its name. One that fails is
    // left out: the teammate is saved, and routines can be added by hand.
    const from = !editing && form.routines && res?.teammate ? templateById(form.template) : null;
    if (from?.routines?.length) {
      for (const r of from.routines) {
        await window.conn.routines.create({ teammate: res.teammate.id, name: r.name, prompt: fill(r.prompt, dir), schedule: r.schedule, on: true }).catch(() => null);
      }
      loadRoutines();
    }
    closeEditor();
    // A new teammate is someone to talk to, so the chat with them opens.
    if (!editing && res?.teammate) window.connChat?.startTeammate?.(res.teammate);
  };

  const initialsOn = form.mark === 'initials';
  const pickMark = (mark) => { setLastMark(mark); set('mark')(mark); };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) closeEditor(); }}>
      {/* Header and footer stay put and only the form between them scrolls,
          so Save is on screen in a 900px window however long the form is.
          The dialog wears the colour being picked: the selected mark, the
          switches, focus rings and Save are the teammate's, as in its chat. */}
      <DialogContent
        data-tour="teammate-editor"
        style={tintStyle({ id: editing?.id, color: form.color })}
        className="flex max-h-[calc(100vh-48px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[660px]">
        {picking ? (
          <div data-slot="teammate-gallery" data-tour="teammate-gallery" className="flex min-h-0 flex-1 flex-col">
            <DialogHeader className="flex-none px-6 pt-5 pb-4">
              <DialogTitle>New teammate</DialogTitle>
              <DialogDescription>Start from a role, or from nothing. You can change everything before adding it.</DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
              <TemplateGallery onPick={pick} />
            </div>
          </div>
        ) : (
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col" noValidate>
          <DialogHeader className="flex-none px-6 pt-5 pb-4">
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'New teammate'}</DialogTitle>
            <DialogDescription>
              An agent you talk to by name, working in one folder on the agent and model you pick.
            </DialogDescription>
          </DialogHeader>

          <div data-slot="teammate-editor-body" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-5">

            {/* Who it is, on top: a live preview beside the name, role, colour
                and mark. What it runs on comes after. */}
            <div className="grid grid-cols-[176px_minmax(0,1fr)] gap-5">
              <div
                data-slot="avatar-preview"
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-list px-3 py-6 text-center">
                <TeammateAvatar teammate={{ id: editing?.id, name: form.name || '?', color: form.color, mark: form.mark }} size={88} className="mb-2.5" />
                <b className="max-w-full truncate text-[15px] font-semibold">{form.name.trim() || 'New teammate'}</b>
                <span className="max-w-full truncate text-[12.5px] text-fg-3">{form.role.trim() || 'Role'}</span>
              </div>

              <div className="flex min-w-0 flex-col gap-3.5">
                <div data-tour="teammate-who" className="grid grid-cols-2 gap-3">
                  <Field data-invalid={!!errors.name || undefined} className="gap-1.5">
                    <FieldLabel htmlFor="teammate-name">Name</FieldLabel>
                    <Input
                      id="teammate-name"
                      autoFocus
                      value={form.name}
                      placeholder="A first name"
                      aria-invalid={!!errors.name || undefined}
                      // Held to the limit in characters, the unit main counts in;
                      // maxLength counts UTF-16 units and lets half an emoji through.
                      onChange={(e) => set('name')(clip(e.target.value, NAME_MAX))} />
                    {errors.name && <FieldError className="text-[12px]">{errors.name}</FieldError>}
                  </Field>
                  <Field data-invalid={!!errors.role || undefined} className="gap-1.5">
                    <FieldLabel htmlFor="teammate-role">Role</FieldLabel>
                    <Input
                      id="teammate-role"
                      value={form.role || ''}
                      placeholder="What they do"
                      aria-invalid={!!errors.role || undefined}
                      onChange={(e) => set('role')(clip(e.target.value, ROLE_MAX))} />
                    {errors.role && <FieldError className="text-[12px]">{errors.role}</FieldError>}
                  </Field>
                </div>

                <Field className="gap-1.5">
                  <FieldLabel>Colour</FieldLabel>
                  <div role="radiogroup" aria-label="Avatar colour" className="grid grid-cols-12 gap-2 px-0.5 py-1">
                    {COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={form.color === c.id}
                        aria-label={c.name}
                        title={c.name}
                        onClick={() => set('color')(c.id)}
                        className={cn(
                          'aspect-square cursor-pointer rounded-full transition-transform hover:scale-110',
                          form.color === c.id && 'shadow-[0_0_0_2px_hsl(var(--sheet)),0_0_0_4px_var(--c)]',
                        )}
                        style={{ '--c': c.hex, backgroundColor: c.hex }} />
                    ))}
                  </div>
                </Field>

                <Field className="gap-1.5">
                  <div className="flex items-center justify-between">
                    <FieldLabel>Mark</FieldLabel>
                    <div role="radiogroup" aria-label="Avatar shows" className="inline-flex rounded-full border border-line p-0.5 text-[12px]">
                      {[['Mark', false], ['Initials', true]].map(([label, ini]) => (
                        <button
                          key={label}
                          type="button"
                          role="radio"
                          aria-checked={initialsOn === ini}
                          onClick={() => set('mark')(ini ? 'initials' : lastMark)}
                          className={cn(
                            'h-6 cursor-pointer rounded-full px-2.5 transition-colors',
                            initialsOn === ini ? 'bg-raised text-fg shadow-[inset_0_0_0_1px_hsl(var(--line))]' : 'text-fg-3 hover:text-fg-2',
                          )}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Avatar mark"
                    aria-disabled={initialsOn || undefined}
                    className={cn('grid grid-cols-6 gap-2 transition-opacity', initialsOn && 'opacity-40')}>
                    {MARKS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={!initialsOn && form.mark === m}
                        aria-label={m}
                        title={m}
                        onClick={() => pickMark(m)}
                        className={cn(
                          'grid h-11 cursor-pointer place-items-center rounded-[10px] border border-line text-fg-2 transition-colors hover:bg-hover hover:text-fg',
                          !initialsOn && form.mark === m && 'border-switch-on bg-switch-on/10 text-fg',
                        )}>
                        <TeammateBot mark={m} hex={hexOf(form.color)} size={30} full={false} still />
                      </button>
                    ))}
                  </div>
                </Field>
              </div>
            </div>

            <div className="h-px bg-line" />

            <div className="grid grid-cols-3 gap-3">
              <Field className="gap-1.5">
                <FieldLabel>Agent</FieldLabel>
                <Select value={form.provider} onValueChange={pickProvider}>
                  <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {known.map((id) => (
                        // One that is not installed is shown and locked, as the
                        // composer shows it, so the list does not change shape
                        // from one machine to the next.
                        <SelectItem key={id} value={id} disabled={!installed.has(id) && id !== form.provider}>
                          <ProviderLogo id={id} />
                          {PROVIDERS[id].label}
                          {!installed.has(id) && <span className="text-muted-foreground text-xs">not installed</span>}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {errors.provider && <FieldError className="text-[12px]">{errors.provider}</FieldError>}
              </Field>

              <Field className="gap-1.5">
                <FieldLabel>Model</FieldLabel>
                <Select value={form.model || DEFAULT_MODEL} onValueChange={(v) => set('model')(v === DEFAULT_MODEL ? '' : v)}>
                  <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={DEFAULT_MODEL}>Default</SelectItem>
                      {shownModels.map((m) => (
                        <SelectItem key={m.value} value={m.value}>{m.displayName || m.value}</SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="gap-1.5">
                <FieldLabel>Permission mode</FieldLabel>
                <Select value={form.mode} onValueChange={set('mode')}>
                  <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {MODES.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <Field data-invalid={!!errors.dir || undefined} className="gap-1.5">
              <FieldLabel>Folder</FieldLabel>
              <div className="flex items-center gap-2">
                <span
                  title={form.dir === OWN ? undefined : form.dir}
                  data-slot="teammate-folder"
                  className={cn('min-w-0 flex-1 truncate rounded-md border px-2.5 py-1.5 text-[13px]', !form.dir && 'text-muted-foreground', errors.dir && 'border-destructive')}>
                  {form.dir === OWN
                    ? <>A folder of its own <span className="text-fg-3">~/Conn/{form.name.trim() || 'its name'}</span></>
                    : form.dir ? shortDir(form.dir, home) : 'No folder yet'}
                </span>
                {!editing && form.dir !== OWN && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => set('dir')(OWN)}>Its own</Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={pickFolder}>
                  <FolderIcon />
                  Choose
                </Button>
              </div>
              {errors.dir && <FieldError className="text-[12px]">{errors.dir}</FieldError>}
            </Field>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="teammate-instructions">Instructions</FieldLabel>
              <Textarea
                id="teammate-instructions"
                value={form.instructions}
                rows={4}
                placeholder="What this teammate should always know: its role, how terse to be, what to check before it says done."
                className="max-h-60 resize-none text-[13px]"
                onChange={(e) => set('instructions')(clip(e.target.value, INSTRUCTIONS_MAX))} />
            </Field>

            <ProjectsField form={form} set={set} others={others} home={home} providers={catalog.providers} error={errors.projects} />

            {editing && <SkillsRow editing={editing} />}

            {/* The switches, one card of rows, each switch on the right as in
                Settings and the Profile. A row says what it does in one line;
                the longer story is behind its (i). */}
            <div data-slot="teammate-switches" className="divide-y divide-line rounded-[10px] border border-line px-3.5">
              <MemoryRow form={form} set={set} editing={editing} />

              {form.provider === 'claude' && (
                <ToggleRow
                  id="teammate-full-setup"
                  slot="teammate-full-setup-switch"
                  tour="teammate-full-setup"
                  label="Full Claude setup"
                  checked={!!form.fullSetup}
                  onChange={set('fullSetup')}
                  line={form.fullSetup ? 'Your CLAUDE.md, plugins, skills, MCP servers and every built-in tool.' : 'Light: Conn\'s tools plus reading files and the web.'}
                  more="Off, a chat starts at about 7k tokens instead of about 30k. Your CLAUDE.md, plugins, MCP servers, connectors and Claude's coding tools stay out. Project work still runs in a full project session. Takes effect on the next session." />
              )}

              <ToggleRow
                id="teammate-computer"
                slot="teammate-computer-switch"
                label="Computer"
                checked={computerOn}
                disabled={!docker || docker.ok === false}
                dim={docker?.ok === false}
                onChange={set('computer')}
                line={docker?.ok === false
                  ? (
                    // Said once, in plain words, with a way to get Docker: the
                    // teammate is saved and works without a computer meanwhile.
                    <span data-slot="teammate-computer-docker">
                      {docker.reason} <FixText>{docker.fix}</FixText>
                      {docker.url && (
                        <>
                          {' '}
                          <button
                            type="button"
                            data-slot="get-docker"
                            className="cursor-pointer text-fg-2 underline underline-offset-2 hover:text-fg"
                            onClick={() => getDocker(docker.url)}>
                            Get Docker
                          </button>
                        </>
                      )}
                    </span>
                  )
                  : 'A Linux desktop of its own, in Docker.'}
                more={docker?.ok === false ? COMPUTER_NEEDS_DOCKER : 'It has a browser and your folder, and you can watch it work or take over. Needs Docker running on this computer.'} />

              {/* The lead plans and hands out work; there is at most one, so
                  turning it on here says whom it takes over from, and saving
                  moves it (main clears it on the other in the same save). */}
              <ToggleRow
                id="teammate-lead"
                slot="teammate-lead-switch"
                label="Lead"
                checked={!!form.lead}
                onChange={set('lead')}
                line="Plans the work and hands it out. The others report back to it."
                after={form.lead && others.find((t) => t.lead) && (
                  <p data-slot="teammate-lead-takes-over" className="text-[12px] text-fg-2">Takes over from {others.find((t) => t.lead).name}</p>
                )} />

              {/* create_teammate for a teammate that is not the lead: a bot
                  designer. The lead can always add teammates. */}
              <ToggleRow
                id="teammate-hires"
                slot="teammate-hires-switch"
                label="Adds teammates"
                checked={!!form.lead || !!form.hires}
                disabled={!!form.lead}
                onChange={set('hires')}
                line={form.lead ? 'The lead can always add teammates when you ask.' : 'Can add new teammates to the team when you ask it to.'} />

              {!editing && templateById(form.template)?.routines?.length > 0 && (
                <ToggleRow
                  id="teammate-routines"
                  slot="teammate-routines-switch"
                  label="Start its routines"
                  checked={!!form.routines}
                  onChange={set('routines')}
                  line={templateById(form.template).routines.map((r) => r.name).join(', ')} />
              )}
            </div>
          </div>

          <DialogFooter data-slot="teammate-editor-footer" data-tour="teammate-editor-footer" className="flex-none items-center border-line border-t px-6 py-3">
            {editing && (
              <Button
                type="button"
                variant="ghost"
                className="mr-auto text-failed hover:text-failed"
                disabled={saving}
                data-action="delete-teammate"
                onClick={() => { closeEditor(); askRemoveTeammate(editing); }}>
                <Trash2Icon />
                Delete teammate
              </Button>
            )}
            {errors.form && <FieldError data-slot="teammate-save-error" className={cn('text-[12px]', !editing && 'mr-auto')}>{errors.form}</FieldError>}
            <Button type="button" variant="ghost" disabled={saving} onClick={closeEditor}>Cancel</Button>
            <Button type="submit" disabled={saving || !!mountProblem}>
              {editing ? 'Save' : 'Add teammate'}
            </Button>
          </DialogFooter>
        </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* What Learn from chats does on this agent: which model reads the chat, and
   whether the agent keeps that short session anywhere. */
function reviewWords(provider) {
  const name = providerLabel(provider);
  if (provider === 'claude') return 'Every few turns, Conn asks Claude\'s smallest model (Haiku, at its lowest effort) what is worth remembering from the chat. If your account refuses Haiku, it uses the chat\'s own model instead. Nothing is added to Claude\'s history.';
  if (provider === 'codex') return 'Every few turns, Conn asks Codex\'s smallest model, at its lowest effort, what is worth remembering from the chat, on a thread Codex does not keep.';
  return `Every few turns, Conn asks ${name}, on the same model as the chat, what is worth remembering. ${name} may keep that short session in its own history; Conn's lists leave it out.`;
}

/* The Skills row (phase 6): how many skills from Conn's library this
   teammate is given, and Choose…, the same picker as the Profile's. Only for
   a teammate that exists: a new one gets every skill marked All teammates,
   and is given more once it is made. */
function SkillsRow({ editing }) {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  useEffect(() => { startSkills(); }, []);
  const [choosing, setChoosing] = useState(false);
  const n = countsOf(editing.id).given || 0;
  return (
    <div id="teammate-skills" data-slot="teammate-skills-row" className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium text-sm">Skills</span>
        <p className="text-muted-foreground text-[12px]">Procedures from Conn's library it follows, on whatever agent it runs.</p>
      </div>
      <span className="flex shrink-0 items-center gap-2 text-[12px] text-fg-3">
        <span data-slot="teammate-skills-count">{n} {n === 1 ? 'skill' : 'skills'}</span>
        <span aria-hidden="true">·</span>
        <button type="button" className="cursor-pointer text-fg-2 underline-offset-2 hover:underline" onClick={() => setChoosing(true)}>Choose…</button>
      </span>
      <SkillAssignDialog mate={editing} open={choosing} onOpenChange={setChoosing} />
    </div>
  );
}

/* A switch row: the label and one line on the left, the switch on the right,
   as Settings and the Profile have it. `more` is the long version, behind an
   (i) beside the label, so the form stays one line a row. The switch stays a
   direct child of the row: scripts read its row's text through it. */
function ToggleRow({ id, slot, tour, label, line, more, after, aside, checked, disabled, dim = disabled, onChange }) {
  return (
    <Field orientation="horizontal" data-disabled={dim || undefined} data-tour={tour} className="items-center gap-4 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          {more && <MoreInfo label={label}>{more}</MoreInfo>}
          {aside && <span className="ml-auto">{aside}</span>}
        </div>
        <p className="text-muted-foreground text-[12px]">{line}</p>
        {after}
      </div>
      <Switch
        id={id}
        data-slot={slot}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)} />
    </Field>
  );
}

// The (i) beside a label: the paragraph a row used to carry, on demand.
function MoreInfo({ label, children }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`About ${label}`}
          title={`About ${label}`}
          className="grid size-4 cursor-pointer place-items-center rounded-full text-fg-3 outline-none hover:text-fg-2 focus-visible:ring-2 focus-visible:ring-ring/60">
          <InfoIcon className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 p-3 text-[12.5px] text-fg-2 leading-relaxed">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/* The Memory rows: notes on or off for this teammate, Learn from chats (the
   review pass), Keep history, and the counts, a link to the list in the
   Profile. The list itself lives there, beside the chat, not in this form. */
function MemoryRow({ form, set, editing }) {
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  useEffect(() => { startMemory(); loadCounts(); }, []);
  const on = form.memory !== false;
  const memories = editing ? memoryCount(editing.id) : 0;

  const counts = `${memories} ${memories === 1 ? 'memory' : 'memories'}`;
  return (
    <div data-slot="teammate-memory-row" className="flex flex-col divide-y divide-line">
      <ToggleRow
        id="teammate-memory"
        label="Memory"
        checked={on}
        onChange={set('memory')}
        line="Keeps short notes across chats, on this computer."
        more="Your preferences, decisions and where things live, carried from one chat to the next. Kept on this computer; the list is in the Profile."
        aside={editing ? (
          <button
            type="button"
            data-slot="teammate-memory-counts"
            className="cursor-pointer text-[12px] text-fg-3 underline-offset-2 hover:text-fg-2 hover:underline"
            onClick={() => { closeEditor(); window.connChat?.profile?.(editing.id, 'memory'); }}>
            {counts}
          </button>
        ) : (
          <span data-slot="teammate-memory-counts" className="text-[12px] text-fg-3">{counts}</span>
        )} />
      <ToggleRow
        id="teammate-review"
        label="Learn from chats"
        checked={on && form.review !== false}
        disabled={!on}
        onChange={set('review')}
        line="Every few turns, saves what is worth remembering."
        more={reviewWords(form.provider)} />
      <ToggleRow
        id="teammate-history"
        label="Keep history"
        checked={form.history !== false}
        onChange={set('history')}
        line="Conn's own searchable copy of every chat."
        more="Nothing is lost when an agent cleans up its own history. Off stops new copies; what is kept stays until you delete it." />
    </div>
  );
}

/* Projects (teammates phase 6c, spec section 9): the folders this teammate
   may start project sessions in. Each is named for what the teammate calls
   it; a project runs on the teammate's agent unless one is picked for it. */
const SAME = '__same__';
const lastSeg = (dir) => String(dir || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir;

function ProjectsField({ form, set, others, home, providers, error }) {
  const list = form.projects || [];
  const full = list.length >= PROJECTS_MAX;
  const have = new Set(list.map((p) => p.dir));
  const add = (dir) => {
    if (!dir || have.has(dir) || full) return;
    let name = lastSeg(dir);
    for (let n = 2; list.some((p) => p.name.toLowerCase() === name.toLowerCase()); n += 1) name = `${lastSeg(dir)} ${n}`;
    set('projects')([...list, { dir, name }]);
  };
  const edit = (i, patch) => set('projects')(list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const drop = (i) => set('projects')(list.filter((_, j) => j !== i));
  const choose = async () => {
    const dir = await window.conn.teammates.pickFolder(undefined).catch(() => null);
    if (dir) add(dir);
  };
  // Its own folder first, then each teammate's, each once.
  const theirs = [{ id: 'self', name: form.name.trim() || 'Its', dir: form.dir === OWN ? '' : form.dir }, ...(others || [])]
    .filter((t, i, all) => t.dir && !have.has(t.dir) && all.findIndex((x) => x.dir === t.dir) === i);
  const recents = [...new Set([...(project.projects || []).map((p) => p.dir || p), ...(project.recents || []).map((r) => r.dir || r)])]
    .filter((d) => typeof d === 'string' && d && !have.has(d) && !theirs.some((t) => t.dir === d)).slice(0, 6);
  const runsOn = form.provider;
  return (
    <Field data-invalid={!!error || undefined} className="gap-1.5">
      <FieldLabel>Projects</FieldLabel>
      <p className="-mt-1 text-[12px] text-fg-3">Folders it can start work in. The work runs as a project chat you can open.</p>
      <div data-slot="teammate-projects" className="flex flex-col gap-1.5">
        {list.map((p, i) => (
          <div key={p.dir} data-project={p.name} className="flex items-center gap-2 rounded-md border border-line px-2 py-1">
            <FolderIcon className="size-3.5 shrink-0 text-fg-3" />
            <Input
              aria-label="Project name"
              value={p.name}
              maxLength={40}
              onChange={(e) => edit(i, { name: e.target.value })}
              className="h-7 w-32 shrink-0 border-none px-1 text-[13px] shadow-none" />
            <span title={p.dir} className="min-w-0 flex-1 truncate text-[12px] text-fg-3">{shortDir(p.dir, home)}</span>
            <Select value={p.provider || SAME} onValueChange={(v) => edit(i, { provider: v === SAME ? undefined : v })}>
              <SelectTrigger size="sm" aria-label="Runs on" data-slot="project-runs-on" className="h-7 w-auto shrink-0 text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={SAME}>Same as {form.name.trim() || 'teammate'}</SelectItem>
                  {(providers || []).filter((x) => x.installed && x.id !== runsOn).map((x) => (
                    <SelectItem key={x.id} value={x.id}>Runs on {providerLabel(x.id)}</SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Remove ${p.name}`} onClick={() => drop(i)}>
              <XIcon />
            </Button>
          </div>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="self-start" disabled={full} data-slot="teammate-add-project">
              <PlusIcon />
              {full ? `${PROJECTS_MAX} projects at most` : 'Add project'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-[360px]">
            {theirs.length > 0 && <DropdownMenuLabel className="text-[11.5px] text-fg-3">Teammates' folders</DropdownMenuLabel>}
            {theirs.map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => add(t.dir)}>
                <FolderIcon />
                <span className="truncate">{lastSeg(t.dir)} ({t.name}'s folder)</span>
              </DropdownMenuItem>
            ))}
            {recents.length > 0 && <DropdownMenuLabel className="text-[11.5px] text-fg-3">Recent</DropdownMenuLabel>}
            {recents.map((d) => (
              <DropdownMenuItem key={d} onSelect={() => add(d)} title={d}>
                <FolderIcon />
                <span className="truncate">{lastSeg(d)}</span>
              </DropdownMenuItem>
            ))}
            {(theirs.length > 0 || recents.length > 0) && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={choose} data-slot="teammate-project-choose">Choose a folder…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <FieldError className="text-[12px]">{error}</FieldError>}
    </Field>
  );
}
