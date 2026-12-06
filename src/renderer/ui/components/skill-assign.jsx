/* Which of Conn's skills one teammate is given (phase 6, spec section 2.1),
   chosen from the teammate's side: the whole library with a checkbox each,
   grouped by where each skill came from. Saving writes each skill's own
   assignment, the same one the editor's Teammates box changes, so both
   sides always agree. A skill that is off stays off; ticking it here only
   decides who has it once it is on. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { usePaneCover } from '../shell/Shell';
import {
  allSkills, assignTeammate, assignedTo, getSkillsVersion, startSkills, subscribeSkills,
} from '../shell/skills-store.js';
import { teammateById } from '../shell/teammates-store.js';
import { titleOf } from '../../../shared/conn-skill.js';

// The groups in the order the picker shows them. A teammate's own skills
// come first, then everyone else's by who made them.
function groupsFor(list, mate) {
  const groups = new Map();
  const add = (key, label, s) => {
    if (!groups.has(key)) groups.set(key, { label, skills: [] });
    groups.get(key).skills.push(s);
  };
  for (const s of list) {
    if (s.source === 'teammate' && s.owner === mate.id) add('own', `Made by ${mate.name}`, s);
    else if (s.source === 'teammate') add(`tm:${s.owner}`, `Made by ${teammateById(s.owner)?.name || 'a teammate'}`, s);
    else if (s.source === 'builtin') add('builtin', 'Built in', s);
    else if (s.source === 'imported') add('imported', 'Imported', s);
    else add('person', 'Yours', s);
  }
  const rank = (k) => (k === 'own' ? 0 : k === 'builtin' ? 1 : k === 'person' ? 2 : k === 'imported' ? 3 : 4);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[1].label.localeCompare(b[1].label));
}

export function SkillAssignDialog({ mate, open, onOpenChange }) {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  usePaneCover(open);
  useEffect(() => { startSkills(); }, []);
  const list = allSkills() || [];
  const [ticked, setTicked] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  // Read the assignment afresh each time the picker opens.
  useEffect(() => {
    if (open && mate) setTicked(new Set((allSkills() || []).filter((s) => assignedTo(s, mate.id)).map((s) => s.name)));
  }, [open, mate?.id]);
  const groups = useMemo(() => (mate ? groupsFor(list, mate) : []), [list, mate]);
  if (!mate) return null;

  const toggle = (name, on) => setTicked((prev) => {
    const next = new Set(prev);
    if (on) next.add(name); else next.delete(name);
    return next;
  });
  const save = async () => {
    setSaving(true);
    const res = await assignTeammate(mate.id, [...ticked]);
    setSaving(false);
    if (!res?.error) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="skill-assign" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Skills for {mate.name}</DialogTitle>
          <DialogDescription>{mate.name} is told about the ticked skills from its next chat, whatever agent it runs on.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 max-h-[55vh] overflow-y-auto px-1">
          {!list.length && <p className="py-6 text-center text-[13px] text-fg-3">Conn's library has no skills yet. Make one in Marketplace › Skills.</p>}
          {groups.map(([key, g]) => (
            <div key={key} className="mb-3">
              <div className="mb-1 px-1 font-medium text-[11.5px] text-fg-3">{g.label}</div>
              <div className="overflow-hidden rounded-[10px] border border-line">
                {g.skills.map((s) => (
                  <label
                    key={s.name}
                    data-skill-assign={s.name}
                    className="flex cursor-pointer items-start gap-2.5 px-3 py-2 transition-colors hover:bg-hover [&+&]:border-line [&+&]:border-t">
                    <Checkbox className="mt-0.5" checked={ticked.has(s.name)} onCheckedChange={(v) => toggle(s.name, v === true)} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-medium">
                        {titleOf(s.name)}
                        {!s.enabled && <span className="ml-1.5 font-normal text-[11.5px] text-fg-3">off</span>}
                      </span>
                      <span className="truncate text-[12px] text-fg-3" title={s.description}>{s.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={saving} onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
