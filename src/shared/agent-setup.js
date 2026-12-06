'use strict';
/* What first-run setup says about each agent CLI Conn drives
   (specs/08-onboarding.md, step 2): its name, how it signs in, and where to
   get it. The sign-in words are each CLI's own login command, the same ones
   the providers' "missing" messages name; setup runs them, with the binary
   Conn found, in a terminal the person types into. Installs are pointed at the
   maker's page, with a command to copy only where Conn already gives one. */

const AGENT_SETUP = [
  { id: 'claude', name: 'Claude', login: ['auth', 'login'], page: 'https://claude.com/claude-code' },
  { id: 'codex', name: 'Codex', login: ['login'], page: 'https://github.com/openai/codex' },
  { id: 'cursor', name: 'Cursor', login: ['login'], page: 'https://cursor.com/cli' },
  { id: 'grok', name: 'Grok', login: ['login'], page: 'https://x.ai/cli' },
  { id: 'opencode', name: 'opencode', login: ['auth', 'login'], page: 'https://opencode.ai', install: 'curl -fsSL https://opencode.ai/install | bash' },
  { id: 'copilot', name: 'Copilot', login: ['login'], page: 'https://github.com/features/copilot/cli', install: 'npm install -g @github/copilot' },
];

const setupOf = (id) => AGENT_SETUP.find((a) => a.id === id) || null;

// A shell line that runs the binary at `bin` with its login words. A path
// with spaces or quotes in it is quoted for sh; a plain one is left bare, so
// the same line also reads in the Windows shells.
function loginLine(id, bin) {
  const a = setupOf(id);
  if (!a || !bin) return '';
  const q = (s) => (/^[\w@%+=:,./\\-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`);
  return [q(bin), ...a.login].join(' ');
}

module.exports = { AGENT_SETUP, setupOf, loginLine };
