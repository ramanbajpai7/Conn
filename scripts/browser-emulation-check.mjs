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
const { configure, overrides, summary, DEVICES, NETWORKS } = require('../src/shared/browser-emulation.js');
const size = { width: 900, height: 760 };
let state = configure(null, input, size);
assert.equal(state.mobile, true);
assert.equal(state.deviceScaleFactor, 3);
assert.match(state.userAgent, /iPhone/);
assert.equal(state.width, 393);
assert.equal(state.height, 852);
assert.match(summary(state), /iphone-15.*dark.*slow-3g.*CPU 4/);
assert.equal(new Map(overrides(state)).get('Emulation.setCPUThrottlingRate').rate, 4);
state = configure(state, { width: 852, height: 393, network: 'none', reducedMotion: false }, size);
assert.equal(state.touch, true, 'resizing does not remove the device overrides');
assert.equal(state.colorScheme, 'dark', 'partial calls keep the previous media choice');
assert.equal(state.network, 'none');
for (const name of Object.keys(DEVICES)) assert.equal(configure(null, { device: name }, size).device, name);
for (const name of Object.keys(NETWORKS)) assert.equal(configure(null, { network: name }, size).network, name);
for (const invalid of [{ device: '__proto__' }, { network: 'wifi' }, { colorScheme: 'red' }, { width: 10 }, { width: NaN, height: 10 }, { cpu: 0 }, { reducedMotion: 'true' }]) {
  assert.throws(() => configure(state, invalid, size));
}
const reset = new Map(overrides(null));
assert.equal(reset.get('Emulation.setTouchEmulationEnabled').enabled, false);
assert.equal(reset.get('Network.setUserAgentOverride').userAgent, '');
assert.deepEqual(reset.get('Emulation.setEmulatedMedia').features, []);
assert.equal(reset.get('Network.emulateNetworkConditions').offline, false);
assert.equal(reset.get('Network.emulateNetworkConditions').downloadThroughput, -1);
assert.equal(reset.get('Emulation.setCPUThrottlingRate').rate, 1);
console.log('PASS presets, partial updates, validation and every reset command');
