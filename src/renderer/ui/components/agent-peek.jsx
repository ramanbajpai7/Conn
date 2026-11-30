// The chat, peeked at from the floating box over a full-width page. It holds
// the chat's own transcript, moved here while it is open, not a copy. Its top
// edge drags to set how tall it is, and that height is kept for next time.
import { useRef, useState } from 'react';
import { zoomLevel } from '../../app.js';

const KEY = 'conn.peek.height';
const MIN = 160;

export function AgentPeek({ children }) {
  const [height, setHeight] = useState(() => Number(localStorage.getItem(KEY)) || 320);
  const box = useRef(null);

  // Captured on the handle, so the drag stays with it wherever the pointer
  // goes. The view grows upward under the pointer, which shifts every client
  // coordinate, so the drag reads the screen's instead; those ignore the
  // shell's zoom, so it is divided back in. The panel is zoomed again with the
  // chat text, which is what `zoom` undoes before the height is stored.
  const drag = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const el = box.current;
    const root = el.parentElement;
    const zoom = parseFloat(el.ownerDocument.defaultView.getComputedStyle(el).zoom) || 1;
    const from = el.getBoundingClientRect().height;
    const most = parseFloat(root.style.maxHeight) - (root.offsetHeight - from);
    const y = e.screenY;
    let next = height;
    const move = (ev) => {
      next = Math.round(Math.max(MIN * zoom, Math.min(most, from + (y - ev.screenY) / zoomLevel())) / zoom);
      setHeight(next);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      localStorage.setItem(KEY, String(next));
    };
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  return (
    <div
      ref={box}
      data-slot="agent-peek"
      style={{ height }}
      className="conn-rise mb-2 flex min-h-[160px] shrink flex-col overflow-hidden rounded-xl border bg-card shadow-md">
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize"
        title="Drag to resize"
        onPointerDown={drag}
        className="group flex h-3 flex-none cursor-ns-resize touch-none items-center justify-center">
        <span className="h-1 w-8 rounded-full bg-border group-hover:bg-muted-foreground/40" />
      </div>
      {children}
    </div>
  );
}
