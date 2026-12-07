// Campus Mail simulation: inbox, reading pane, presenter flow and message management.
// Renders the open message using the DOM contract in mailbox/SIM_DOM_CONTRACT.md so the
// Pre-Click Check extension can read it. This app has no scoring logic.

import { h, svg, toast, api, download, ICONS } from './dom.js';
import { FOLDERS, KNOWN_DEMO_CASES, parseBody, linksIn, validateMessageInput } from './mail-core.js';

const app = document.getElementById('app');
const root = document.documentElement;
let messages = [];
let previews = [];
let openNonce = 0;
let lastOpened = null;
let query = '';
let replayModule = null;

const MAIN_CASE = 'main-suspicious';

async function loadMessages() {
  const db = await api('/api/messages');
  messages = db.messages;
}

function route() {
  const parts = (location.hash || '#/mail/inbox').replace(/^#\/?/, '').split('/');
  return { section: parts[0] || 'mail', a: parts[1] ? decodeURIComponent(parts[1]) : null, b: parts[2] ? decodeURIComponent(parts[2]) : null };
}

function setTab(name) {
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

const fmtWhen = (iso) => {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
const initials = (name, addr) => (name || addr || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const plain = (body) => parseBody(body).map((p) => p.map((x) => x.text).join('')).join(' ');

// ------------------------------------------------------------------ mail
function renderMail({ folder, openId, presenter }) {
  root.setAttribute('data-sim-view', openId ? 'message' : 'inbox');
  setTab('mail');
  const inFolder = messages
    .filter((m) => m.folder === folder)
    .filter((m) => !query || `${m.subject} ${m.from_name} ${m.from_address} ${plain(m.body)}`.toLowerCase().includes(query))
    .sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
  const open = openId ? messages.find((m) => m.id === openId) : null;

  if (open && lastOpened !== `${open.id}`) { openNonce += 1; lastOpened = open.id; }
  if (!open) lastOpened = null;
  if (open && open.unread) { open.unread = false; api(`/api/messages/${open.id}`, { method: 'PATCH', body: { unread: false } }).catch(() => {}); }

  const counts = Object.fromEntries(Object.keys(FOLDERS).map((f) => [f, messages.filter((m) => m.folder === f).length]));
  const base = presenter ? '#/demo' : `#/mail/${folder}`;
  const hrefFor = (m) => (presenter ? `#/demo/${m.id}` : `#/mail/${folder}/${encodeURIComponent(m.id)}`);

  const folders = h('nav', { class: 'folders', 'aria-label': 'Folders' },
    h('h2', {}, 'Folders'),
    Object.entries(FOLDERS).map(([k, label]) => h('a', { class: 'folder', href: `#/mail/${k}`, 'aria-current': k === folder ? 'page' : null }, h('span', {}, label), h('span', { class: 'n' }, counts[k]))),
    h('p', { class: 'folder-note' }, 'Test cases check the extension’s states (missing models, no threshold, unreadable body).'),
  );

  const list = h('section', { class: 'list', 'aria-label': 'Message list' },
    h('div', { class: 'list-head' }, h('h1', {}, presenter ? 'Inbox' : FOLDERS[folder]), h('span', { class: 'n' }, `${inFolder.length} message${inFolder.length === 1 ? '' : 's'}`)),
    inFolder.length ? inFolder.map((m) => h('a', { class: `item${m.unread ? ' unread' : ''}`, href: hrefFor(m), 'aria-current': open && open.id === m.id ? 'true' : null },
      h('div', { class: 'row1' }, h('span', { class: 'who' }, m.from_name || m.from_address), h('span', { class: 'when' }, fmtWhen(m.received_at))),
      h('div', { class: 'subj' }, m.subject),
      h('div', { class: 'prev' }, m.body_unavailable ? 'Protected message' : plain(m.body).slice(0, 120)),
      m.folder === 'tests' && m.demo_case_id && h('span', { class: 'tag' }, m.demo_case_id),
    )) : h('div', { class: 'empty' }, query ? 'No messages match your search.' : 'No messages in this folder.'),
  );

  const reader = h('section', { class: 'reader', 'aria-label': 'Reading pane' });
  if (presenter) {
    reader.append(h('div', { class: 'presenter-bar' },
      h('b', {}, 'Presentation scenario'),
      h('span', {}, 'Fictional email. Scores appear in the extension side panel.'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: restartDemo, title: 'Reopen the main scenario from the start' }, svg(ICONS.restart), 'Restart scenario'),
      h('a', { class: 'btn', href: '#/mail/inbox' }, 'Exit presenter view'),
    ));
  }
  if (open) {
    reader.append(
      h('div', { class: 'reader-bar' },
        h('a', { class: 'btn quiet', href: base, title: 'Back to inbox' }, svg(ICONS.back), 'Back to inbox'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn quiet', onclick: () => { open.unread = true; api(`/api/messages/${open.id}`, { method: 'PATCH', body: { unread: true } }).then(() => { location.hash = base; }); } }, 'Mark unread'),
      ),
      renderArticle(open),
    );
  } else {
    reader.append(h('div', { class: 'reader-empty' }, h('div', {}, svg(ICONS.mail), h('p', {}, 'Select a message to read it.'), h('p', { class: 'muted' }, 'The extension analyzes only the message you open.'))));
  }

  const mail = h('div', { class: `mail${presenter ? ' presenter' : ''}${open ? ' has-open' : ''}` }, folders, list, reader);
  app.replaceChildren(mail);
}

/** The open message, rendered with the stable attributes the extension's adapter reads. */
function renderArticle(m) {
  const article = h('article', {
    class: 'msg',
    'data-sim-message': '',
    'data-sim-message-id': m.id,
    'data-sim-open-nonce': String(openNonce),
    'data-sim-demo-case': m.demo_case_id || null,
    'data-sim-input-unavailable': m.body_unavailable ? 'body' : null,
  });
  article.append(
    h('h1', { 'data-sim-field': 'subject' }, m.subject),
    h('div', { class: 'sender' },
      h('div', { class: 'avatar', 'aria-hidden': 'true' }, initials(m.from_name, m.from_address)),
      h('div', {},
        h('div', {}, h('span', { class: 'name', 'data-sim-field': 'sender-name' }, m.from_name), ' ', h('span', { class: 'addr' }, '<', h('span', { 'data-sim-field': 'sender-address' }, m.from_address), '>')),
        h('div', { class: 'meta' }, `To ${m.to || 'you@northbridge.example'} · ${new Date(m.received_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`),
      ),
    ),
  );
  if (m.body_unavailable) {
    article.append(h('div', { class: 'protected' }, svg(ICONS.lock), h('div', {}, h('b', {}, 'This message is protected.'), h('p', {}, 'Its body cannot be displayed in this mailbox. (Simulated: tests how the extension handles unreadable message input.)'))));
    return article;
  }
  const extras = {};
  const body = h('div', { class: 'msg-body', 'data-sim-field': 'body' },
    parseBody(m.body).map((para) => h('p', {}, para.map((part) => {
      if (part.type === 'text') return part.text;
      const e = m.link_extras && m.link_extras[part.href];
      if (e) extras[part.id] = e;
      return h('a', { href: part.href, 'data-sim-link-id': part.id, rel: 'noopener noreferrer', onclick: blockLink, onauxclick: blockLink }, part.text);
    }))),
  );
  article.append(body);
  const json = h('script', { type: 'application/json', 'data-sim-link-extras': '' });
  json.textContent = JSON.stringify(extras);
  article.append(json);
  return article;
}

function blockLink(e) {
  e.preventDefault();
  toast('Links are disabled in this demonstration environment. Nothing was opened.');
}

function restartDemo() {
  const main = messages.find((m) => m.demo_case_id === MAIN_CASE);
  if (!main) { toast('The main scenario message is missing. Use Manage messages → Reset to seeded examples.'); return; }
  lastOpened = null; // forces a new open counter, so the extension re-analyzes from step 1
  if (location.hash === `#/demo/${main.id}` || location.hash === '#/demo') render();
  else location.hash = `#/demo/${main.id}`;
  document.querySelector('.reader')?.scrollTo({ top: 0 });
}

// ------------------------------------------------------------------ manage
function toLocalInput(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderManage(selectedId) {
  root.setAttribute('data-sim-view', 'manage');
  setTab('manage');
  const sel = selectedId === 'new' ? null : messages.find((m) => m.id === selectedId) || null;
  const editing = selectedId === 'new' || !!sel;
  const draft = sel ? structuredClone(sel) : { folder: 'inbox', demo_case_id: '', from_name: '', from_address: '', to: 'you@northbridge.example', subject: '', received_at: new Date().toISOString(), body: '', body_unavailable: false, link_extras: {} };

  const importInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => importMessages(e.target.files[0]) });
  const head = h('div', { class: 'page-head' },
    h('div', {}, h('h1', {}, 'Manage demo messages'),
      h('p', {}, 'Add, edit or remove fictional messages. Changes are saved on this computer (mailbox/data/mailbox.json) and are still there after a restart. Links must use reserved domains (.example, .test, .invalid) or localhost.')),
    h('div', { class: 'page-actions' },
      h('a', { class: 'btn primary', href: '#/manage/new' }, 'New message'),
      h('button', { class: 'btn', onclick: () => importInput.click() }, 'Import JSON'), importInput,
      h('button', { class: 'btn', onclick: () => download('campus-mail-messages.json', JSON.stringify({ messages: messages.map(({ id, ...m }) => m) }, null, 2)) }, 'Export JSON'),
      h('button', { class: 'btn danger', onclick: resetSeeds }, 'Reset to seeded examples'),
    ),
  );

  const listPanel = h('div', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', {}, `${messages.length} messages`)),
    messages.map((m) => h('div', { class: `mrow${sel && sel.id === m.id ? ' sel' : ''}` },
      h('div', { style: 'min-width:0' }, h('div', { class: 's' }, m.subject), h('div', { class: 'd' }, `${FOLDERS[m.folder]} · ${m.from_name || m.from_address}${m.demo_case_id ? ` · demo case: ${m.demo_case_id}` : ''} · ${linksIn(m.body).length} link(s)`)),
      h('div', { style: 'display:flex;gap:6px' },
        h('a', { class: 'btn quiet', href: `#/manage/${m.id}` }, 'Edit'),
        h('button', { class: 'btn quiet danger', onclick: () => removeMessage(m) }, 'Delete')),
    )),
  );

  const editor = editing ? renderEditor(draft, sel) : h('div', { class: 'panel', style: 'padding:24px' }, h('p', { class: 'muted' }, 'Choose a message to edit, or create a new one.'));
  app.replaceChildren(h('div', { class: 'page' }, head, h('div', { class: 'manage' }, listPanel, editor)));
}

function renderEditor(draft, existing) {
  const errorsBox = h('div', { class: 'errors', hidden: true });
  const extrasBox = h('div', { style: 'display:grid;gap:8px' });
  const f = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint));
  const inputs = {
    folder: h('select', {}, Object.entries(FOLDERS).map(([k, v]) => h('option', { value: k, selected: draft.folder === k ? 'selected' : null }, v))),
    from_name: h('input', { type: 'text', value: draft.from_name }),
    from_address: h('input', { type: 'text', value: draft.from_address }),
    subject: h('input', { type: 'text', value: draft.subject }),
    received_at: h('input', { type: 'datetime-local', value: toLocalInput(draft.received_at) }),
    demo_case_id: h('input', { type: 'text', value: draft.demo_case_id || '', list: 'demo-cases', placeholder: 'optional, e.g. main-suspicious' }),
    body: h('textarea', { spellcheck: 'true', value: draft.body }),
    body_unavailable: h('input', { type: 'checkbox', checked: draft.body_unavailable }),
  };
  const linkExtras = structuredClone(draft.link_extras || {});

  function renderExtras() {
    const links = linksIn(inputs.body.value);
    extrasBox.replaceChildren(links.length ? h('div', { class: 'field' }, h('span', {}, 'Links found in the body')) : h('small', { class: 'muted' }, 'No links in the body. Write links as [link text](https://destination.example/path).'));
    for (const l of links) {
      const x = (linkExtras[l.href] = linkExtras[l.href] || {});
      const pv = h('select', { onchange: (e) => { x.preview_path = e.target.value || undefined; } },
        h('option', { value: '' }, 'No preview'), previews.map((p) => h('option', { value: p, selected: x.preview_path === p ? 'selected' : null }, p)));
      const pf = h('textarea', { class: 'json', placeholder: '{"label": "Illustrative feature record", "values": {"URLLength": 61, ...}}', value: x.preloaded_features ? JSON.stringify(x.preloaded_features, null, 2) : '', onchange: (e) => {
        const t = e.target.value.trim();
        if (!t) { delete x.preloaded_features; return; }
        try { x.preloaded_features = JSON.parse(t); } catch { toast('Preloaded features must be valid JSON.'); }
      } });
      extrasBox.append(h('div', { class: 'linkx' },
        h('div', {}, h('b', {}, l.text), h('div', { class: 'u' }, l.href)),
        f('Static local preview (shown in the side panel for this link)', pv),
        h('details', { open: x.preloaded_features ? true : null }, h('summary', {}, 'Preloaded feature record (advanced, illustrative input for a url_and_website model)'),
          f('', pf, 'Used only in this simulation, only by a team website model whose features are all present, and always labeled as preloaded/illustrative input.')),
      ));
    }
  }
  inputs.body.addEventListener('input', () => { clearTimeout(renderExtras.t); renderExtras.t = setTimeout(renderExtras, 400); });
  renderExtras();

  async function save(e) {
    e.preventDefault();
    const links = new Set(linksIn(inputs.body.value).map((l) => l.href));
    const extras = Object.fromEntries(Object.entries(linkExtras).filter(([k, v]) => links.has(k) && (v.preview_path || v.preloaded_features)));
    const payload = {
      folder: inputs.folder.value, from_name: inputs.from_name.value, from_address: inputs.from_address.value, to: draft.to,
      subject: inputs.subject.value, received_at: new Date(inputs.received_at.value).toISOString(),
      demo_case_id: inputs.demo_case_id.value.trim() || null, body: inputs.body.value, body_unavailable: inputs.body_unavailable.checked,
      unread: existing ? existing.unread : true, link_extras: extras,
    };
    const v = validateMessageInput(payload);
    if (!v.ok) { showErrors(v.errors); return; }
    try {
      const saved = existing ? await api(`/api/messages/${existing.id}`, { method: 'PUT', body: payload }) : await api('/api/messages', { method: 'POST', body: payload });
      await loadMessages();
      toast('Saved.');
      location.hash = `#/manage/${saved.id}`;
    } catch (err) {
      showErrors((err.data && err.data.details) || [err.message]);
    }
  }
  function showErrors(list) {
    errorsBox.hidden = false;
    errorsBox.replaceChildren(h('b', {}, 'Not saved:'), h('ul', {}, list.map((x) => h('li', {}, x))));
  }

  return h('div', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', {}, existing ? 'Edit message' : 'New message'), existing && h('a', { class: 'btn quiet', href: `#/mail/${existing.folder}/${existing.id}` }, 'Open in mailbox')),
    h('form', { class: 'editor', onsubmit: save },
      errorsBox,
      h('div', { class: 'two' }, f('Folder', inputs.folder), f('Received', inputs.received_at)),
      h('div', { class: 'two' }, f('Sender name', inputs.from_name), f('Sender address', inputs.from_address, 'Use a fictional .example address.')),
      f('Subject', inputs.subject),
      f('Body', inputs.body, 'Plain text. Blank line = new paragraph. Links: [link text](https://destination.example/path).'),
      extrasBox,
      f('Demo case ID', inputs.demo_case_id, 'Optional. Lets the extension’s Demo Model find its predefined illustrative values for this message. It does not affect team models.'),
      h('datalist', { id: 'demo-cases' }, KNOWN_DEMO_CASES.map((c) => h('option', { value: c }))),
      h('label', { class: 'check' }, inputs.body_unavailable, 'Simulate a protected message (body cannot be read)'),
      h('div', { style: 'display:flex;gap:8px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save message'), h('a', { class: 'btn', href: '#/manage' }, 'Cancel')),
    ),
  );
}

async function removeMessage(m) {
  if (!confirm(`Delete “${m.subject}”? This cannot be undone (Reset restores only the seeded examples).`)) return;
  await api(`/api/messages/${m.id}`, { method: 'DELETE' });
  await loadMessages();
  toast('Message deleted.');
  location.hash = '#/manage';
  render();
}

async function resetSeeds() {
  if (!confirm('Replace all messages with the seeded examples? Messages you added will be removed.')) return;
  await api('/api/messages/reset', { method: 'POST' });
  await loadMessages();
  toast('Seeded examples restored.');
  render();
}

async function importMessages(file) {
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('That file is not valid JSON.'); return; }
  const list = Array.isArray(data) ? data : data.messages;
  try {
    const r = await api('/api/messages/import', { method: 'POST', body: { messages: list } });
    await loadMessages();
    render();
    toast(r.rejected.length ? `Imported ${r.accepted}; ${r.rejected.length} rejected: ${r.rejected[0].errors[0]}` : `Imported ${r.accepted} message(s).`);
  } catch (e) { toast(`Import failed: ${e.message}`); }
}

// ------------------------------------------------------------------ router
async function render() {
  const r = route();
  if (r.section === 'demo') {
    const main = messages.find((m) => m.demo_case_id === MAIN_CASE);
    const openId = r.a || (main && main.id);
    if (!r.a && main) { history.replaceState(null, '', `#/demo/${main.id}`); }
    renderMail({ folder: 'inbox', openId, presenter: true });
    return;
  }
  if (r.section === 'manage') { renderManage(r.a); return; }
  if (r.section === 'replay') {
    root.setAttribute('data-sim-view', 'replay');
    setTab('replay');
    replayModule = replayModule || (await import('./replay.js'));
    replayModule.renderReplay(app);
    return;
  }
  const folder = FOLDERS[r.a] ? r.a : 'inbox';
  renderMail({ folder, openId: r.b, presenter: false });
}

document.getElementById('search').addEventListener('input', (e) => {
  query = e.target.value.trim().toLowerCase();
  if (route().section === 'mail' || route().section === 'demo') render();
});
document.getElementById('demo-btn').addEventListener('click', (e) => {
  if (route().section === 'demo') { e.preventDefault(); restartDemo(); }
});
window.addEventListener('hashchange', render);
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  if (route().section === 'demo' && (e.key === 'r' || e.key === 'R') && !e.metaKey && !e.ctrlKey) restartDemo();
  if (e.key === 'Escape' && route().section === 'mail' && route().b) location.hash = `#/mail/${route().a || 'inbox'}`;
});

(async function start() {
  try {
    await loadMessages();
    previews = (await api('/api/previews')).previews;
  } catch (e) {
    app.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'banner bad' }, `Could not reach the Campus Mail server: ${e.message}. Start it with "npm start".`)));
    return;
  }
  render();
})();
