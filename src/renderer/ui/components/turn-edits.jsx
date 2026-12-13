import { useState } from 'react';

import { DiffView } from '@/components/diff-view';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { tail } from '@/lib/tools';
import { hunksOf } from '@/lib/turns';
import { runCommand } from '../../app.js';

const nameOf = (p) => p.split('/').pop();
const folderOf = (p) => p.slice(0, p.length - nameOf(p).length);

const Counts = ({ added, removed }) => (
  <span className="flex shrink-0 items-center gap-1.5">
    {added > 0 && <span className="text-working">+{added}</span>}
    {removed > 0 && <span className="text-failed">-{removed}</span>}
  </span>
);

// Past this many the rest wait behind "Show N more", so a turn that touched
// forty files does not push the reply off screen.
const FIRST = 3;

export function TurnEdits({ turn, transcript }) {
  const [shown, setShown] = useState(null);
  const [all, setAll] = useState(false);
  const files = turn.files;
  const listed = all ? files : files.slice(0, FIRST);
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  return (
    <>
      <div data-turn-edits={turn.userId} className="conn-in mt-1 flex max-w-md flex-col rounded-[10px] border border-line text-xs">
        <div className="px-3 pt-2 pb-1 text-fg-2 text-[13px]">
          Changed {files.length} {files.length === 1 ? 'file' : 'files'}
        </div>
        <div className="flex flex-col gap-0.5 px-3 pb-2 font-mono">
          {listed.map((f) => (
            <button
              key={f.path}
              type="button"
              data-turn-file={f.path}
              title={f.path}
              onClick={() => setShown(f)}
              className="flex max-w-full items-center justify-between gap-2 rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
              {/* The folder gives way first, so a long name keeps the name. */}
              <span className="flex min-w-0">
                <span className="truncate">{folderOf(tail(f.path))}</span>
                <span className="shrink-0">{nameOf(f.path)}</span>
              </span>
              <Counts added={f.added} removed={f.removed} />
            </button>
          ))}
          {files.length > FIRST && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              className="self-start rounded font-sans text-fg-3 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
              {all ? 'Show less' : `Show ${files.length - FIRST} more`}
            </button>
          )}
        </div>
        {/* The whole tree's diff, not this turn's alone: Changes has no view
            scoped to a turn. A file above opens this turn's own hunks. */}
        <button
          type="button"
          title="Open the Changes tab"
          onClick={() => runCommand('changes', true)}
          className="flex items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-left text-fg-2 outline-none hover:bg-hover hover:text-fg focus-visible:ring-[3px] focus-visible:ring-ring/50">
          View changes
          <span className="font-mono"><Counts added={added} removed={removed} /></span>
        </button>
      </div>
      {shown && <FileDialog file={shown} transcript={transcript} onClose={() => setShown(null)} />}
    </>
  );
}

function FileDialog({ file, transcript, onClose }) {
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="flex max-h-[80vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-all font-mono text-sm">{file.path}</DialogTitle>
          <DialogDescription className="flex items-center gap-1.5 font-mono text-xs">
            This turn <Counts added={file.added} removed={file.removed} />
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto">
          <DiffView hunks={hunksOf(transcript, file.calls, file.path)} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
