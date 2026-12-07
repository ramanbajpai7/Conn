/* Project work in a teammate's chat (teammates phase 6c): a card that
   follows the project session as it works (see WorkCard), so the person can
   watch it, answer it and see what changed without leaving the chat. A
   refused call is one line in the failed tone, and stopping one a quiet line. */
import { useState, useSyncExternalStore } from 'react';
import { CheckIcon, FolderIcon, GitCompareIcon, MoreHorizontalIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { clock, useTick } from '@/lib/clock';
import { workProgress } from '@/lib/work-progress';

import { MetaLine } from '@/components/meta-line';
import { toolText } from '@/lib/tools';
import { cn } from '@/lib/utils';
import { getWorkVersion, subscribeWork, workEntry, stopWork } from '../shell/work-store.js';
import { openWork, workTaskOf } from '../shell/team-jump.js';
import { openTab } from '../shell/tabs-store.js';
import { toast } from '../shell/toast.jsx';
import { idOf, isRefusal, workTool, START } from '../../../shared/work-tool.js';

const brief = (why) => {
  const first = String(why || '').replace(/<\/?tool_use_error>/g, '').replace(/^Error:\s*/, '').split(/(?<=\.)\s/)[0].replace(/\.$/, '');
  return first.length > 70 ? `${first.slice(0, 67).trimEnd()}…` : first;
};

export function WorkLine({ item, agent = null }) {
  useSyncExternalStore(subscribeWork, getWorkVersion, getWorkVersion);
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

  return <WorkCard item={item} entry={e} sending={sending} project={project} agent={agent} />;
}

const STATE_LINE = {
  queued: 'Waiting to start',
  starting: 'Starting…',
  waiting: 'Needs you',
  idle: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  removed: 'Chat deleted',
};

/* The work as a card in the teammate's chat: the step the session is on with
   its clock, the steps so far, the session's own questions to answer right
   here, and when it is done, what changed. Everything is read from the
   project chat in this window, so it moves as the session does; after a
   reload, with that chat not loaded, it is the ledger's state alone. */
function WorkCard({ item, entry: e, sending, project, agent }) {
  const [menu, setMenu] = useState(false);
  const [all, setAll] = useState(false);
  const chat = e?.chat ? (agent?.chats || []).find((c) => c.key === e.chat) || null : null;
  const progress = e ? workProgress(chat, e.id, workTaskOf) : null;
  const live = sending || ['queued', 'starting', 'working'].includes(e?.state);
  const waiting = e?.state === 'waiting' || (progress?.asks?.length > 0);
  const done = e && !live && !waiting;
  useTick(live && !!progress?.startedAt);
  const title = e?.title || String(item.input?.title || '').trim() || 'Project work';
  const steps = progress?.steps || [];
  const shown = all ? steps : steps.slice(-5);
  const files = [...new Set([...(e?.files || []).map((f) => String(f).split(/[\\/]/).pop()), ...(progress?.edited || [])])];
  const status = waiting ? 'Needs you · answer below'
    : live ? (progress?.now ? progress.now : STATE_LINE[e?.state] || 'Starting…')
      : STATE_LINE[e?.state] || '';
  const viewChanges = () => {
    if (!e) return;
    // The teammate's own folder shows its changes beside this chat; another
    // project's are in that project, so the session opens first.
    if (agent?.project !== e.project?.dir) openWork(e);
    openTab(e.project.dir, 'changes');
  };

  return (
    <div
      id={`row-${item.id}`}
      data-work-line={e?.id || ''}
      data-work-card=""
      data-state={waiting ? 'waiting' : live ? 'working' : e?.state === 'failed' ? 'failed' : 'idle'}
      className="group relative my-1 w-full max-w-[560px]">
      <div className={cn('flex flex-col gap-2 rounded-[14px] border bg-sheet px-3.5 py-3', waiting ? 'border-needs/50' : 'border-line')}>
        <div className="flex min-w-0 items-center gap-2">
          {(live || waiting) ? (
            <span
              aria-hidden="true"
              data-work-ring={waiting ? 'waiting' : 'working'}
              className={cn('size-3 shrink-0 rounded-full border-2', waiting ? 'border-needs' : 'animate-spin border-working border-t-transparent motion-reduce:animate-none')} />
          ) : e?.state === 'failed' ? <XIcon className="size-3.5 shrink-0 text-failed" />
            : <FolderIcon className="size-3.5 shrink-0 text-fg-3" />}
          <span className="min-w-0 flex-1 truncate text-[13px]">
            <span className="font-medium">{title}</span>
            <span className="text-fg-3"> · {project}</span>
          </span>
          {e && (
            <button
              type="button"
              aria-label="Work options"
              onClick={() => setMenu((v) => !v)}
              className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-fg-3 hover:bg-hover hover:text-fg">
              <MoreHorizontalIcon className="size-3.5" />
            </button>
          )}
        </div>

        {status && (
          <div data-work-status="" className={cn('flex items-center gap-2 text-[12.5px]', waiting ? 'text-needs' : live ? 'text-fg-2' : e?.state === 'failed' ? 'text-failed' : 'text-fg-2')}>
            <span className={cn(live && 'conn-typing-word')}>{status}</span>
            {live && progress?.startedAt > 0 && <span className="text-fg-3 tabular-nums">{clock(Date.now() - progress.startedAt)}</span>}
            {e?.state === 'failed' && e.reason && <span className="truncate text-fg-3" title={e.reason}>· {brief(e.reason)}</span>}
          </div>
        )}

        {steps.length > 0 && (
          <ol data-work-steps="" className="flex flex-col gap-0.5 border-line border-l pl-3 text-[12.5px] text-fg-2">
            {!all && steps.length > shown.length && (
              <li>
                <button type="button" className="cursor-pointer text-fg-3 hover:text-fg-2" onClick={() => setAll(true)}>
                  {steps.length - shown.length} earlier {steps.length - shown.length === 1 ? 'step' : 'steps'}
                </button>
              </li>
            )}
            {shown.map((st, i) => (
              <li key={`${i}-${st.text}`} data-work-step={st.verb} className="flex min-w-0 items-center gap-1.5">
                {st.running ? <span aria-hidden="true" className="size-2.5 shrink-0 animate-spin rounded-full border-[1.5px] border-working border-t-transparent motion-reduce:animate-none" />
                  : st.failed ? <XIcon className="size-3 shrink-0 text-failed" />
                    : <CheckIcon className="size-3 shrink-0 text-working" />}
                <span className="truncate">{st.text}</span>
              </li>
            ))}
          </ol>
        )}

        {done && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {files.length > 0 && (
              <span data-work-files="" className="mr-auto min-w-0 truncate text-[12px] text-fg-3" title={files.join(', ')}>
                {files.length === 1 ? `${files[0]} changed` : `${files.length} files changed`}
              </span>
            )}
            {files.length > 0 && e?.state !== 'removed' && (
              <Button size="xs" variant="outline" className="rounded-full px-3" data-work-view-changes="" onClick={viewChanges}>
                <GitCompareIcon data-icon="inline-start" />View changes
              </Button>
            )}
            <Button size="xs" variant="ghost" className="rounded-full px-3 text-fg-2" onClick={() => openWork(e)}>Open session</Button>
          </div>
        )}
      </div>

      {menu && e && (
        <div
          role="menu"
          onMouseLeave={() => setMenu(false)}
          className="absolute top-9 right-2 z-10 flex flex-col rounded-lg border border-line bg-sheet p-1 text-[13px] shadow-md">
          <button type="button" role="menuitem" className="rounded px-3 py-1 text-left hover:bg-hover" onClick={() => { setMenu(false); openWork(e); }}>Open session</button>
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
