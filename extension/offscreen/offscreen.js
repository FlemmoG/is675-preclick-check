// Analysis host. Runs the shared engine and model runtimes (including ONNX Runtime Web, which
// needs a page context for WebAssembly) on behalf of every tab. Holds no message data after a
// request returns.
import { analyzeMessage } from '../core/engine.js';
import { createDemoProvider } from '../core/providers/demo-provider.js';
import { createTeamProvider } from '../core/providers/team-provider.js';
import { loadRegistry, describeModel } from '../core/registry.js';

const demo = createDemoProvider();
let registryPromise = null;
let ortPromise = null;

function getOrt() {
  if (!ortPromise) {
    ortPromise = import('../vendor/ort/ort.wasm.min.mjs').then((ort) => {
      ort.env.wasm.wasmPaths = chrome.runtime.getURL('vendor/ort/');
      ort.env.wasm.numThreads = 1; // extension pages are not cross-origin isolated
      ort.env.wasm.proxy = false;
      return ort;
    });
  }
  return ortPromise;
}

function getRegistry() {
  if (!registryPromise) {
    const base = chrome.runtime.getURL('models/');
    registryPromise = loadRegistry({
      readJson: async (p) => {
        const r = await fetch(base + p);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      },
      readBytes: async (p) => {
        const r = await fetch(base + p);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      },
      getOrt,
    });
  }
  return registryPromise;
}

async function handle(msg) {
  if (msg.type === 'analyze') {
    const reg = await getRegistry();
    const team = createTeamProvider({ models: reg.models, disabled: new Set(msg.settings.disabledModels || []), thresholdOverrides: msg.settings.thresholdOverrides || {} });
    const result = await analyzeMessage(msg.message, { mode: msg.settings.providerMode, providers: { demo, team } });
    return { ok: true, result };
  }
  if (msg.type === 'listModels' || msg.type === 'reloadModels') {
    if (msg.type === 'reloadModels') registryPromise = null;
    const reg = await getRegistry();
    return { ok: true, models: reg.models.map(describeModel), packagesListed: reg.packagesListed };
  }
  return { ok: false, error: `Unknown request ${msg.type}` };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return;
  handle(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});
