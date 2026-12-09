// Adapter for Microsoft Outlook Web (outlook.office.com / outlook.office365.com / outlook.cloud.microsoft).
//
// Verified 2026-12-06 against live Outlook Web (outlook.cloud.microsoft, a university tenant,
// German UI): subject, sender name, body, links, Safe Links decoding, conversation view, quick
// switching and the calendar view (record: docs/outlook-verification.md). Not covered: a message
// opened "in a new window" (Outlook fills a blank popup from the main window; Chrome does not run
// content scripts there). Outlook's DOM is generated and can change without notice, so selectors
// are still tried in order; the first of each list is the one that matched in the verified run.
// The side panel's "Outlook page diagnostics" reports which candidates match (counts and
// structure only, never message text) if a later Outlook update breaks something.
(function (root) {
  'use strict';
  const PHD = (root.PHD = root.PHD || {});

  const READING_PANE = [
    '#ReadingPaneContainerId',
    '[data-app-section="ConversationContainer"]',
    '#ConversationReadingPaneContainer',
    'div[aria-label="Reading Pane"]',
    'div[role="main"]',
  ];
  // Ids first: Outlook generates them the same way in every UI language (aria-labels are translated,
  // e.g. "Nachrichtentext" in German).
  const BODY = [
    'div[id^="UniqueMessageBody"]',
    'div[aria-label="Message body"]',
    'div.allowTextSelection[role="document"]',
    'div[role="document"]',
    'div.allowTextSelection',
  ];
  const SUBJECT = [
    '[id^="CONV_"][id$="_SUBJECT"]',
    'span[id$="_SUBJECT"], div[id$="_SUBJECT"]',
    '[role="heading"][aria-level="2"]',
    '[role="heading"]',
    'div[id$="_SUBJECT"]',
    'h1, h2',
  ];
  // MSG_<id>_FROM holds the sender's display name; Outlook does not put the address in the page
  // (only in the hover card), so the address stays empty there.
  const SENDER = ['[id^="MSG_"][id$="_FROM"]', 'span[title*="@"]', '[aria-label^="From"] span[title]', 'button[title*="@"]'];

  function firstMatch(scope, selectors, filter) {
    for (const sel of selectors) {
      let nodes;
      try { nodes = scope.querySelectorAll(sel); } catch (_) { continue; }
      const hits = Array.from(nodes).filter((n) => !n.closest('[data-preclick-ui]') && (!filter || filter(n)));
      if (hits.length) return { selector: sel, nodes: hits };
    }
    return null;
  }

  PHD.outlookAdapter = {
    id: 'outlook-adapter/1',
    context: 'outlook_web',
    label: 'Outlook Web',
    selectors: { READING_PANE, BODY, SUBJECT, SENDER },

    matches(loc) {
      return /^(outlook\.office\.com|outlook\.office365\.com|outlook\.cloud\.microsoft)$/i.test(loc.hostname);
    },

    detect(doc) {
      const path = doc.location ? doc.location.pathname : '/';
      if (!/^\/mail(\/|$)/.test(path)) {
        return { kind: 'unsupported', reason: 'This Outlook page is not the mail view (for example calendar or people). Open Mail and select a message.' };
      }
      const pane = firstMatch(doc, READING_PANE, PHD.isVisible);
      const scope = pane ? pane.nodes[0] : doc;
      const body = firstMatch(scope, BODY, PHD.isVisible);
      if (!body) {
        return { kind: 'no_message', reason: 'No open message found. Select a message so it shows in the reading pane. If a message is open and this persists, run "Outlook page diagnostics" in Settings.' };
      }
      const bodyEl = body.nodes[0];
      const issues = [];
      if (body.nodes.length > 1) issues.push('multiple_messages_visible');

      // Subject: shortest-path heading inside the reading pane with plausible length.
      const subj = firstMatch(scope, SUBJECT, (n) => {
        const t = PHD.visibleText(n);
        return t.length > 0 && t.length < 400 && !bodyEl.contains(n) && PHD.isVisible(n);
      });
      // Sender: look upward from the body for the nearest sender element (the open message's own header).
      let sender = { name: '', address: '' };
      let node = bodyEl.parentElement;
      for (let depth = 0; node && depth < 14; depth++, node = node.parentElement) {
        const s = firstMatch(node, SENDER, (n) => !bodyEl.contains(n));
        if (s) {
          const el = s.nodes[0];
          const title = el.getAttribute('title') || '';
          const m = /[^\s<>"]+@[^\s<>"]+/.exec(title);
          sender = { name: PHD.visibleText(el).replace(/<.*?>/g, '').trim(), address: m ? m[0] : '' };
          break;
        }
      }

      const rawBody = PHD.visibleText(bodyEl);
      if (!rawBody) issues.push('body_unavailable');
      // The university's mail system and Outlook insert notices into the body (CAUTION banners, the
      // first-contact safety tip). The sender did not write them, so the models must not see them
      // (see PHD.MAIL_SYSTEM_BANNERS).
      const stripped = PHD.stripMailSystemBanners(rawBody);
      const bodyText = stripped.text;
      if (stripped.removed.length) issues.push('mail_system_banner_removed');
      // Links that belong to such a notice (e.g. the tip's aka.ms link) are not the email's links.
      const links = PHD.collectLinks(bodyEl, 'o').filter((l) => !(stripped.removed.length && PHD.isMailSystemBannerLink(l, bodyEl)));
      const message = PHD.normalize({
        context: 'outlook_web',
        adapter: this.id,
        subject: subj ? PHD.visibleText(subj.nodes[0]) : '',
        body: bodyText,
        sender,
        links,
        demoCaseId: null,
        inputIssues: issues,
      });
      return {
        kind: 'message',
        message,
        linkElements: links,
        fingerprint: message.message_key,
        matched: { pane: pane && pane.selector, body: body.selector, subject: subj && subj.selector, bodyCount: body.nodes.length },
      };
    },

    /** Structure-only report for selector verification. Contains no message text or URLs. */
    diagnostics(doc) {
      const count = (scope, sel) => {
        try {
          const all = Array.from(scope.querySelectorAll(sel));
          return { selector: sel, count: all.length, visible: all.filter(PHD.isVisible).length };
        } catch (e) { return { selector: sel, error: String(e.message || e) }; }
      };
      const pane = firstMatch(doc, READING_PANE, PHD.isVisible);
      const scope = pane ? pane.nodes[0] : doc;
      const body = firstMatch(scope, BODY, PHD.isVisible);
      const bodyEl = body && body.nodes[0];
      const anchors = bodyEl ? Array.from(bodyEl.querySelectorAll('a[href]')) : [];
      const hostKinds = anchors.reduce((acc, a) => {
        const r = PHD.resolveDestination(a.getAttribute('href'), { originalsrc: a.getAttribute('originalsrc') });
        acc[r.destination_source] = (acc[r.destination_source] || 0) + 1;
        acc['scheme ' + (r.scheme || 'none')] = (acc['scheme ' + (r.scheme || 'none')] || 0) + 1;
        return acc;
      }, {});
      const headings = Array.from(scope.querySelectorAll('[role="heading"]')).slice(0, 12).map((h) => ({
        tag: h.tagName.toLowerCase(), level: h.getAttribute('aria-level'), textLength: PHD.visibleText(h).length, visible: PHD.isVisible(h),
      }));
      return {
        adapter: this.id,
        host: doc.location.hostname,
        pathShape: doc.location.pathname.replace(/[A-Za-z0-9%_=-]{24,}/g, ':id'),
        readingPane: READING_PANE.map((s) => count(doc, s)),
        body: BODY.map((s) => count(scope, s)),
        subject: SUBJECT.map((s) => count(scope, s)),
        sender: SENDER.map((s) => count(scope, s)),
        chosen: {
          readingPane: pane && pane.selector,
          body: body && body.selector,
          bodyCandidates: body ? body.nodes.length : 0,
          bodyTextLength: bodyEl ? PHD.visibleText(bodyEl).length : 0,
          bodyAttributes: bodyEl ? Array.from(bodyEl.attributes).map((a) => a.name) : [],
          anchors: anchors.length,
          anchorKinds: hostKinds,
        },
        headings,
        iframes: doc.querySelectorAll('iframe').length,
      };
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
