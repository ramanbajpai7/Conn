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
