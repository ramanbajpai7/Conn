/* Project work in a teammate's chat (teammates phase 6c, spec section 1.3):
   one centred line with the project's folder icon, "Rename the heading ·
   shop". The ring spins while the session's turn runs or waits in the queue,
   and is amber while it waits on the person; otherwise there is no ring and
   no state word. The whole line is a link to the project chat. A refused
   call is the same line in the failed tone. */
import { useState, useSyncExternalStore } from 'react';
import { FolderIcon, MoreHorizontalIcon } from 'lucide-react';

import { MetaLine } from '@/components/meta-line';
import { toolText } from '@/lib/tools';
import { cn } from '@/lib/utils';
import { getWorkVersion, subscribeWork, workEntry, stopWork } from '../shell/work-store.js';
import { openWork } from '../shell/team-jump.js';
import { toast } from '../shell/toast.jsx';
import { idOf, isRefusal, workTool, START } from '../../../shared/work-tool.js';

const ago = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

const brief = (why) => {
  const first = String(why || '').replace(/<\/?tool_use_error>/g, '').replace(/^Error:\s*/, '').split(/(?<=\.)\s/)[0].replace(/\.$/, '');
  return first.length > 70 ? `${first.slice(0, 67).trimEnd()}…` : first;
};

export function WorkLine({ item }) {
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
  const [menu, setMenu] = useState(false);
  const out = toolText(item.output);
  const which = workTool(item.name);
  const e = workEntry(idOf(out) || item.input?.work);
  const sending = item.state === 'input-streaming' || item.state === 'input-available';
  const refused = item.state === 'output-error' || isRefusal(out);
  const project = e?.project?.name || String(item.input?.project || '').trim() || 'a project';

  if (which !== START) {
    // stop_project_work: a quiet line, no link.
    return (
      <div id={`row-${item.id}`} data-work-stop={e?.id}>
        <MetaLine className={refused ? 'text-failed' : undefined} title={refused ? out : undefined}>
          {refused ? <>Could not stop work · {brief(out.replace(/^error:\s*/, '').replace(/^Not stopped:\s*/, ''))}</>
            : <>Stopped work{e ? <> in <span className="font-medium text-fg-2">{project}</span></> : ''}</>}
        </MetaLine>
      </div>
    );
  }

  if (refused) {
    const why = out.replace(/<\/?tool_use_error>/g, '').replace(/^error:\s*/i, '').replace(/^Not (started|sent):\s*/, '');
    return (
      <div id={`row-${item.id}`} data-work-line="" data-state="failed">
        <MetaLine className="text-failed" title={why}>
          <FolderIcon className="size-3.5 shrink-0" />
          <span className="truncate">Could not start work in <span className="font-medium">{project}</span>{why && <> · {brief(why)}</>}</span>
        </MetaLine>
      </div>
    );
  }

  const title = e?.title || String(item.input?.title || '').trim() || 'Project work';
  const live = sending || ['queued', 'starting', 'working'].includes(e?.state);
  const waiting = e?.state === 'waiting';
  const hint = [String(item.input?.task || '').slice(0, 120), e && `started ${ago(e.at)}`].filter(Boolean).join(' · ');
  return (
    <div id={`row-${item.id}`} data-work-line={e?.id || ''} data-state={waiting ? 'waiting' : live ? 'working' : 'idle'} className="group relative">
      <MetaLine>
        <button
          type="button"
          title={hint}
          disabled={!e}
          onClick={() => openWork(e)}
          onContextMenu={(ev) => { ev.preventDefault(); setMenu(true); }}
          className={cn('flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 transition-colors', e ? 'cursor-pointer hover:bg-hover hover:text-fg-2' : 'cursor-default')}>
          {(live || waiting) ? (
            <span
              aria-hidden="true"
              data-work-ring={waiting ? 'waiting' : 'working'}
              className={cn('size-3 shrink-0 rounded-full border-2', waiting ? 'border-needs' : 'animate-spin border-working border-t-transparent motion-reduce:animate-none')} />
          ) : <FolderIcon className="size-3.5 shrink-0" />}
          <span className="truncate">
            <span className="font-medium text-fg-2">{title}</span> · {project}
          </span>
          <span aria-hidden="true">›</span>
        </button>
        {e && (
          <button
            type="button"
            aria-label="Work options"
            onClick={() => setMenu((v) => !v)}
            className="grid size-5 shrink-0 cursor-pointer place-items-center rounded opacity-0 transition-opacity hover:bg-hover group-hover:opacity-100 focus:opacity-100">
            <MoreHorizontalIcon className="size-3.5" />
          </button>
        )}
      </MetaLine>
      {menu && e && (
        <div
          role="menu"
          onMouseLeave={() => setMenu(false)}
          className="absolute top-full left-1/2 z-10 flex -translate-x-1/2 flex-col rounded-lg border border-line bg-sheet p-1 text-[13px] shadow-md">
          <button type="button" role="menuitem" className="rounded px-3 py-1 text-left hover:bg-hover" onClick={() => { setMenu(false); openWork(e); }}>Open</button>
          {(live || waiting) && (
            <button
              type="button"
              role="menuitem"
              className="rounded px-3 py-1 text-left hover:bg-hover"
              onClick={async () => {
                setMenu(false);
                const res = await stopWork(e.id);
                if (res?.error) toast('Could not stop that work', res.error);
              }}>
              Stop
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="rounded px-3 py-1 text-left hover:bg-hover"
            onClick={() => { setMenu(false); navigator.clipboard?.writeText(String(item.input?.task || '')); }}>
            Copy task
          </button>
        </div>
      )}
    </div>
  );
}
