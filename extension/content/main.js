// Content-script controller. Picks the adapter for this page, watches for the open message to
// change, sends the normalized message to the shared analysis engine (via the background worker
// and offscreen document), renders in-page warnings, and reports state to the side panel.
// Message text is held in memory for the open message only. Nothing is written to storage.
(function () {
  'use strict';
  const PHD = globalThis.PHD;
  if (!PHD || globalThis.__preclickLoaded) return;
  globalThis.__preclickLoaded = true;

  const adapter = [PHD.localSimAdapter, PHD.outlookAdapter].find((a) => a && a.matches(location));
  if (!adapter) return;

  const REVEAL_ALL = 99;
  const REVEAL_WARNING_STEP = 3;
  const MAX_STEP = 4;

  const state = {
    status: 'starting', // starting | disabled | unsupported | no_message | loading | done | error
    reason: null,
    enabled: true,
    stepReveal: false,
    reveal: REVEAL_ALL,
    message: null,
    fingerprint: null,
    result: null,
    error: null,
    linkEls: [],
    seq: 0,
    lastAnalyzedAt: null,
    phishermen: true,
    celebratedFor: null,
  };

  function publicState() {
    const m = state.message;
    return {
      context: adapter.context,
      contextLabel: adapter.label,
      adapterId: adapter.id,
      origin: location.origin,
      status: state.status,
      reason: state.reason,
      enabled: state.enabled,
      stepReveal: state.stepReveal,
      reveal: state.reveal,
      error: state.error,
      message: m && {
        subject: m.subject,
        sender: m.sender,
        demo_case_id: m.demo_case_id,
        input_issues: m.input_issues,
        link_count: m.links.length,
      },
      result: state.result,
      lastAnalyzedAt: state.lastAnalyzedAt,
    };
  }

  function broadcast() {
    try {
      chrome.runtime.sendMessage({ type: 'tabState', state: publicState() }).catch(() => {});
    } catch (_) { /* extension reloaded; this content script is orphaned */ }
  }

  function setStatus(status, reason) {
    state.status = status;
    state.reason = reason || null;
    broadcast();
  }

  function renderBadges() {
    PHD.clearBadges(document);
    if (!state.result || !state.result.ok || state.status !== 'done') return;
    if (state.reveal < REVEAL_WARNING_STEP) return;
    const items = (state.result.destinations && state.result.destinations.items) || [];
    for (const item of items) {
      const warn = item.checks.find((c) => c.warning);
      if (!warn) continue;
      for (const l of state.linkEls) {
        if (l.destination === item.destination && l.el.isConnected) PHD.addBadge(l.el, warn);
      }
    }
  }

  // Full-page "phishermen" animation, once per message, when the warning becomes visible
  // (immediately, or at the warning step in step-by-step reveal). Off via Settings.
  function warningChecks() {
    const r = state.result;
    if (!r || !r.ok) return null;
    const email = (r.email.checks || []).filter((c) => c.warning);
    const dest = ((r.destinations && r.destinations.items) || []).flatMap((i) => i.checks.filter((c) => c.warning));
    return email.length || dest.length ? { email, dest } : null;
  }
  function maybeCelebrate(force) {
    if (state.reveal < REVEAL_WARNING_STEP) { state.celebratedFor = null; return false; }
    const w = state.status === 'done' && warningChecks();
    if (!w || !PHD.playPhishermen) return false;
    if (!force && (!state.phishermen || state.celebratedFor === state.fingerprint)) return false;
    state.celebratedFor = state.fingerprint;
    PHD.playPhishermen({
      emailWarns: w.email.length > 0,
      destWarns: w.dest.length > 0,
      sources: [...w.email, ...w.dest].map((c) => c.source),
    });
    return true;
  }

  async function analyze(message) {
    const seq = ++state.seq;
    state.result = null;
    state.error = null;
    PHD.clearBadges(document);
    if (PHD.stopPhishermen) PHD.stopPhishermen(false);
    setStatus('loading');
    try {
      const resp = await chrome.runtime.sendMessage({ target: 'background', type: 'analyze', message });
      if (seq !== state.seq) return; // a newer message was opened meanwhile
      if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'The extension did not return a result.');
      if (!resp.result.ok) throw new Error(resp.result.error.text);
      state.result = resp.result;
      state.lastAnalyzedAt = resp.result.analyzed_at;
      state.reveal = state.stepReveal ? 0 : REVEAL_ALL;
      state.status = 'done';
      renderBadges();
      broadcast();
      maybeCelebrate(false);
    } catch (e) {
      if (seq !== state.seq) return;
      state.error = String((e && e.message) || e);
      setStatus('error', 'Analysis failed.');
    }
  }

  function scan(force) {
    if (!state.enabled) {
      state.message = null; state.result = null; state.fingerprint = null; state.seq++;
      PHD.clearBadges(document);
      if (PHD.stopPhishermen) PHD.stopPhishermen(false);
      if (state.status !== 'disabled') setStatus('disabled', 'The extension is turned off.');
      return;
    }
    let d;
    try { d = adapter.detect(document); } catch (e) {
      state.error = String((e && e.message) || e);
      setStatus('error', 'The page adapter could not read this page.');
      return;
    }
    if (d.kind !== 'message') {
      if (state.status === d.kind && state.reason === d.reason) return;
      state.message = null; state.result = null; state.fingerprint = null; state.seq++;
      PHD.clearBadges(document);
      if (PHD.stopPhishermen) PHD.stopPhishermen(false);
      setStatus(d.kind, d.reason);
      return;
    }
    state.linkEls = d.linkElements;
    if (!force && d.fingerprint === state.fingerprint) {
      // Same message; the page may have re-rendered its link elements.
      if (state.status === 'done' && !document.querySelector('[data-preclick-ui="badge"]')) renderBadges();
      return;
    }
    state.fingerprint = d.fingerprint;
    state.message = d.message;
    analyze(d.message);
  }

  let timer = null;
  function scheduleScan() {
    clearTimeout(timer);
    timer = setTimeout(() => scan(false), 300);
  }

  const ours = (n) => n && n.nodeType === 1 && n.hasAttribute && n.hasAttribute('data-preclick-ui');
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      const nodes = [...r.addedNodes, ...r.removedNodes];
      if (r.type === 'childList' && nodes.length && nodes.every(ours)) continue;
      if (r.target && r.target.closest && r.target.closest('[data-preclick-ui]')) continue;
      scheduleScan();
      return;
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'getState') { sendResponse(publicState()); return; }
    if (msg.type === 'reanalyze') { scan(true); sendResponse({ ok: true }); return; }
    if (msg.type === 'reveal') {
      if (msg.action === 'next') state.reveal = state.reveal >= REVEAL_ALL ? REVEAL_ALL : Math.min(MAX_STEP, state.reveal + 1);
      else if (msg.action === 'prev') state.reveal = state.reveal >= REVEAL_ALL ? MAX_STEP : Math.max(0, state.reveal - 1);
      else if (msg.action === 'reset') state.reveal = state.stepReveal ? 0 : REVEAL_ALL;
      else if (msg.action === 'all') state.reveal = REVEAL_ALL;
      else if (msg.action === 'set' && Number.isInteger(msg.step)) state.reveal = Math.max(0, Math.min(MAX_STEP, msg.step));
      renderBadges();
      broadcast();
      maybeCelebrate(false);
      sendResponse({ ok: true, reveal: state.reveal });
      return;
    }
    if (msg.type === 'phishermen') { sendResponse({ ok: maybeCelebrate(true) }); return; }
    if (msg.type === 'diagnostics') {
      sendResponse(adapter.diagnostics ? { ok: true, report: adapter.diagnostics(document) } : { ok: false, error: 'Diagnostics are only available on Outlook Web.' });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.stepReveal) {
      state.stepReveal = !!changes.stepReveal.newValue;
      state.reveal = state.stepReveal ? 0 : REVEAL_ALL;
      renderBadges();
      broadcast();
    }
    if (changes.phishermen) {
      state.phishermen = changes.phishermen.newValue !== false;
      if (!state.phishermen && PHD.stopPhishermen) PHD.stopPhishermen(false);
    }
    if (changes.enabled) {
      state.enabled = changes.enabled.newValue !== false;
      scan(true);
    }
    if (changes.providerMode || changes.disabledModels || changes.thresholdOverrides) scan(true);
  });

  chrome.storage.local.get({ enabled: true, stepReveal: false, phishermen: true }).then((s) => {
    state.enabled = s.enabled !== false;
    state.stepReveal = !!s.stepReveal;
    state.phishermen = s.phishermen !== false;
    if (state.phishermen && PHD.preloadPhishermen) PHD.preloadPhishermen();
    state.reveal = state.stepReveal ? 0 : REVEAL_ALL;
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-sim-open-nonce', 'data-sim-view', 'aria-selected'] });
    scan(true);
  });
})();
