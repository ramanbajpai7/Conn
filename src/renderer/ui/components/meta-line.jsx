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

/* "Messaged Dex": one teammate handing work to another. A click opens that
   chat. `avatar` is the other teammate's face, `quote` what was sent, if short. */
export function MessagedLine({ name, avatar = null, quote = '', incoming = false, onOpen, ...props }) {
  return (
    <MetaLine data-messaged={name} {...props}>
      <button
        type="button"
        onClick={onOpen}
        title={`Open the chat with ${name}`}
        className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 transition-colors hover:bg-hover hover:text-fg-2">
        {avatar}
        <span className="truncate">
          {incoming ? 'Message from ' : 'Messaged '}
          <span className="font-medium text-fg-2">{name}</span>
          {quote && <> · “{quote}”</>}
        </span>
      </button>
    </MetaLine>
  );
}
