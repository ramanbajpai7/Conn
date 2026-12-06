/* The one review step every import goes through (phase 6, spec 7.3): from a
   folder, a shelf of skill folders, a SKILL.md, or a CLI skill copied to
   Conn. Main has already read what would come in (skills:importScan) and
   said, per skill, which front matter keys it removes and why, which lines
   look like secrets (masked), any name clash and a free name to use
   instead. Nothing is written until Import. Imported skills reach nobody
   until the person gives them to someone, which is said plainly here: they
   are instructions teammates will follow. */
import { useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { applyImport, closeImport, getSkillsVersion, skillsState, subscribeSkills } from '../shell/skills-store.js';
import { validName, reserved, WHY } from '../../../shared/conn-skill.js';

const size = (n) => (n < 1024 ? `${n} B` : `${Math.round(n / 102.4) / 10} KB`);

// What the person settled on for one skill: ticked, the name, Replace.
const choiceOf = (s) => ({
  on: !s.error,
  name: s.clash || s.reserved ? s.suggest || s.name : s.name,
  replace: false,
});

export function SkillImportDialog() {
  useSyncExternalStore(subscribeSkills, getSkillsVersion, getSkillsVersion);
  const importing = skillsState().importing;
  const [choices, setChoices] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setChoices((importing?.skills || []).map(choiceOf)); }, [importing]);
  if (!importing) return null;
  const skills = importing.skills || [];
  const set = (i, patch) => setChoices((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const ready = choices.filter((c, i) => c.on && !skills[i]?.error);
  const bad = choices.some((c, i) => c.on && !c.replace && (!validName(c.name) || reserved(c.name) || (skills[i]?.clash && c.name === skills[i].name)));

  const go = async () => {
    setBusy(true);
    await applyImport(choices.map((c, i) => ({ c, s: skills[i] })).filter(({ c, s }) => c.on && !s.error)
      .map(({ c, s }) => ({ from: s.from, name: c.replace ? s.name : c.name, replace: c.replace })));
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) closeImport(); }}>
      <DialogContent data-slot="skill-import" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{skills.length === 1 ? 'Import a skill' : `Import ${skills.length} skills`}</DialogTitle>
          <DialogDescription className="break-all">{importing.source}</DialogDescription>
        </DialogHeader>
        <p className="rounded-md border border-line bg-muted/40 px-3 py-2 text-[13px] text-fg-2">
          Imported skills are instructions your teammates will follow. Read them before you give them to anyone.
          They start given to nobody.
        </p>
        <div className="flex max-h-[52vh] flex-col gap-2 overflow-y-auto">
          {skills.map((s, i) => {
            const c = choices[i] || choiceOf(s);
            const nameWrong = c.on && !c.replace && (!validName(c.name) ? WHY.name() : reserved(c.name) ? WHY.reserved() : s.clash && c.name === s.name ? `a skill called ${s.name} is already in the library.` : '');
            return (
              <div key={s.from} data-import-skill={s.name || s.from} className={cn('rounded-lg border border-line p-3', s.error && 'opacity-70')}>
                <div className="flex items-start gap-3">
                  {skills.length > 1 && (
                    <Checkbox checked={c.on} disabled={!!s.error} onCheckedChange={(v) => set(i, { on: v === true })} aria-label={`Import ${s.name}`} className="mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-[13px]">{s.name || '(no name)'}</span>
                      <span className="shrink-0 text-[11px] text-fg-3">{size(s.size || 0)}{s.files?.length ? ` · ${s.files.length} ${s.files.length === 1 ? 'file' : 'files'}` : ''}</span>
                    </div>
                    <div className="text-[13px] text-fg-2">{s.description}</div>
                    {s.error && <div data-slot="import-error" className="mt-1 text-[12px] text-failed">{s.error}</div>}
                    {s.removed?.length > 0 && (
                      <ul data-slot="import-removed" className="mt-1.5 flex flex-col gap-0.5 text-[12px] text-fg-3">
                        {s.removed.map((r) => <li key={r.key}>Removes <span className="font-mono">{r.key}</span>: {r.why}.</li>)}
                      </ul>
                    )}
                    {s.secrets?.length > 0 && (
                      <ul data-slot="import-secrets" className="mt-1.5 flex flex-col gap-0.5 text-[12px] text-needs">
                        {s.secrets.map((x) => (
                          <li key={`${x.where}:${x.line}`}>
                            Looks like a secret in {x.where}, line {x.line}: <span className="font-mono">{x.masked}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {(s.clash || s.reserved) && !s.error && (
                      <div data-slot="import-clash" className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-fg-2">
                        <span>{s.reserved ? 'Names starting conn- are kept for Conn\'s own skills.' : 'The library already has a skill by this name.'}</span>
                        {s.clash?.canReplace && (
                          <label className="flex items-center gap-1.5">
                            <Checkbox checked={c.replace} onCheckedChange={(v) => set(i, { replace: v === true })} />
                            Replace it
                          </label>
                        )}
                        {!c.replace && (
                          <span className="flex items-center gap-1.5">
                            Import as
                            <Input value={c.name} onChange={(e) => set(i, { name: e.target.value.trim().toLowerCase() })} className="h-7 w-48 font-mono text-[12px]" aria-label="Name to import as" />
                          </span>
                        )}
                      </div>
                    )}
                    {nameWrong && <div className="mt-1 text-[12px] text-failed">{nameWrong.charAt(0).toUpperCase() + nameWrong.slice(1)}</div>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={closeImport} disabled={busy}>Cancel</Button>
          <Button onClick={go} disabled={busy || !ready.length || bad} data-slot="import-apply">
            {ready.length > 1 ? `Import ${ready.length}` : 'Import'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
