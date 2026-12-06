/* Signing an agent CLI in, inside first-run setup (specs/08-onboarding.md,
   step 2). A small terminal on the person's own shell with the CLI's login
   command typed in and run, so its browser link, its code prompt or its menu
   work the way they do in any terminal. Conn never sees the account: it only
   looks again, when the sheet closes, at whether the CLI now has one. */
import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { termTheme } from '../../../app.js';

export function LoginTerminal({ name, line, open, onClose }) {
  const host = useRef(null);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    if (!open || !line) return undefined;
    setEnded(false);
    let id = null;
    let gone = false;
    const term = new Terminal({
      fontFamily: '"JetBrainsMono Nerd Font Mono", ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 1,
      cursorBlink: true,
      scrollback: 1000,
      theme: termTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((_e, uri) => window.conn.links.openExternal(uri)));
    /* The command goes in once the shell has drawn its prompt, so it shows
       once, after the prompt, rather than as typed-ahead echoed twice. A
       shell that says nothing still gets it after a moment. */
    let typed = false;
    let wait = 0;
    const type = () => {
      if (typed || !id) return;
      typed = true;
      clearTimeout(wait);
      window.conn.term.input(id, `${line}\r`);
    };
    const offData = window.conn.term.onData(({ id: t, data }) => {
      if (t !== id) return;
      term.write(data);
      if (!typed) { clearTimeout(wait); wait = setTimeout(type, 120); }
    });
    const offExit = window.conn.term.onExit(({ id: t }) => { if (t === id) setEnded(true); });
    // The dialog is on screen by the next frame, so the grid can be measured
    // and the shell started at the size it is drawn.
    const frame = requestAnimationFrame(async () => {
      if (gone || !host.current) return;
      term.open(host.current);
      try { fit.fit(); } catch {}
      const res = await window.conn.term.create({ cols: term.cols, rows: term.rows }).catch((e) => ({ error: String(e?.message || e) }));
      if (gone) { if (res?.id) window.conn.term.kill(res.id); return; }
      if (res?.error) { term.write(`\x1b[90m${res.error}\x1b[0m\r\n`); return; }
      id = res.id;
      term.onData((d) => window.conn.term.input(id, d));
      wait = setTimeout(type, 1500);
      term.focus();
    });
    return () => {
      gone = true;
      clearTimeout(wait);
      cancelAnimationFrame(frame);
      offData?.();
      offExit?.();
      if (id) window.conn.term.kill(id);
      term.dispose();
    };
  }, [open, line]);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent data-slot="login-terminal" className="max-w-[720px] sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>Sign in to {name}</DialogTitle>
          <DialogDescription>
            {name}'s own sign-in runs below. Follow what it asks, then press Done. Your account stays with {name}.
          </DialogDescription>
        </DialogHeader>
        <div ref={host} className="h-[300px] overflow-hidden rounded-md border border-line bg-[var(--term-bg)] p-2" />
        <DialogFooter>
          {ended && <span className="mr-auto self-center text-[13px] text-fg-3">The sign-in finished.</span>}
          <Button data-slot="login-done" onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
