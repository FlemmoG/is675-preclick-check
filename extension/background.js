// Service worker: routes requests between content scripts / side panel and the offscreen
// analysis host. Keeps no message content.
const OFFSCREEN_URL = 'offscreen/offscreen.html';
const DEFAULT_SETTINGS = { enabled: true, providerMode: 'demo', disabledModels: [], stepReveal: false, largeText: false, phishermen: true, thresholdOverrides: {} };

let creating = null;
async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)] });
  if (contexts.length) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WORKERS'],
      justification: 'Runs local model inference (WebAssembly) for the message open in the current tab.',
    }).finally(() => { creating = null; });
  }
  await creating;
}

async function toOffscreen(payload) {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ target: 'offscreen', ...payload });
}

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get(null);
  const missing = Object.fromEntries(Object.entries(DEFAULT_SETTINGS).filter(([k]) => !(k in current)));
  if (Object.keys(missing).length) await chrome.storage.local.set(missing);
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'background') return;
  (async () => {
    if (msg.type === 'analyze') {
      const s = await chrome.storage.local.get(DEFAULT_SETTINGS);
      return toOffscreen({ type: 'analyze', message: msg.message, settings: { providerMode: s.providerMode, disabledModels: s.disabledModels, thresholdOverrides: s.thresholdOverrides } });
    }
    if (msg.type === 'listModels' || msg.type === 'reloadModels') return toOffscreen({ type: msg.type });
    return { ok: false, error: `Unknown request ${msg.type}` };
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.id === undefined) return;
  const action = command === 'reveal-next' ? 'next' : command === 'reveal-reset' ? 'reset' : null;
  if (action) chrome.tabs.sendMessage(tab.id, { type: 'reveal', action }).catch(() => {});
});
