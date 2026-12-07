/* Issue #82: device/media/network options must reach the viewport route. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { z } = require('zod');
const { browserTools } = require('../src/shared/browser-tools.js');
const viewport = browserTools(z).find((t) => t.name === 'browser_viewport');
const input = { device: 'iphone-15', colorScheme: 'dark', reducedMotion: true, network: 'slow-3g', cpu: 4 };
assert.deepEqual(z.object(viewport.schema).strict().parse(input), input);
assert.equal(viewport.route(input), 'setViewport');
assert.equal(viewport.route({}), 'clearViewport');
console.log('PASS emulation arguments are accepted and only an empty call clears');
