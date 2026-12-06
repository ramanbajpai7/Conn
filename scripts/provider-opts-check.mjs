// Every option the in-process Claude session takes must be passed on by the
// Claude provider. Twice a new one (recall, then skills) was added to
// AgentSession and to index.js but not to the provider in between, so Claude
// teammates silently never got the new tools.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const agent = fs.readFileSync(path.join(root, 'src/main/agent.js'), 'utf8');
const provider = fs.readFileSync(path.join(root, 'src/main/providers/claude.js'), 'utf8');

const ctor = /constructor\(\{([^}]*)\}\)/.exec(agent);
if (!ctor) { console.error('FAIL could not find AgentSession constructor options'); process.exit(1); }
const taken = ctor[1].split(',').map((s) => s.trim()).filter(Boolean);
// Options the provider sets itself rather than copying from opts.
const own = new Set(['cliVersion']);
const missing = taken.filter((k) => !own.has(k) && !new RegExp(`\\b${k}:\\s*opts\\.${k}\\b`).test(provider));
if (missing.length) {
  console.error(`FAIL the Claude provider does not pass on: ${missing.join(', ')}`);
  process.exit(1);
}
console.log(`provider-opts-check: all ${taken.length - own.size} options passed on`);
