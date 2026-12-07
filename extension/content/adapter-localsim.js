// Adapter for the localhost Outlook simulation (mailbox/). It reads the rendered message the
// same way the Outlook adapter does, using the stable DOM contract in mailbox/SIM_DOM_CONTRACT.md.
// It never reads scores from the page: the simulation does not have any.
(function (root) {
  'use strict';
  const PHD = (root.PHD = root.PHD || {});

  PHD.localSimAdapter = {
    id: 'localsim-adapter/1',
    context: 'localhost_sim',
    label: 'Localhost simulation',

    matches(loc) {
      return (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') && loc.port === '4675';
    },

    /** Returns { kind: 'message' | 'no_message' | 'unsupported', ... } */
    detect(doc) {
      const html = doc.documentElement;
      if (html.getAttribute('data-sim-app') !== 'campus-mail') {
        return { kind: 'unsupported', reason: 'This localhost page is not the Campus Mail simulation.' };
      }
      const view = html.getAttribute('data-sim-view') || '';
      if (view === 'replay') return { kind: 'unsupported', reason: 'Imported model predictions are a replay of held-out test results. The extension does not analyze this view.' };
      if (view === 'manage' || view === 'settings') return { kind: 'unsupported', reason: 'This is not a message view. Open a message in the inbox to analyze it.' };

      const article = doc.querySelector('article[data-sim-message]');
      if (!article) return { kind: 'no_message', reason: 'No message is open. Select a message in the inbox.' };

      const field = (name) => article.querySelector(`[data-sim-field="${name}"]`);
      const bodyEl = field('body');
      const bodyUnavailable = article.getAttribute('data-sim-input-unavailable') === 'body' || !bodyEl;
      let extras = {};
      const extrasEl = article.querySelector('script[type="application/json"][data-sim-link-extras]');
      if (extrasEl) { try { extras = JSON.parse(extrasEl.textContent || '{}'); } catch (_) { extras = {}; } }
      const links = bodyUnavailable ? [] : PHD.collectLinks(bodyEl, 'l');
      const message = PHD.normalize({
        context: 'localhost_sim',
        adapter: this.id,
        subject: PHD.visibleText(field('subject')),
        body: bodyUnavailable ? '' : PHD.visibleText(bodyEl),
        sender: { name: PHD.visibleText(field('sender-name')), address: PHD.visibleText(field('sender-address')) },
        links,
        demoCaseId: article.getAttribute('data-sim-demo-case') || null,
        inputIssues: bodyUnavailable ? ['body_unavailable'] : [],
        extras,
      });
      // Include the open counter so "Restart scenario" re-runs analysis on the same message.
      const nonce = article.getAttribute('data-sim-open-nonce') || '';
      return { kind: 'message', message, linkElements: links, fingerprint: `${message.message_key}:${nonce}` };
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
