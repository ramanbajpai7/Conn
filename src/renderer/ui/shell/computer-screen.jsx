/* What the docked Screen tab, the teammate panel and the large viewer share:
   the live desktop over noVNC, and the words for a computer's state.

   Kept apart from any one view so the panel's viewer and the Screen tab are
   the same picture, connected the same way, and Hand back reaches both. */
import { useEffect, useRef, useState } from 'react';
import { ExternalLinkIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { registerClient } from './computers-store.js';

export const STATUS = {
  starting: 'Starting…',
  running: 'Running',
  sleeping: 'Sleeping',
  absent: 'Not started',
  building: 'Setting up…',
  unavailable: 'Unavailable',
  error: 'Stopped',
};

// What main sets the desktop to (computers.js SCREEN).
export const SCREEN_SIZE = '1280×800';

export const DOT = {
  running: 'bg-working',
  starting: 'bg-working animate-pulse motion-reduce:animate-none',
  building: 'bg-working animate-pulse motion-reduce:animate-none',
  error: 'bg-destructive',
};

/* Main's fixes name a command now and then ("Run docker version in a
   terminal…"). Said in a sentence it reads as two stray words, so the command
   is set as code, without the backticks a plain string would need. */
const COMMANDS = /(docker version|(?:sudo )?systemctl start docker)/g;
export function FixText({ children }) {
  const text = typeof children === 'string' ? children.replace(/`/g, '') : children;
  if (typeof text !== 'string') return text ?? null;
  return text.split(COMMANDS).map((part, i) => (i % 2
    ? <code key={i} className="rounded bg-muted px-1 py-px font-mono text-[0.92em] text-foreground">{part}</code>
    : part));
}

/* Docker out of reach, said the same calm way wherever the person asked for
   a computer (the Computer tab, the viewer, the Profile card, Settings): what
   a computer is, that it needs Docker, main's reason and fix, and a way to
   get Docker when main says where. Docker's own line, when main kept one, is
   only a tooltip: it names sockets and API versions. */
export const COMPUTER_NEEDS_DOCKER = 'A computer is a desktop of its own, where a teammate can open websites and work while you watch. It runs in Docker, a free app you install once.';

export function getDocker(url) {
  if (url) window.conn.links.openExternal(url).catch(() => {});
}

export function DockerHelp({ st, onCheck, align = 'center', className }) {
  const center = align === 'center';
  return (
    <div data-slot="docker-help" className={cn('flex max-w-sm flex-col gap-2 text-[13px]', center ? 'items-center text-center' : 'items-start', className)}>
      <p data-slot="docker-help-reason" className="font-medium text-foreground" title={st?.detail || undefined}>{st?.reason || 'Docker is not available.'}</p>
      <p className="text-muted-foreground">{COMPUTER_NEEDS_DOCKER}</p>
      {st?.fix && <p className="text-muted-foreground"><FixText>{st.fix}</FixText></p>}
      <div className="mt-1 flex flex-wrap gap-2">
        {st?.url && (
          <Button size="sm" data-slot="get-docker" onClick={() => getDocker(st.url)}>
            <ExternalLinkIcon />
            Get Docker
          </Button>
        )}
        {onCheck && <Button size="sm" variant="outline" onClick={onCheck}>Check again</Button>}
      </div>
    </div>
  );
}

/* The build's latest line, without the step count the builder puts on the
   front of it: the count is said once, ahead of the line. */
export function buildLine(progress) {
  const { line: raw = '', step = 0, total = 0 } = progress || {};
  const line = raw.replace(/^(Step \d+\/\d+ :|#\d+ \[[^\]]*\])\s*/, '');
  return { line, step, total, pct: total ? Math.round((step / total) * 100) : 0 };
}

/* The desktop itself. Connects with what main hands over for this one start
   (a localhost address and a password that dies with the container), scales
   the 1280x800 screen to the box, and reconnects if the link drops while the
   computer is still up. `slot` names it for the repros: the docked tab is
   computer-screen, the viewer computer-viewer-screen. */
export function Screen({ id, port, control, slot = 'computer-screen', className }) {
  const host = useRef(null);
  const rfb = useRef(null);
  const controlRef = useRef(control);
  controlRef.current = control;
  const [link, setLink] = useState('connecting');

  useEffect(() => {
    let dead = false;
    let retry = 0;
    let client = null;
    let unregister = () => {};
    const connect = async () => {
      const info = await window.conn.computers.connectInfo(id).catch(() => null);
      if (dead || !info || !host.current) return;
      const { default: RFB } = await import('@novnc/novnc');
      if (dead || !host.current) return;
      setLink('connecting');
      client = new RFB(host.current, info.url, { credentials: { password: info.password }, wsProtocols: ['binary'] });
      client.scaleViewport = true;
      client.resizeSession = false;
      client.viewOnly = !controlRef.current;
      client.focusOnClick = true;
      client.background = 'transparent';
      client.addEventListener('connect', () => { if (!dead) setLink('live'); });
      client.addEventListener('disconnect', () => {
        unregister();
        rfb.current = null;
        if (dead) return;
        setLink('lost');
        retry = setTimeout(connect, 1500);
      });
      rfb.current = client;
      unregister = registerClient(id, client);
    };
    connect();
    return () => {
      dead = true;
      clearTimeout(retry);
      unregister();
      try { client?.disconnect(); } catch {}
      rfb.current = null;
    };
  }, [id, port]);

  useEffect(() => {
    const r = rfb.current;
    if (!r) return;
    r.viewOnly = !control;
    if (control) r.focus();
  }, [control, link]);

  return (
    <div className={cn('relative min-h-0 flex-1 bg-muted/40', className)}>
      <div
        ref={host}
        data-slot={slot}
        data-link={link}
        data-control={control || undefined}
        className={cn('absolute inset-0 overflow-hidden', control && 'ring-2 ring-primary ring-inset')} />
      {link !== 'live' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-muted-foreground text-xs">
          <Spinner className="size-3.5" />
          {link === 'lost' ? 'Reconnecting…' : 'Connecting…'}
        </div>
      )}
    </div>
  );
}
