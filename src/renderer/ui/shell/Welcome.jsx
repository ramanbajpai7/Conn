/* Shown over the chat pane until a folder has been chosen. The shells, the
   files and the changes are all scoped to one folder, so there is little to
   draw before that choice is made. A chat does not need one, so this stands
   aside for a chat with no folder, and for Home, which is about the team
   rather than any one folder. */
import { useEffect, useState } from 'react';
import { FolderIcon, FolderOpenIcon, MessageSquareIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { needsFolder, onProject, openFolder, openRecent, project, shortPath } from '../../project.js';
import { subscribeRail } from './rail-store';
import { boardState, subscribeBoard } from './board-store';

export default function Welcome() {
  const [, bump] = useState(0);
  useEffect(() => onProject(() => bump((n) => n + 1)), []);
  useEffect(() => subscribeRail(() => bump((n) => n + 1)), []);
  useEffect(() => subscribeBoard(() => bump((n) => n + 1)), []);

  if (!needsFolder() || boardState().page === 'home') return null;

  const recents = project.recents.slice(0, 6);

  return (
    <Empty className="absolute inset-0 overflow-y-auto bg-sheet pb-24">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderOpenIcon />
        </EmptyMedia>
        <EmptyTitle>Open a folder to start</EmptyTitle>
        <EmptyDescription>
          The agent, the shells and the chat history are all scoped to one project folder.
          Pick the one you want to work in.
        </EmptyDescription>
      </EmptyHeader>

      <EmptyContent className="max-w-md">
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" className="rounded-full" onClick={() => openFolder()}>
            <FolderOpenIcon />
            Open folder…
          </Button>
          <Button size="sm" variant="outline" className="rounded-full" onClick={() => openFolder({ newWindow: true })}>New window…</Button>
          <Button size="sm" variant="outline" className="rounded-full" onClick={() => window.connChat?.newChat(project.chats)}>
            <MessageSquareIcon />
            Just chat
          </Button>
        </div>

        {recents.length > 0 && (
          <div className="mt-3 w-full text-left">
            <div className="mb-2 px-0.5 font-medium text-[12px] text-fg-3">Recent</div>
            <div className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-sheet">
              {recents.map((r) => (
                <button
                  key={r.path}
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] transition-colors hover:bg-hover"
                  onClick={() => openRecent(r.path)}>
                  <FolderIcon className="size-4 shrink-0 text-fg-3" />
                  <span className="truncate font-medium">{r.name}</span>
                  {/* A path is clipped from the left, which is the end you can
                      throw away. */}
                  <span
                    dir="rtl"
                    className="ml-auto min-w-0 truncate font-mono text-[11px] text-fg-3 [unicode-bidi:plaintext]">
                    {shortPath(r.path)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <Button variant="link" size="sm" className="text-fg-3" onClick={() => openFolder({ dir: project.home })}>
          {`Work in ${shortPath(project.home)} instead`}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
