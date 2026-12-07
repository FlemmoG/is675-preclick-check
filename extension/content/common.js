// Shared helpers for page adapters (classic script: content scripts cannot be ES modules).
// Nothing here opens, fetches or resolves a link; destinations are read from attributes only.
(function (root) {
  'use strict';
  const PHD = (root.PHD = root.PHD || {});

  const SAFELINKS_HOST = /(^|\.)safelinks\.protection\.outlook\.com$/i;

  /**
   * Work out where a link points without following it.
   * Microsoft Defender Safe Links rewrites hrefs to *.safelinks.protection.outlook.com/?url=<original>.
   * The original is in the query string, so it is decoded locally.
   */
  PHD.resolveDestination = function resolveDestination(href, attrs) {
    attrs = attrs || {};
    const raw = String(href || '').trim();
    let destination = raw;
    let source = 'href';
    let parsed = null;
    try { parsed = new URL(raw); } catch (_) { parsed = null; }
    if (parsed && SAFELINKS_HOST.test(parsed.hostname)) {
      const inner = parsed.searchParams.get('url');
      if (inner) { destination = inner; source = 'safelinks_decoded'; }
    } else if (attrs.originalsrc && /^https?:/i.test(attrs.originalsrc)) {
      destination = attrs.originalsrc; source = 'originalsrc_attribute';
    }
    let scheme = '';
    try { scheme = new URL(destination).protocol; } catch (_) { scheme = (/^([a-z][a-z0-9+.-]*:)/i.exec(destination) || [, ''])[1].toLowerCase(); }
    return { destination, destination_source: source, scheme };
  };

  /** Collect links from a container element. Returns [{ id, el, text, destination, ... }]. */
  PHD.collectLinks = function collectLinks(container, idPrefix) {
    const out = [];
    if (!container) return out;
    const anchors = container.querySelectorAll('a[href]');
    let i = 0;
    for (const a of anchors) {
      if (a.closest('[data-preclick-ui]')) continue;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) continue;
      const r = PHD.resolveDestination(href, { originalsrc: a.getAttribute('originalsrc') || a.getAttribute('data-originalsrc') });
      out.push({
        id: a.getAttribute('data-sim-link-id') || `${idPrefix || 'l'}${i}`,
        el: a,
        text: (a.innerText || a.textContent || '').trim().slice(0, 300),
        destination: r.destination,
        destination_source: r.destination_source,
        scheme: r.scheme,
      });
      i++;
    }
    return out;
  };

  /** FNV-1a 32-bit hash: used only to notice that the open message changed. */
  PHD.hash = function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };

  PHD.visibleText = function visibleText(el) {
    if (!el) return '';
    const t = (el.innerText !== undefined ? el.innerText : el.textContent) || '';
    return t.replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  };

  /**
   * Notices that a mail system (not the sender) inserts into the message body. They are removed
   * from the text the models see: the team's training data never contained them, and their wording
   * ("job offers", "account problems", "suspicious emails") pushes scores towards phishing.
   * Whitespace is matched loosely because Outlook renders the banner as a table or styled block.
   */
  PHD.MAIL_SYSTEM_BANNERS = [
    {
      id: 'csulb_caution',
      label: 'CSULB "CAUTION" banner',
      // "CAUTION: This email was sent from a CSULB student account. … for validation."
      re: /CAUTION:\s*This\s+email\s+was\s+sent\s+from\s+an?\s+[^.\n]{1,80}?\baccount\.[\s\S]{0,600}?\bfor\s+validation\./gi,
    },
  ];

  /** Remove mail-system banners from body text. Returns { text, removed: [banner ids] }. */
  PHD.stripMailSystemBanners = function stripMailSystemBanners(text) {
    let out = String(text || '');
    const removed = [];
    for (const b of PHD.MAIL_SYSTEM_BANNERS) {
      const next = out.replace(b.re, '\n');
      if (next !== out) { removed.push(b.id); out = next; }
    }
    if (!removed.length) return { text: out, removed };
    return { text: out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), removed };
  };

  /** True if el sits in a block of `container` whose whole text is a mail-system banner. */
  PHD.insideMailSystemBanner = function insideMailSystemBanner(el, container) {
    for (let n = el && el.parentElement, d = 0; n && n !== container && d < 8; n = n.parentElement, d++) {
      const t = PHD.visibleText(n);
      if (t.length > 2000) return false;
      const r = PHD.stripMailSystemBanners(t);
      if (r.removed.length && !r.text) return true;
    }
    return false;
  };

  PHD.isVisible = function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  /** Build the normalized message (see extension/core/message.js). */
  PHD.normalize = function normalize({ context, adapter, subject, body, sender, links, demoCaseId, inputIssues, extras }) {
    const cleanLinks = links.map((l) => {
      const x = extras && extras[l.id];
      return {
        id: l.id,
        text: l.text,
        destination: l.destination,
        destination_source: l.destination_source,
        scheme: l.scheme,
        preloaded_features: context === 'localhost_sim' && x && x.preloaded_features ? x.preloaded_features : null,
        preview_path: context === 'localhost_sim' && x && typeof x.preview_path === 'string' && x.preview_path.startsWith('/previews/') ? x.preview_path : null,
      };
    });
    const key = PHD.hash([subject, body, cleanLinks.map((l) => l.destination).join('|')].join('\u0001'));
    return {
      schema: 'preclick.message/1',
      source: { context, adapter },
      message_key: key,
      demo_case_id: demoCaseId || null,
      sender: sender || { name: '', address: '' },
      subject: subject || '',
      body_text: body || '',
      links: cleanLinks,
      input_issues: inputIssues || [],
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
