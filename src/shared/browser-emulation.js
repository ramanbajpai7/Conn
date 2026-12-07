'use strict';

// CSS viewport sizes, DPR, touch and UA travel together. These presets emulate
// a device in Chromium; they do not change its rendering engine to Safari.
const IOS = 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const DEVICES = {
  'iphone-15': { width: 393, height: 852, deviceScaleFactor: 3, mobile: true, touch: true,
    userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) ${IOS}`, platform: 'iPhone' },
  'pixel-8': { width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true, touch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36', platform: 'Linux armv8l' },
  ipad: { width: 810, height: 1080, deviceScaleFactor: 2, mobile: true, touch: true,
    userAgent: `Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) ${IOS}`, platform: 'iPad' },
  desktop: { width: 1280, height: 800, deviceScaleFactor: 0, mobile: false, touch: false, userAgent: '', platform: '' },
};
const NETWORKS = {
  none: { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  offline: { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  'slow-3g': { offline: false, latency: 400, downloadThroughput: 500 * 1024 / 8, uploadThroughput: 500 * 1024 / 8 },
  'fast-3g': { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 },
};

function configure(previous, options, size) {
  const state = { ...DEVICES.desktop, width: Math.max(1, Math.round(size.width || 1280)), height: Math.max(1, Math.round(size.height || 800)), network: 'none', cpu: 1, ...previous };
  if (options.device !== undefined) {
    if (!Object.hasOwn(DEVICES, options.device)) throw new Error(`device must be ${Object.keys(DEVICES).join(', ')}`);
    Object.assign(state, DEVICES[options.device], { device: options.device });
  }
  if ((options.width === undefined) !== (options.height === undefined)) throw new Error('width and height must be supplied together');
  for (const key of ['width', 'height']) {
    if (options[key] !== undefined) {
      if (!Number.isFinite(options[key]) || options[key] < 1 || options[key] > 10000) throw new Error(`${key} must be between 1 and 10000`);
      state[key] = Math.round(options[key]);
    }
  }
  if (options.colorScheme !== undefined) {
    if (!['light', 'dark'].includes(options.colorScheme)) throw new Error('colorScheme must be light or dark');
    state.colorScheme = options.colorScheme;
  }
  if (options.reducedMotion !== undefined) {
    if (typeof options.reducedMotion !== 'boolean') throw new Error('reducedMotion must be a boolean');
    state.reducedMotion = options.reducedMotion;
  }
  if (options.network !== undefined) {
    if (!Object.hasOwn(NETWORKS, options.network)) throw new Error(`network must be ${Object.keys(NETWORKS).join(', ')}`);
    state.network = options.network;
  }
  if (options.cpu !== undefined) {
    if (!Number.isFinite(options.cpu) || options.cpu < 1 || options.cpu > 100) throw new Error('cpu must be between 1 and 100');
    state.cpu = options.cpu;
  }
  return state;
}

function summary(state) {
  if (!state) return '';
  return [state.device, state.colorScheme, state.reducedMotion ? 'reduced motion' : '',
    state.network !== 'none' ? state.network : '', state.cpu > 1 ? `CPU ${state.cpu}×` : ''].filter(Boolean).join(' · ');
}

// The same reset commands run when clearing while detached and reattaching.
function overrides(state) {
  const features = [];
  if (state?.colorScheme) features.push({ name: 'prefers-color-scheme', value: state.colorScheme });
  if (state?.reducedMotion !== undefined) features.push({ name: 'prefers-reduced-motion', value: state.reducedMotion ? 'reduce' : 'no-preference' });
  return [
    ['Emulation.setTouchEmulationEnabled', { enabled: !!state?.touch, maxTouchPoints: state?.touch ? 5 : 1 }],
    ['Network.setUserAgentOverride', { userAgent: state?.userAgent || '', ...(state?.platform ? { platform: state.platform } : {}) }],
    ['Emulation.setEmulatedMedia', { features }],
    ['Network.emulateNetworkConditions', { ...NETWORKS[state?.network || 'none'] }],
    ['Emulation.setCPUThrottlingRate', { rate: state?.cpu || 1 }],
  ];
}

module.exports = { DEVICES, NETWORKS, configure, summary, overrides };
