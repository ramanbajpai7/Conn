'use strict';
/* The parent side of recall's worker (phase 5b, section 3.7), modelled on
   builtin-speech.js: the models table, the cache directory (userData/
   embeddings, beside userData/speech), warm, status, watch for download
   progress, and a crash that fails only what was pending, with the next
   request starting a fresh worker.

   The worker runs at low priority (19, below normal on Windows), one thread,
   and leaves after five idle minutes. CONN_RECALL_EMBED=fake (unpackaged
   builds only) swaps in a deterministic hashing embedder with no download,
   so tests drive the whole pipeline offline. */
const os = require('os');
const path = require('path');
const { fork } = require('child_process');

const { MODELS } = require('./models');

function createEmbedder({ cacheDir, fake = false, log = () => {}, workerPath = path.join(__dirname, 'worker.js') } = {}) {
  let worker = null;
  let nextId = 0;
  const waiting = new Map();
  const files = new Map(); // repo -> Map(file -> { loaded, total })
  const warmed = new Map();
  let progress = { model: null, received: 0, total: 0, done: true, error: null };
  let onProgress = () => {};
  let onIndexing = () => {};

  const modelId = (setting) => (fake ? 'fake' : MODELS[setting] && setting !== 'fake' ? setting : null);

  function report(model, done, error = null) {
    let received = 0;
    let total = 0;
    for (const f of (files.get(MODELS[model]?.repo) || new Map()).values()) { received += f.loaded; total += f.total; }
    progress = { model, received, total, done, error };
    onProgress(progress);
  }

  function spawnWorker() {
    const child = fork(workerPath, [], { serialization: 'advanced', stdio: 'ignore' });
    // Below normal, so typing and streaming never compete with it.
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW ?? 19); } catch {}
    child.on('message', (msg) => {
      if (msg?.type === 'progress') {
        const model = Object.keys(MODELS).find((k) => MODELS[k].repo === msg.repo);
        if (!files.has(msg.repo)) files.set(msg.repo, new Map());
        files.get(msg.repo).set(msg.file, { loaded: msg.loaded, total: msg.total });
        if (model) report(model, false);
        return;
      }
      if (msg?.type === 'indexing') { onIndexing(msg); return; }
      const pending = waiting.get(msg?.id);
      if (!pending) return;
      waiting.delete(msg.id);
      if (msg.ok) pending.resolve(msg);
      else pending.reject(new Error(msg.reason || 'the search worker failed'));
    });
    child.on('exit', (code, signal) => {
      if (worker === child) worker = null;
      warmed.clear();
      for (const [id, pending] of waiting) {
        waiting.delete(id);
        pending.reject(new Error(`the search worker stopped (${signal || `code ${code}`})`));
      }
    });
    return child;
  }

  function ask(message) {
    worker ||= spawnWorker();
    const id = (nextId += 1);
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      try { worker.send({ id, cacheDir: typeof cacheDir === 'function' ? cacheDir() : cacheDir, ...message }); } catch (e) { waiting.delete(id); reject(e); }
    });
  }

  /* The model loaded (downloaded the first time). A failed download is not
     remembered, so the next batch tries again. */
  function warm(setting) {
    const model = modelId(setting);
    if (!model || model === 'fake') return Promise.resolve(model);
    if (!warmed.has(model)) {
      report(model, false);
      const pending = ask({ type: 'warm', model }).then(() => { report(model, true); return model; });
      warmed.set(model, pending);
      pending.catch((e) => { warmed.delete(model); report(model, true, e.message); });
    }
    return warmed.get(model);
  }

  const stop = () => { worker?.kill(); worker = null; };

  return {
    ask, warm, stop, modelId,
    status: () => progress,
    watch: (fn) => { onProgress = fn || (() => {}); },
    watchIndexing: (fn) => { onIndexing = fn || (() => {}); },
    // Whether the model's weights are on disk already (another process
    // downloaded them), so loading it costs a second or two and no network.
    downloaded: (setting) => {
      const model = modelId(setting);
      if (model === 'fake') return true;
      if (!model) return false;
      const dir = typeof cacheDir === 'function' ? cacheDir() : cacheDir;
      try { return require('fs').existsSync(path.join(dir, MODELS[model].repo, 'onnx', 'model_quantized.onnx')); } catch { return false; }
    },
    isWarm: (setting) => {
      const model = modelId(setting);
      return model === 'fake' || (!!model && warmed.has(model) && progress.done && !progress.error);
    },
  };
}

module.exports = { createEmbedder, MODELS };
