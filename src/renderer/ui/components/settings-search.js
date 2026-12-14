/* What Settings' search looks through: each section's rows, by the words on
   them. A row added to a section is added here, or search cannot find it. */
export const SETTINGS_ROWS = {
  appearance: ['Theme', 'Light or dark', 'Accent', 'Interface size', 'Zoom', 'Fit to window'],
  chat: ['Text size', 'Font family', 'Dictation', 'Speech model', 'Microphone', 'Fix project words', 'Custom command', 'Hidden chats', 'Guided tours', 'Show all tours again'],
  keyboard: ['Shortcuts', 'Command palette', 'Send the message', 'New line', 'Stop the turn'],
  notifications: ['Notify when a chat finishes or needs you', 'Sound', 'Tell me when a routine finishes'],
  terminal: ['Font size', 'Font family'],
  computer: ['Docker', 'One computer for all teammates', 'A computer for each teammate', 'Sleep after', 'Update computer', 'Disk used'],
  vault: ['Credentials', 'Secrets', 'API keys'],
  startup: ['Reopen the last folder', 'First-run setup', 'Run setup again', 'Keep running in the background', 'Start with your computer', 'Tray'],
  updates: ['Check automatically', 'Release notes', 'Version', 'Agent CLIs'],
  phone: ['Pair a phone', 'QR code', 'Unpair'],
  agent: ['Agent', 'Model', 'Another model name', 'Permission mode'],
  permissions: ['Approval rules', 'Always allow'],
  team: ['Teammates can message each other', 'Messages per hour', 'Messenger view', 'Teammates can start project work', 'Memory', 'Review chats every', 'Skills', 'Recall', 'Keep teammates\' chat history', 'Search by meaning', 'Shrink long chats at', 'Start fresh after an idle break', 'Pause reviews when a plan is more than'],
  about: ['Version', 'Settings file', 'Reset settings'],
};

// The same rows on every CLI's page.
export const CLI_ROWS = ['Models', 'Account', 'Sign in', 'Installation'];

/* Sections and rows matching the words typed, sections first. Every word
   has to be somewhere in "section row". */
export function searchSettings(query, sections) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  const has = (text) => words.every((w) => text.toLowerCase().includes(w));
  for (const [id, label] of sections) {
    if (has(label)) hits.push({ id, label, row: null });
    const rows = id.startsWith('agent-') ? CLI_ROWS : SETTINGS_ROWS[id] || [];
    for (const row of rows) {
      if (has(`${label} ${row}`) && !has(label)) hits.push({ id, label, row });
    }
  }
  return hits.slice(0, 40);
}
