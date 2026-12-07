// In-page warning beside a link. Rendered in a closed shadow root so page styles cannot change
// it and its text never becomes part of the message text read by the adapters.
(function (root) {
  'use strict';
  const PHD = (root.PHD = root.PHD || {});

  const SOURCE_LABEL = {
    live_model: 'Live model',
    demo_model: 'Illustrative · Demo Model',
    demo_fallback: 'Illustrative · Demo fallback',
  };

  const CSS = `
    :host { all: initial; display: inline-block; vertical-align: middle; margin: 0 0 0 .4em; }
    .b { display: inline-flex; align-items: center; gap: .45em; font: 600 13px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
         color: #fff; background: #b8321a; border-radius: 4px; padding: 4px 8px 4px 6px;
         box-shadow: 0 0 0 1px rgba(0,0,0,.08), 0 2px 6px rgba(184,50,26,.25);
         animation: in 160ms cubic-bezier(0.23, 1, 0.32, 1); white-space: nowrap; }
    .i { width: 1.15em; height: 1.15em; flex: none; }
    .s { font-weight: 500; font-size: 11px; letter-spacing: .02em; padding: 2px 5px; border-radius: 3px; background: rgba(255,255,255,.18); }
    .s.ill { background: repeating-linear-gradient(135deg, rgba(255,255,255,.28) 0 4px, rgba(255,255,255,.12) 4px 8px); }
    @keyframes in { from { opacity: 0; transform: translateX(-4px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .b { animation: none; } }
  `;

  PHD.clearBadges = function clearBadges(doc) {
    doc.querySelectorAll('[data-preclick-ui="badge"]').forEach((n) => n.remove());
  };

  PHD.addBadge = function addBadge(anchor, check) {
    const host = anchor.ownerDocument.createElement('span');
    host.setAttribute('data-preclick-ui', 'badge');
    host.setAttribute('role', 'note');
    const sourceText = SOURCE_LABEL[check.source] || 'Model';
    host.setAttribute('aria-label', `Pre-Click Check warning: destination score meets the threshold. ${sourceText}.`);
    const sr = host.attachShadow({ mode: 'closed' });
    // Constructable stylesheet: not blocked by a page's style-src CSP (Outlook sets one).
    let style = null;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      sr.adoptedStyleSheets = [sheet];
    } catch (_) {
      style = anchor.ownerDocument.createElement('style');
      style.textContent = CSS;
    }
    const b = anchor.ownerDocument.createElement('span');
    b.className = 'b';
    // Built with DOM APIs (no innerHTML) so pages that enforce Trusted Types do not reject it.
    const NS = 'http://www.w3.org/2000/svg';
    const svg = anchor.ownerDocument.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'i');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    const path = anchor.ownerDocument.createElementNS(NS, 'path');
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('d', 'M10 2.5 18.5 17h-17L10 2.5Zm-.9 5v5h1.8v-5H9.1Zm0 6.4v1.7h1.8v-1.7H9.1Z');
    svg.append(path);
    b.append(svg);
    const t = anchor.ownerDocument.createElement('span');
    t.textContent = 'Destination warning';
    const s = anchor.ownerDocument.createElement('span');
    s.className = 's' + (check.source === 'live_model' ? '' : ' ill');
    s.textContent = sourceText;
    b.append(t, s);
    if (style) sr.append(style);
    sr.append(b);
    anchor.insertAdjacentElement('afterend', host);
    return host;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
