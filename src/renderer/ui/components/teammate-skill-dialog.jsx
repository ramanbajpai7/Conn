/* One of a teammate's own skills, to read and change (teammates phase 5).
   Opened from the Profile's Skills section or Customize › Skills. A skill is
   kept in the teammate's folder in Conn's data dir rather than the project,
   so this is where the person sees and edits it; Open hands the file to the
   system's editor for anyone who would rather. The checks are the ones
   save_skill runs (shared/memory-tool.js), shown inline. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ExternalLinkIcon, FolderOpenIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { SKILL_LIMITS, skillProblems } from '../../../shared/memory-tool.js';
import {
  closeSkillDialog, getMemoryVersion, loadAllSkills, loadSkills, memoryState, openSkill, skillDialog, subscribeMemory,
} from '../shell/memory-store.js';
import { teammateById } from '../shell/teammates-store.js';

export function TeammateSkillDialog() {
  useSyncExternalStore(subscribeMemory, getMemoryVersion, getMemoryVersion);
  const open = skillDialog();
  return open ? <SkillEditor key={`${open.teammate}:${open.name}`} teammate={open.teammate} name={open.name} /> : null;
}

function SkillEditor({ teammate, name }) {
  const mate = teammateById(teammate);
  const [skill, setSkill] = useState(null);
  const [form, setForm] = useState({ description: '', body: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    window.conn.memory.readSkill(teammate, name).then((s) => {
      if (!live) return;
      setSkill(s || false);
      if (s) setForm({ description: s.description || '', body: s.body || '' });
    }).catch(() => live && setSkill(false));
    return () => { live = false; };
  }, [teammate, name]);

  const save = async (e) => {
    e?.preventDefault?.();
    const wrong = skillProblems({ name, ...form, replace: true }, [name]);
    if (wrong) { setError(wrong.charAt(0).toUpperCase() + wrong.slice(1)); return; }
    setSaving(true);
    const res = await window.conn.memory.saveSkill(teammate, { name, ...form }).catch((err) => ({ error: err.message }));
    setSaving(false);
    if (res?.error) { setError(res.error.charAt(0).toUpperCase() + res.error.slice(1)); return; }
    loadSkills(teammate);
    if (memoryState().allSkills) loadAllSkills();
    closeSkillDialog();
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) closeSkillDialog(); }}>
      <DialogContent data-slot="teammate-skill-dialog" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {mate && <TeammateAvatar teammate={mate} size={20} />}
            <span className="font-mono text-[15px]">{name}</span>
          </DialogTitle>
          <DialogDescription>
            {mate ? `One of ${mate.name}'s own skills, kept in Conn's folder. Changes reach ${mate.name}'s next chat.` : 'A teammate\'s skill.'}
          </DialogDescription>
        </DialogHeader>
        {skill === null ? (
          <div className="flex justify-center py-8"><Spinner className="size-4 text-fg-3" /></div>
        ) : skill === false ? (
          <p className="py-4 text-[13px] text-fg-3">This skill is gone.</p>
        ) : (
          <form onSubmit={save} className="flex flex-col gap-3" noValidate>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="skill-description">When to use it</FieldLabel>
              <Input
                id="skill-description"
                value={form.description}
                maxLength={SKILL_LIMITS.descMax}
                onChange={(e) => { setError(''); setForm((f) => ({ ...f, description: e.target.value })); }} />
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="skill-body">Steps</FieldLabel>
              <Textarea
                id="skill-body"
                value={form.body}
                rows={12}
                className="max-h-[50vh] resize-none font-mono text-[12.5px]"
                onChange={(e) => { setError(''); setForm((f) => ({ ...f, body: e.target.value.slice(0, SKILL_LIMITS.body) })); }} />
            </Field>
            {error && <FieldError data-slot="skill-error" className="text-[12px]">{error}</FieldError>}
            <DialogFooter className="sm:justify-between">
              <div className="flex gap-1">
                <Button type="button" variant="ghost" size="sm" onClick={() => openSkill(teammate, name)}>
                  <ExternalLinkIcon />
                  Open
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => openSkill(teammate, name, true)}>
                  <FolderOpenIcon />
                  Show in folder
                </Button>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="ghost" disabled={saving} onClick={closeSkillDialog}>Cancel</Button>
                <Button type="submit" disabled={saving}>Save</Button>
              </div>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
