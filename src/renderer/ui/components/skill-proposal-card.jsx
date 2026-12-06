/* A teammate's suggestion for a skill it does not own (phase 6, spec
   section 5.2), drawn after the turn as a decision card in the same style
   as a permission: who suggests what, the one line, the why, and a diff
   against the skill as it is now. Save writes it as a new version by the
   person, Edit… opens the editor prefilled (saving there approves it with
   the edits) and Discard drops it. The turn never waited for this: the
   teammate carried on and hears the answer with its next message. */
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { DiffView } from '@/components/diff-view';
import { DECISION_CARD, KeyHint, NeedsYou, chipClass } from '@/components/perm-preview';
import { decide, openSkills } from '../shell/skills-store.js';
import { cn } from '@/lib/utils';

const FOLD = 12;
const KEYS = { y: 'save', e: 'edit', n: 'discard' };

export function SkillProposalCard({ proposal: p, className }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!p) return null;
  const who = p.teammateName || 'A teammate';
  const change = p.kind === 'change' && p.current;
  const head = change ? <>{who} suggests a change to <span className="font-medium">{p.title}</span></> : <>{who} wants to save a skill</>;
  const lines = String(p.draft?.body || '').split('\n');
  const folded = !all && lines.length > FOLD;
  // A change whose base moved since: what it was, what is there now, and
  // what the teammate suggests, so the person sees both edits.
  const moved = change && p.baseText;

  const act = async (what) => {
    if (busy) return;
    if (what === 'edit') { openSkills({ proposal: p.id }); return; }
    setBusy(true);
    await decide(p.id, what);
    setBusy(false);
  };

  return (
    <div
      data-skill-proposal={p.id}
      role="group"
      aria-label={`${who}'s suggestion for ${p.name}`}
      onKeyDown={(e) => {
        const what = KEYS[e.key.toLowerCase()];
        if (!what || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
        e.preventDefault();
        act(what);
      }}
      className={cn(DECISION_CARD, className)}>
      <NeedsYou name={who}>{p.origin === 'routine' && p.from ? `from the ${p.from} routine` : null}</NeedsYou>
      <div className="mt-1.5 text-[14px] text-fg">{head}</div>
      <div className="mt-1 flex min-w-0 items-baseline gap-2">
        <span className="shrink-0 font-mono text-fg-2 text-xs">/{p.name}</span>
        <span className="truncate text-[13px] text-fg-2" title={p.draft?.description}>{p.draft?.description}</span>
      </div>
      {p.why && <div className="mt-1 text-[12.5px] text-fg-3">“{p.why}”</div>}
      {moved && <div data-slot="skill-proposal-moved" className="mt-2 text-needs text-xs">Changed since {who} suggested this</div>}
      <div tabIndex={0} aria-label="Suggested steps" className="mt-2.5 max-h-72 overflow-y-auto rounded-[10px] border border-line">
        {change ? (
          <DiffView hunks={[
            ...(moved ? [{ before: p.baseText.body || '', after: p.current.body || '' }] : []),
            { before: `${p.current.description}\n\n${p.current.body}`, after: `${p.draft?.description || ''}\n\n${p.draft?.body || ''}` },
          ]} />
        ) : (
          <pre className="whitespace-pre-wrap px-3 py-2 font-mono text-[12px] text-fg-2 leading-relaxed">
            {(folded ? lines.slice(0, FOLD) : lines).join('\n')}
          </pre>
        )}
      </div>
      {!change && lines.length > FOLD && (
        <Button variant="link" size="xs" className="mt-1 h-auto px-0 text-fg-3" onClick={() => setAll((v) => !v)}>
          {all ? 'Show less' : `Show all ${lines.length} lines`}
        </Button>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button size="sm" className={cn(chipClass(true), 'focus:ring-2 focus:ring-ring/35')} disabled={busy} aria-keyshortcuts="y" data-skill-proposal-save={p.id} onClick={() => act('save')}>Save<KeyHint>y</KeyHint></Button>
        <Button size="sm" variant="outline" className={chipClass(false)} disabled={busy} aria-keyshortcuts="e" onClick={() => act('edit')}>Edit…<KeyHint>e</KeyHint></Button>
        <Button size="sm" variant="outline" className={chipClass(false)} disabled={busy} aria-keyshortcuts="n" onClick={() => act('discard')}>Discard<KeyHint>n</KeyHint></Button>
      </div>
    </div>
  );
}
