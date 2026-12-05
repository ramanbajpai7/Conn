import { useState } from 'react';
import { BookmarkIcon, RepeatIcon } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/* A system event in the transcript, said quietly and centred: a date, a model
   switch, a chat handed back, a decision that was made. `rules` draws the
   hairlines either side, which a date separator wants and a sentence does not. */
export function MetaLine({ rules = false, className, children, ...props }) {
  return (
    <div
      className={cn('flex min-w-0 items-center justify-center gap-3 py-1 text-[12px] text-fg-3', className)}
      {...props}>
      {rules && <span aria-hidden="true" className="h-px flex-1 bg-line" />}
      <span className="flex min-w-0 items-center gap-1.5 truncate">{children}</span>
      {rules && <span aria-hidden="true" className="h-px flex-1 bg-line" />}
    </div>
  );
}

/* One teammate handing work to another, said as a line in both chats.
   `kind` is which side this chat is on: `sent` ("Messaged Dex"), `received`
   ("Message from Sana") or `reply` ("Reply from Dex"). `state` is the
   ledger's word for a sent message (queued, working, answered, removed);
   `failed` draws it in the failed tone as "Could not message Dex", with the
   reason short on the line and whole on hover. A click opens the other chat,
   when there is one to open. `avatar` is the other teammate's face. */
const LEAD = { sent: 'Messaged ', received: 'Message from ', reply: 'Reply from ' };

// The reason in a few words: its first sentence, cut short.
const brief = (why) => {
  const first = String(why || '').split(/(?<=\.)\s/)[0].replace(/\.$/, '');
  return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first;
};

export function MessagedLine({ name, avatar = null, quote = '', kind = 'sent', state = '', failed = false, reason = '', onOpen, className, ...props }) {
  const hint = failed ? reason : onOpen ? `Open the chat with ${name}` : undefined;
  return (
    <MetaLine data-messaged={name} data-messaged-kind={kind} data-state={failed ? 'failed' : state || undefined} className={className} {...props}>
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        title={hint}
        className={cn(
          'flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 transition-colors',
          onOpen ? 'cursor-pointer hover:bg-hover hover:text-fg-2' : 'cursor-default',
          failed && 'text-failed',
        )}>
        {avatar}
        <span className="truncate">
          {failed ? 'Could not message ' : LEAD[kind] || LEAD.sent}
          <span className={cn('font-medium', failed ? 'text-failed' : 'text-fg-2')}>{name}</span>
          {failed ? (reason && <> · {brief(reason)}</>) : quote && <> · “{quote}”</>}
        </span>
        {!failed && state && (
          <span data-slot="messaged-state" className="shrink-0 rounded-full border border-line px-1.5 text-[11px] leading-[16px] text-fg-3">
            {state}
          </span>
        )}
      </button>
    </MetaLine>
  );
}

/* A routine run's message, said as a line rather than a bubble: the person
   did not type it. "Routine · Morning report · Mon 9:00", with the prompt
   folded under it; a click reads it all. */
export function RoutineLine({ name, when = '', prompt = '', className, ...props }) {
  const [open, setOpen] = useState(false);
  const flat = String(prompt || '').replace(/\s+/g, ' ').trim();
  return (
    <div className={cn('flex min-w-0 flex-col items-center gap-1', className)} {...props}>
      <MetaLine data-routine-line={name}>
        <RepeatIcon className="size-3.5 shrink-0" />
        <span className="truncate">
          Routine · <span className="font-medium text-fg-2">{name}</span>
          {when && <> · {when}</>}
        </span>
      </MetaLine>
      {flat && (
        <button
          type="button"
          aria-expanded={open}
          title={open ? 'Fold the prompt' : 'Read the whole prompt'}
          onClick={() => setOpen((v) => !v)}
          className="max-w-[80%] cursor-pointer rounded-[10px] px-3 py-1 text-center text-[12.5px] text-fg-3 leading-[1.5] transition-colors hover:bg-hover hover:text-fg-2">
          <span className={cn('block whitespace-pre-wrap', !open && 'line-clamp-1')}>{open ? prompt : flat}</span>
        </button>
      )}
    </div>
  );
}

/* What a turn, or a review after it, did to the teammate's memory, said as
   one line: "Memory: 2 saved", "Memory: 1 saved, 1 updated", "Memory: 1
   saved · review". A click opens the notes with an Undo each and Undo all;
   once every one is undone the line reads "Memory: undone". A refused
   remember draws it in the failed tone, the reason whole on hover.

   `rows` are { id, action: added | updated | forgotten, text, state: done |
   undone | changed }; `changed` is a note the person has edited since, which
   has no Undo. */
const ACTION_WORD = { added: 'saved', updated: 'updated', forgotten: 'forgotten' };

function countWords(rows) {
  const live = rows.filter((r) => r.state !== 'undone');
  const n = (a) => live.filter((r) => r.action === a).length;
  return ['added', 'updated', 'forgotten'].filter((a) => n(a)).map((a) => `${n(a)} ${ACTION_WORD[a]}`).join(', ');
}

export function MemoryLine({ kind = 'turn', rows = [], failed = '', onUndo, className, ...props }) {
  const [open, setOpen] = useState(false);
  const ids = rows.map((r) => r.id).join(' ');
  if (failed && !rows.length) {
    const brief = String(failed).replace(/\.$/, '');
    const short = /looks like a secret/.test(brief) ? 'looks like a secret'
      : /already have that note/.test(brief) ? 'already saved'
        : /under 300 characters/.test(brief) ? 'too long'
          : /most you can keep/.test(brief) ? 'memory is full'
            : /memory is off/.test(brief) ? 'memory is off'
              : brief.split(/[.(]/)[0].slice(0, 40);
    return (
      <MetaLine data-memory-line="" data-kind={kind} data-state="failed" className={cn('text-failed', className)} title={failed} {...props}>
        <BookmarkIcon className="size-3.5 shrink-0" />
        <span className="truncate">Memory: not saved · {short}</span>
      </MetaLine>
    );
  }
  if (!rows.length) return null;
  const words = countWords(rows);
  const undone = !words;
  const undoable = rows.filter((r) => r.state === 'done');
  return (
    <MetaLine data-memory-line="" data-kind={kind} data-state={undone ? 'undone' : 'saved'} data-memory-ids={ids} className={className} {...props}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title={undone ? 'Every note this saved was undone' : 'See what was saved'}
            className={cn('flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 transition-colors hover:bg-hover hover:text-fg-2', undone && 'text-fg-3/80')}>
            <BookmarkIcon className="size-3.5 shrink-0" />
            <span className="truncate">
              Memory: {undone ? 'undone' : words}{kind === 'review' && ' · review'}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent data-slot="memory-popover" align="center" className="w-[340px] border-line bg-sheet p-0 text-[13px]">
          <ul className="max-h-[260px] overflow-y-auto">
            {rows.map((r) => (
              <li key={`${r.id}:${r.action}`} data-memory-row={r.id} data-state={r.state} className="flex items-start gap-2 px-3 py-2 [&+&]:border-line [&+&]:border-t">
                <span className={cn('min-w-0 flex-1 leading-[1.45]', r.state === 'undone' && 'text-fg-3 line-through')}>
                  {r.text || <span className="text-fg-3">A note</span>}
                  <span className="mt-0.5 block text-[11.5px] text-fg-3">{ACTION_WORD[r.action]}{r.state === 'undone' && ' · undone'}</span>
                </span>
                {r.state === 'done' && (
                  <button type="button" className="shrink-0 cursor-pointer text-[12px] text-fg-2 underline-offset-2 hover:underline" onClick={() => onUndo?.([r])}>Undo</button>
                )}
                {r.state === 'changed' && <span className="shrink-0 text-[11.5px] text-fg-3">Changed since</span>}
              </li>
            ))}
          </ul>
          {undoable.length > 0 && (
            <div className="flex justify-end border-line border-t px-3 py-1.5">
              <button type="button" className="cursor-pointer text-[12px] font-medium text-fg-2 underline-offset-2 hover:underline" onClick={() => onUndo?.(undoable)}>Undo all</button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </MetaLine>
  );
}
