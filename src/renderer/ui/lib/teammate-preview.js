/* A transcript's mtime includes memory reviews and other bookkeeping. A
   teammate preview follows when it spoke, across open and closed folders. */
export const previewAt = (chat) => chat?.replyAt || chat?.at || 0;

export function latestPreview(chats, stored) {
  let latest = null;
  for (const chat of chats) {
    if (!latest || previewAt(chat) > previewAt(latest)) latest = chat;
  }
  if (stored && (!latest || previewAt(stored) > previewAt(latest))) {
    const local = chats.find((chat) => chat.id === stored.id);
    latest = { ...local, ...stored, project: stored.dir || local?.project, replyAt: stored.at };
  }
  return latest;
}
