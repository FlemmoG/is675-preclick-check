// Shared by the browser app and the Node server (ES module, no DOM).
// Message bodies are plain text. Links are written inline as [link text](https://destination).

export const FOLDERS = { inbox: 'Inbox', tests: 'Test cases' };
export const KNOWN_DEMO_CASES = ['main-suspicious', 'legit-both-below', 'no-link', 'missing-email-model', 'missing-url-model', 'no-threshold', 'input-unavailable'];

const LINK_RE = /\[([^\]\n]{1,200})\]\(([^)\s]{1,2000})\)/g;
const INERT_TLDS = ['.example', '.test', '.invalid', '.localhost'];

/** Demo links must never resolve: reserved TLDs (RFC 2606/6761) or localhost only. */
export function isInertDestination(url) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, reason: 'not a valid URL' }; }
  if (u.protocol === 'mailto:') return { ok: true };
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: `scheme ${u.protocol} is not allowed` };
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') return { ok: true };
  if (INERT_TLDS.some((t) => host.endsWith(t))) return { ok: true };
  return { ok: false, reason: `${host} is a real-looking domain. Demo links must end in .example, .test or .invalid (reserved, never resolve) or point to localhost.` };
}

/** Split a body into paragraphs of text and link tokens. */
export function parseBody(body) {
  const paragraphs = String(body || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  let n = 0;
  return paragraphs.map((p) => {
    const parts = [];
    let last = 0;
    for (const m of p.matchAll(LINK_RE)) {
      if (m.index > last) parts.push({ type: 'text', text: p.slice(last, m.index) });
      n += 1;
      parts.push({ type: 'link', id: `l${n}`, text: m[1], href: m[2] });
      last = m.index + m[0].length;
    }
    if (last < p.length) parts.push({ type: 'text', text: p.slice(last) });
    return parts;
  });
}

export function linksIn(body) {
  return parseBody(body).flat().filter((p) => p.type === 'link');
}

const str = (x, max) => (typeof x === 'string' ? x.slice(0, max) : '');

/** Validate and normalize a message coming from the editor, an import file or the seed. */
export function validateMessageInput(x) {
  const errors = [];
  if (!x || typeof x !== 'object') return { ok: false, errors: ['Message must be an object.'] };
  const message = {
    folder: FOLDERS[x.folder] ? x.folder : 'inbox',
    demo_case_id: str(x.demo_case_id, 40).trim() || null,
    from_name: str(x.from_name, 120).trim(),
    from_address: str(x.from_address, 200).trim(),
    to: str(x.to, 200).trim() || 'you@northbridge.example',
    subject: str(x.subject, 300).trim(),
    received_at: str(x.received_at, 40) || new Date().toISOString(),
    body: str(x.body, 20000),
    body_unavailable: x.body_unavailable === true,
    unread: x.unread !== false,
    link_extras: {},
  };
  if (!message.from_name && !message.from_address) errors.push('Add a sender name or address.');
  if (!message.subject) errors.push('Add a subject.');
  if (message.demo_case_id && !/^[a-z0-9-]{2,40}$/.test(message.demo_case_id)) errors.push('Demo case ID may only contain lowercase letters, digits and dashes.');
  if (Number.isNaN(Date.parse(message.received_at))) errors.push('Received date is not a valid date.');
  for (const l of linksIn(message.body)) {
    const v = isInertDestination(l.href);
    if (!v.ok) errors.push(`Link “${l.text}”: ${v.reason}`);
  }
  const extras = x.link_extras && typeof x.link_extras === 'object' ? x.link_extras : {};
  for (const [href, e] of Object.entries(extras)) {
    if (!e || typeof e !== 'object') continue;
    const out = {};
    if (e.preview_path) {
      if (typeof e.preview_path !== 'string' || !/^\/previews\/[a-z0-9-]+\.html$/.test(e.preview_path)) errors.push(`Preview for ${href} must be a file in /previews/.`);
      else out.preview_path = e.preview_path;
    }
    if (e.preloaded_features) {
      const pf = e.preloaded_features;
      if (!pf.values || typeof pf.values !== 'object' || Object.values(pf.values).some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
        errors.push(`Preloaded features for ${href} must be {"label": "...", "values": {"Feature": number}}.`);
      } else {
        out.preloaded_features = { label: str(pf.label, 200) || 'Preloaded feature record (illustrative input)', feature_set: str(pf.feature_set, 40) || 'url_and_website', values: pf.values };
      }
    }
    if (Object.keys(out).length) message.link_extras[href] = out;
  }
  return { ok: errors.length === 0, errors, message };
}
