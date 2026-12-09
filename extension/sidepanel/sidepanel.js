// Side panel: the single result interface for Outlook Web and the localhost simulation.
// It renders whatever the content script in the active tab reports; it never scores anything.

const params = new URLSearchParams(location.search);
const FORCED_TAB = params.has('tabId') ? Number(params.get('tabId')) : null; // used by automated tests
const SIM_ORIGINS = ['http://localhost:4675', 'http://127.0.0.1:4675'];
const REVEAL_ALL = 99;

let tabId = null;
let tabState = null;
let settings = { enabled: true, providerMode: 'demo', stepReveal: false, largeText: false, phishermen: true, disabledModels: [], thresholdOverrides: {} };
let settingsOpen = false;
let lastReveal = REVEAL_ALL;
const iframeCache = new Map();

const $ = (id) => document.getElementById(id);

/** Tiny element builder. Strings become text nodes (never HTML). */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.setAttribute('style', v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// ---------------------------------------------------------------- labels
const CONTEXT_LABEL = { outlook_web: 'Outlook Web', localhost_sim: 'Localhost simulation' };
const MODE_LABEL = { demo: 'Demo Model (illustrative)', team: 'Team models', team_with_demo_fallback: 'Team models + Demo fallback' };
const BASIS_LABEL = {
  subject_body: 'Subject and body text read from the open message',
  url_string: 'Destination URL string (the site was not opened)',
  url_hostname: 'Host name of the destination as Python’s urlsplit reads it, lowercased, trailing dots and one leading “www.” removed; path, query and fragment are not used (the site was not opened)',
  url_features_computed: 'URL features computed from the address text (preclick-url-v1); the site was not opened',
  preloaded_feature_record: 'Preloaded feature record stored in the simulation (illustrative input, not collected from the page)',
  demo_case_lookup: 'Predefined value looked up by demo case ID',
  demo_destination_lookup: 'Predefined value looked up by demo case ID and exact destination',
};
const DEST_SOURCE_LABEL = {
  href: 'Read from the link address. Not opened.',
  safelinks_decoded: 'Decoded from the Microsoft Safe Links wrapper. Not opened.',
  originalsrc_attribute: 'Read from the link’s original-address attribute. Not opened.',
};

function stampFor(check) {
  if (check.status === 'unavailable') return h('span', { class: 'stamp off' }, 'Unavailable');
  if (check.status === 'error') return h('span', { class: 'stamp err' }, 'Error');
  if (check.source === 'live_model') return h('span', { class: 'stamp live' }, 'Live model');
  if (check.source === 'demo_fallback') return h('span', { class: 'stamp ill' }, 'Illustrative · Demo fallback');
  return h('span', { class: 'stamp ill' }, 'Illustrative · Demo Model');
}

const isIllustrative = (c) => c.source === 'demo_model' || c.source === 'demo_fallback';
const fmt = (x, c) => (typeof x === 'number' ? x.toFixed(isIllustrative(c) ? 2 : 3) : '—');

function thresholdLabel(t) {
  if (!t) return null;
  if (t.origin === 'illustrative') return 'Illustrative threshold';
  if (t.origin === 'settings') return 'Threshold set in Settings, not by the model owner';
  return `Threshold set by ${t.provided_by}`;
}

// ---------------------------------------------------------------- pieces
function rail(check) {
  const t = check.threshold;
  const pct = (x) => `${(Math.max(0, Math.min(1, x)) * 100).toFixed(2)}%`;
  return h('div', { class: `rail${t ? '' : ' no-threshold'}`, role: 'img', 'aria-label': `Score ${fmt(check.score, check)} on a 0 to 1 scale${t ? `, threshold ${fmt(t.value, check)}` : ', no threshold'}` },
    h('div', { class: 'track' }),
    t && h('div', { class: 'zone', style: `left:${pct(t.value)}` }),
    h('div', { class: 'ticks' }),
    t && h('div', { class: 'notch', style: `left:${pct(t.value)}` }),
    t && h('div', { class: `notch-label${t.value < 0.2 ? ' align-start' : t.value > 0.8 ? ' align-end' : ''}`, style: `left:${pct(t.value)}` }, `${t.origin === 'illustrative' ? 'illus. ' : t.origin === 'settings' ? 'settings ' : ''}threshold ${fmt(t.value, check)}`),
    h('div', { class: 'marker', style: `left:${pct(check.score)}` }),
    h('span', { class: 'end l' }, '0'),
    h('span', { class: 'end r' }, '1'),
  );
}

function verdict(check, task, showWarning) {
  if (!check.decision) return h('div', { class: 'verdict none' }, 'No threshold configured: score only, no warning decision');
  if (check.decision === 'meets_threshold') {
    const what = task === 'email' ? 'Phishing or spam' : 'Suspicious destination';
    return h('div', { class: 'verdict meets' }, showWarning ? `${what}: meets threshold → warning` : `${what}: at or above threshold`);
  }
  return h('div', { class: 'verdict below' }, 'Below threshold: this check alone would not warn');
}

function explanation(check, task) {
  const t = check.threshold;
  const parts = [];
  if (t) {
    const op = check.decision === 'meets_threshold' ? (t.strict ? '>' : '≥') : (t.strict ? '≤' : '<');
    const src = t.origin === 'illustrative' ? 'illustrative' : t.origin === 'settings' ? 'set in Settings, not by the model owner' : `set by ${t.provided_by}`;
    parts.push(h('p', {}, h('strong', {}, 'Decision: '), `score ${fmt(check.score, check)} ${op} threshold ${fmt(t.value, check)} (${src}).`));
  } else {
    parts.push(h('p', {}, h('strong', {}, 'Decision: '), 'none. This model has no confirmed threshold, so no warning is derived from its score.'));
  }
  const a = check.attribution;
  if (a && a.method === 'linear_contributions' && a.items.length) {
    const up = a.items.filter((i) => i.contribution > 0).slice(0, 5);
    const down = a.items.filter((i) => i.contribution < 0).slice(0, 3);
    parts.push(h('p', { style: 'margin-top:6px' }, h('strong', {}, 'Model explanation: '), 'largest exact contributions to this linear model’s logit (coefficient × feature value).'));
    const label = (i) => (i.raw_value !== null && i.raw_value !== undefined ? `${i.feature} = ${i.raw_value}` : `“${i.feature}”`);
    parts.push(h('ul', { class: 'contrib' },
      up.map((i) => h('li', {}, h('span', {}, label(i)), h('span', { class: 'up' }, `+${i.contribution.toFixed(3)} toward suspicious`))),
      down.map((i) => h('li', {}, h('span', {}, label(i)), h('span', { class: 'down' }, `${i.contribution.toFixed(3)} toward legitimate`))),
    ));
  } else {
    parts.push(h('p', { style: 'margin-top:6px' }, h('strong', {}, 'Model explanation: '), check.explanation_note || 'No model explanation is available for this score.'));
  }
  if (task === 'email' && check.status === 'scored') {
    parts.push(h('p', { style: 'margin-top:6px' }, 'Phishing or spam = class 1 in the email dataset, which groups phishing, spam and fraud. The model does not tell them apart.'));
  }
  return h('div', { class: 'explain' }, parts);
}

function checkRow(check, task, { showWarning }) {
  const m = check.model || {};
  const name = h('div', { class: 'model-name' },
    stampFor(check),
    h('b', {}, m.name || 'Model'),
    m.feature_set && m.feature_set !== 'illustrative' && h('span', { class: 'chip' }, m.feature_set),
    m.family && h('span', { class: 'chip' }, m.family === 'pytorch' ? 'PyTorch' : 'classical ML'),
    m.is_fixture && h('span', { class: 'chip' }, 'test fixture'),
  );
  if (check.status !== 'scored') {
    return h('div', { class: 'model-row' }, name,
      h('div', { class: 'unavail', style: 'margin-top:8px' }, h('div', {}, h('b', {}, check.status === 'error' ? 'Check failed' : 'Check unavailable'), check.text || 'No reason given.')));
  }
  const warnStyle = check.warning && showWarning;
  const meta = h('dl', { class: 'meta' },
    h('dt', {}, 'Input'), h('dd', {}, BASIS_LABEL[check.input_basis] || check.input_basis, check.record_label ? ` — ${check.record_label}` : '', check.model_input !== undefined ? h('div', { class: 'mc-model-input' }, 'Model read: ', h('code', {}, check.model_input || '(empty)')) : null),
    h('dt', {}, 'Score'), h('dd', {}, isIllustrative(check) ? 'Illustrative value, not model output. 0–1, higher = more suspicious.' : `0–1, higher = more suspicious. ${check.calibrated ? 'Calibration confirmed by owner.' : 'Not a calibrated probability.'}`),
    h('dt', {}, 'Threshold'), h('dd', {}, check.threshold ? `${fmt(check.threshold.value, check)} (${thresholdLabel(check.threshold)})` : 'None configured'),
    check.source === 'live_model' && check.parity && [h('dt', {}, 'Verified'), h('dd', {}, `${check.parity.checked} parity examples reproduced the Python scores`)],
    check.source === 'demo_fallback' && [h('dt', {}, 'Fallback'), h('dd', {}, `Team model unavailable: ${check.fallback_reason}`)],
  );
  return h('div', { class: `model-row${warnStyle ? ' warns-row' : ''}` },
    name,
    h('div', { class: 'reading' }, h('div', { class: 'score' }, fmt(check.score, check))),
    verdict(check, task, showWarning),
    rail(check),
    meta,
    explanation(check, task),
  );
}

function previewFor(item) {
  if (!item.preview_path || tabState.context !== 'localhost_sim' || !SIM_ORIGINS.includes(tabState.origin)) return null;
  const htmlSrc = tabState.origin + item.preview_path;
  const pngSrc = htmlSrc.replace(/\.html$/, '.png');
  let still = iframeCache.get(pngSrc);
  if (!still) {
    // A still snapshot of the static local page (rendered by tools/render-previews.mjs). If it is
    // missing, fall back to the page itself in a fully sandboxed frame: no scripts, forms or navigation.
    still = h('img', { src: pngSrc, alt: 'Static local preview of the fictional destination page', referrerpolicy: 'no-referrer' });
    still.addEventListener('error', () => {
      const frame = h('iframe', { src: htmlSrc, sandbox: '', title: 'Static local preview of the fictional destination', referrerpolicy: 'no-referrer' });
      still.replaceWith(frame);
      iframeCache.set(pngSrc, frame);
    }, { once: true });
    iframeCache.set(pngSrc, still);
  }
  return h('div', { class: 'preview' },
    h('div', { class: 'preview-cap' }, h('span', {}, 'Static local preview of the fictional destination. The real link was not opened.'), h('span', { class: 'stamp ill' }, 'Illustrative')),
    still,
  );
}

function section(title, sub, body, { warns, animate } = {}) {
  return h('section', { class: `check${warns ? ' warns' : ''}${animate ? ' reveal-in' : ''}`, 'aria-label': title },
    h('header', {}, h('div', {}, h('h2', {}, title), sub && h('div', { class: 'dest-src', style: 'margin:2px 0 0' }, sub))),
    body);
}

function held(label) {
  return h('div', { class: 'held' }, h('b', {}, label), h('span', {}, 'Hidden — press Next'));
}

// ---------------------------------------------------------------- views
function statusView(title, text, extra) {
  return h('div', { class: 'status' }, h('h1', {}, title), h('p', {}, text), extra || null);
}

function renderDone(view) {
  const r = tabState.result;
  const reveal = tabState.reveal;
  const stepped = reveal < REVEAL_ALL;
  const grew = (step) => stepped && reveal === step && lastReveal < step;
  const m = tabState.message || {};

  const allChecks = [...(r.email.checks || []), ...((r.destinations.items || []).flatMap((i) => i.checks))];
  const illustrative = allChecks.some(isIllustrative);
  const fallbacks = allChecks.filter((c) => c.source === 'demo_fallback');

  view.append(h('section', { class: 'msg' },
    h('div', { class: 'eyebrow' }, `Open message · ${CONTEXT_LABEL[tabState.context]}`),
    h('h1', { class: 'subject' }, m.subject || '(no subject found)'),
    (m.sender && (m.sender.name || m.sender.address)) && h('div', { class: 'from' }, [m.sender.name, m.sender.address && `<${m.sender.address}>`].filter(Boolean).join(' ')),
    (m.input_issues || []).includes('multiple_messages_visible') && h('div', { class: 'issues' }, 'Several messages are expanded in this conversation; the first visible one was analyzed.'),
    (m.input_issues || []).includes('mail_system_banner_removed') && h('div', { class: 'issues' }, 'Notices added by the mail system, not the sender (the “CAUTION” banner, Outlook’s “you don’t often get email from” tip), were left out of the analysis.'),
  ));

  if (illustrative && (!stepped || reveal >= 1)) {
    view.append(h('div', { class: 'notice' }, h('b', {}, 'Illustrative values. '),
      fallbacks.length
        ? 'Scripted fallback in use: a team model is unavailable, so the Demo Model’s predefined value is shown where marked. These are not predictions.'
        : 'These come from the Demo Model’s predefined table for this scenario. They are not predictions and not team results.'));
  }

  if (stepped && reveal === 0) {
    const firstLink = (r.destinations.items || [])[0];
    view.append(h('div', { class: 'question reveal-in' },
      h('div', { class: 'q' }, firstLink ? 'Would you open the link?' : 'Would you trust this message?'),
      h('div', { class: 'q-sub' }, 'Analysis has finished. Results are hidden until you reveal them.'),
      firstLink && h('div', { class: 'q-link' }, `“${firstLink.text || 'link'}” → ${firstLink.destination}`),
    ));
  }

  // Email check
  if (stepped && reveal < 1) view.append(held('Email check'));
  else {
    const e = r.email;
    const body = e.status === 'unavailable'
      ? h('div', { class: 'unavail' }, h('div', {}, h('b', {}, 'Email check unavailable'), e.text))
      : e.checks.map((c) => checkRow(c, 'email', { showWarning: !stepped || reveal >= 3 }));
    const warns = (e.checks || []).some((c) => c.warning) && (!stepped || reveal >= 3);
    view.append(section('Email check', 'Subject + body → email model', body, { warns, animate: grew(1) }));
  }

  // Destination check
  if (stepped && reveal < 2) view.append(held('Destination check'));
  else {
    const d = r.destinations;
    let body;
    if (d.status === 'no_destination') body = h('div', { class: 'empty-note' }, 'No destination to analyze');
    else if (d.status === 'unavailable') body = h('div', { class: 'unavail' }, h('div', {}, h('b', {}, 'Destination check unavailable'), d.text));
    else {
      body = d.items.map((item) => {
        let host = item.destination;
        let rest = '';
        try { const u = new URL(item.destination); host = u.host; rest = item.destination.slice(item.destination.indexOf(u.host) + u.host.length); } catch (_) { /* show raw */ }
        return h('div', { class: 'dest' },
          item.text && h('div', { class: 'dest-text' }, `Link text: “${item.text}”`),
          h('div', { class: 'dest-url' }, h('span', { class: 'host' }, host), rest),
          h('div', { class: 'dest-src' }, DEST_SOURCE_LABEL[item.destination_source] || 'Not opened.'),
          item.checks.map((c) => checkRow(c, 'website', { showWarning: !stepped || reveal >= 3 })),
          previewFor(item),
        );
      });
      if (d.truncated) body.push(h('p', { class: 'dest-src' }, `${d.truncated} more link(s) not analyzed.`));
    }
    const skipped = (d.skipped || []).length ? h('p', { class: 'dest-src', style: 'margin-top:8px' }, `${d.skipped.length} non-web link(s) skipped (e.g. email addresses).`) : null;
    const warns = (d.items || []).some((i) => i.checks.some((c) => c.warning)) && (!stepped || reveal >= 3);
    view.append(section('Destination check', 'Link destination → URL/website model · never opened', [body, skipped], { warns, animate: grew(2) }));
  }

  if (stepped && reveal === 3 && r.any_warning) {
    view.append(h('div', { class: 'notice reveal-in', style: 'background:var(--signal);color:#fff' }, h('b', {}, 'Warning shown beside the link '), 'in the open message.'));
  }

  // Comparison
  if (r.comparison && (!stepped || reveal >= 4)) {
    const c = r.comparison;
    let lede;
    if (c.disagree && c.destination_warns) lede = 'The checks disagree. The email check alone would have let this message through; the destination check warns.';
    else if (c.disagree) lede = 'The checks disagree. The email check warns; the destination check does not.';
    else if (c.email_warns) lede = 'Both checks warn.';
    else lede = 'Neither check meets its threshold.';
    view.append(h('section', { class: `compare${c.disagree ? ' disagree' : ''}${grew(4) ? ' reveal-in' : ''}` },
      h('h2', {}, 'How the two checks compare'),
      h('div', { class: 'gates' },
        h('div', { class: `gate${c.email_warns ? ' warn' : ''}` }, h('div', { class: 'g-k' }, 'Email check'), h('div', { class: 'g-v' }, c.email_warns ? 'Warns' : 'Would pass')),
        h('div', { class: `gate${c.destination_warns ? ' warn' : ''}` }, h('div', { class: 'g-k' }, 'Destination check'), h('div', { class: 'g-v' }, c.destination_warns ? 'Warns' : 'Would pass')),
      ),
      h('p', { class: 'lede' }, lede),
      h('p', { class: 'fine' }, 'Two separate scores from two separately evaluated models, each against its own threshold. They are not combined into one risk score, and this prototype has not measured how well they work together.'),
    ));
  } else if (stepped && reveal >= 4 && !r.comparison) {
    view.append(h('div', { class: 'held' }, h('b', {}, 'Comparison'), h('span', {}, 'Needs a decision from both checks')));
  }

  view.append(h('div', { class: 'actions' },
    h('button', { class: 'btn ghost', id: 'reanalyze', onclick: reanalyze }, 'Reanalyze'),
    r.any_warning && (!stepped || reveal >= 3) && h('button', { class: 'btn ghost', id: 'phishermen', onclick: replayPhishermen, title: 'Play the phishermen animation in the mailbox tab again' }, 'Replay phishermen'),
    h('span', { class: 'when' }, `Analyzed ${new Date(r.analyzed_at).toLocaleTimeString()} · locally · nothing stored`),
  ));
}

function render() {
  document.documentElement.classList.toggle('large', !!settings.largeText);
  $('enabled').checked = settings.enabled;
  $('enabled-label').textContent = settings.enabled ? 'On' : 'Off';

  // Context strip
  const ctx = $('context');
  ctx.replaceChildren();
  const src = tabState && tabState.context ? CONTEXT_LABEL[tabState.context] : 'Unsupported page';
  ctx.append(
    h('span', {}, h('span', { class: 'k' }, 'Source '), h('span', { class: 'v' }, src)),
    h('span', {}, h('span', { class: 'k' }, 'Provider '), h('span', { class: 'v' }, MODE_LABEL[settings.providerMode] || settings.providerMode)),
  );

  const view = $('view');
  view.replaceChildren();
  $('view').hidden = settingsOpen;
  $('settings').hidden = !settingsOpen;
  $('settings-btn').setAttribute('aria-expanded', String(settingsOpen));

  const s = tabState ? tabState.status : 'starting';
  const presenterVisible = !settingsOpen && s === 'done' && tabState.stepReveal;
  $('presenter').hidden = !presenterVisible;

  if (settingsOpen) { renderSettings(); return; }

  if (!tabState || s === 'not_supported_page' || s === 'no_tab') {
    view.append(statusView('This page is not supported',
      'Pre-Click Check only reads messages on these pages:',
      h('ul', {}, h('li', {}, 'Outlook Web: outlook.office.com, outlook.office365.com, outlook.cloud.microsoft'), h('li', {}, 'The local simulation: http://localhost:4675'))));
    view.append(h('p', { class: 'dest-src' }, 'If you just installed or reloaded the extension, reload the mailbox tab once.'));
  } else if (s === 'starting') {
    view.append(statusView('Starting…', 'Connecting to the page.'));
  } else if (s === 'disabled') {
    view.append(statusView('Analysis is off', 'Turn the switch on to analyze the message you open. While off, no message is read.'));
  } else if (s === 'unsupported') {
    view.append(statusView('Nothing to analyze on this view', tabState.reason || 'This view is not supported.'));
  } else if (s === 'no_message') {
    view.append(statusView('No message open', tabState.reason || 'Open a message to analyze it.'));
  } else if (s === 'loading') {
    const st = statusView('Analyzing the open message…', 'Running the email and destination checks locally. Links are not opened.');
    st.classList.add('loading');
    st.append(h('div', { class: 'bar-anim', role: 'progressbar', 'aria-label': 'Analysis in progress' }));
    view.append(st, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
  } else if (s === 'error') {
    view.append(statusView('Analysis failed', tabState.reason || 'Something went wrong.', tabState.error && h('div', { class: 'code' }, tabState.error)));
    view.append(h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: reanalyze }, 'Try again')));
  } else if (s === 'done' && tabState.result) {
    renderDone(view);
  }

  if (presenterVisible) renderPresenter();
  const target = view.querySelector('.reveal-in');
  if (target && tabState && tabState.reveal < REVEAL_ALL && tabState.reveal !== lastReveal) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => target.scrollIntoView({ block: tabState.reveal === 0 ? 'end' : 'start', behavior: reduce ? 'auto' : 'smooth' }));
  }
  lastReveal = tabState ? tabState.reveal : REVEAL_ALL;
}

const STEP_TEXT = [
  ['Ask the audience', 'Reveal email score'],
  ['Email score shown', 'Reveal destination score'],
  ['Destination score shown', 'Show warning beside link'],
  ['Warning shown', 'Compare the checks'],
  ['Everything revealed', 'Done'],
];
function renderPresenter() {
  const step = Math.min(tabState.reveal, 4);
  const [now, next] = STEP_TEXT[step];
  $('presenter-step').replaceChildren(h('b', {}, `Step ${step + 1}/5 `), now);
  $('rv-next').textContent = next;
  $('rv-next').disabled = step >= 4;
  $('rv-prev').disabled = step <= 0;
}

// ---------------------------------------------------------------- settings
async function renderSettings() {
  const root = $('settings');
  root.replaceChildren();
  const radio = (value, title, desc) => h('label', { class: 'opt' },
    h('input', { type: 'radio', name: 'mode', value, checked: settings.providerMode === value, onchange: () => save({ providerMode: value }) }),
    h('span', {}, h('div', { class: 'o-t' }, title), h('div', { class: 'o-d' }, desc)));
  const toggle = (key, title, desc) => h('label', { class: 'opt' },
    h('input', { type: 'checkbox', checked: !!settings[key], onchange: (e) => save({ [key]: e.target.checked }) }),
    h('span', {}, h('div', { class: 'o-t' }, title), h('div', { class: 'o-d' }, desc)));

  root.append(h('div', {}, h('h2', {}, 'Scores come from'),
    radio('demo', 'Demo Model (illustrative)', 'Predefined values for the demo scenarios and test cases only. Labeled Illustrative everywhere. Use before the team’s models are ready.'),
    radio('team', 'Team models only', 'Installed, parity-verified model packages. If a model or input is missing, the check says so. No substitute values.'),
    radio('team_with_demo_fallback', 'Team models, with Demo fallback', 'Like Team models, but where a team model is missing the Demo Model’s predefined value is shown, marked “Demo fallback”.'),
  ));

  const modelsBox = h('div', { class: 'models' }, h('p', { class: 'dest-src' }, 'Loading installed model packages…'));
  root.append(h('div', {}, h('h2', {}, 'Installed team model packages'), modelsBox,
    h('div', { class: 'actions', style: 'margin-top:8px' }, h('button', { class: 'btn ghost', onclick: () => loadModels(modelsBox, true) }, 'Reload packages'))));
  loadModels(modelsBox, false);

  root.append(h('div', {}, h('h2', {}, 'Presentation'),
    toggle('stepReveal', 'Step-by-step reveal', 'Hold results after analysis and reveal them one step at a time: question → email score → destination score → warning → comparison.'),
    toggle('largeText', 'Large text', 'Bigger type for projectors.'),
    toggle('phishermen', 'Phishermen animation', 'When a check warns, the team’s phishermen take over the mailbox tab for about five seconds (click or Esc to skip). Shown once per message, at the warning step in step-by-step reveal.'),
    h('p', { class: 'dest-src', style: 'padding:0 12px' }, 'Shortcuts: ', h('span', { class: 'kbd' }, 'Alt+Shift+N'), ' next step, ', h('span', { class: 'kbd' }, 'Alt+Shift+R'), ' reset (work from the page too). In this panel: ', h('span', { class: 'kbd' }, '→'), ' / ', h('span', { class: 'kbd' }, '←'), '.'),
  ));

  root.append(h('div', {}, h('h2', {}, 'Privacy'), h('ul', { class: 'privacy' },
    h('li', {}, 'Only the message open in the active tab is read, and only while analysis is on.'),
    h('li', {}, 'Message text and link destinations are kept in memory for the open message only. Nothing is written to storage or sent off this computer.'),
    h('li', {}, 'Links are never opened, followed or fetched. Safe Links addresses are decoded locally.'),
    h('li', {}, 'Stored settings: on/off, provider choice, presentation options, disabled models, warning thresholds set here.'),
  )));

  const diagOut = h('pre', { class: 'diag', hidden: true });
  root.append(h('div', {}, h('h2', {}, 'Outlook page diagnostics'),
    h('p', { class: 'dest-src' }, 'With a message open in Outlook Web, this reports which page-structure selectors matched: counts and attribute names only, no message text or addresses.'),
    h('div', { class: 'actions', style: 'margin-top:8px' },
      h('button', { class: 'btn ghost', onclick: () => runDiagnostics(diagOut) }, 'Run diagnostics on this tab'),
      h('button', { class: 'btn ghost', onclick: () => navigator.clipboard.writeText(diagOut.textContent || '') }, 'Copy report')),
    diagOut));
}

async function loadModels(box, reload) {
  let resp;
  try { resp = await chrome.runtime.sendMessage({ target: 'background', type: reload ? 'reloadModels' : 'listModels' }); } catch (e) { resp = { ok: false, error: String(e) }; }
  box.replaceChildren();
  if (!resp || !resp.ok) { box.append(h('p', { class: 'mc-status bad' }, `Could not load packages: ${resp && resp.error}`)); return; }
  if (!resp.models.length) {
    box.append(h('div', { class: 'unavail' }, h('div', {}, h('b', {}, 'No team model packages installed'), 'Add packages to extension/models/ and list them in models/index.json (see README, “Install a team model”), then reload the extension.')));
    return;
  }
  const disabled = new Set(settings.disabledModels || []);
  for (const m of resp.models) {
    const s = m.summary;
    const ok = m.status === 'ready';
    box.append(h('div', { class: 'model-card' },
      h('div', { class: 'mc-top' },
        h('span', { class: 'mc-name' }, s.name || s.package_id),
        h('span', { class: ok ? 'stamp live' : 'stamp off' }, ok ? 'Ready' : m.status.replace('_', ' '))),
      h('div', { class: 'model-name', style: 'margin-top:6px' },
        h('span', { class: 'chip' }, s.task || '?'), s.feature_set && h('span', { class: 'chip' }, s.feature_set), s.family && h('span', { class: 'chip' }, s.family), s.runtime && h('span', { class: 'chip' }, s.runtime), s.is_fixture && h('span', { class: 'chip' }, 'test fixture')),
      h('div', { class: `mc-status${ok ? '' : ' bad'}` }, m.statusText),
      ok && h('div', { class: 'mc-status' }, s.threshold ? `Owner’s threshold: ${s.threshold.value} (set by ${s.threshold.provided_by})` : 'The model owner set no threshold.'),
      ok && thresholdControl(s),
      (m.notices || []).map((n) => h('div', { class: 'mc-status' }, n)),
      s.notes && h('details', { class: 'mc-notes' }, h('summary', {}, 'Notes from the package'), h('p', {}, s.notes)),
      h('label', { class: 'opt', style: 'padding:6px 0 0' },
        h('input', { type: 'checkbox', checked: !disabled.has(s.package_id), onchange: (e) => {
          const set = new Set(settings.disabledModels || []);
          if (e.target.checked) set.delete(s.package_id); else set.add(s.package_id);
          save({ disabledModels: [...set] });
        } }),
        h('span', { class: 'o-d' }, 'Use this model')),
    ));
  }
}

/**
 * Warning threshold for one team model, chosen by the presenter. Never pre-filled: an empty field
 * means no threshold (scores only). Labeled everywhere as set in Settings, not by the model owner.
 */
function thresholdControl(s) {
  const id = s.package_id;
  const current = () => {
    const v = (settings.thresholdOverrides || {})[id];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const cur = current();
  const err = h('div', { class: 'mc-status bad', hidden: true });
  const num = h('input', { type: 'number', class: 'th-num', min: '0', max: '1', step: '0.01', placeholder: 'none', value: cur === null ? '' : String(cur), 'aria-label': `Warning threshold for ${s.name || id}` });
  const range = h('input', { type: 'range', class: 'th-range', min: '0', max: '1', step: '0.01', value: String(cur === null ? 0 : cur), hidden: cur === null, 'aria-label': `Warning threshold slider for ${s.name || id}` });
  const clear = h('button', { class: 'btn ghost th-clear', hidden: cur === null, onclick: () => commit(null) }, 'Clear');

  async function commit(v) {
    const next = { ...(settings.thresholdOverrides || {}) };
    if (v === null) delete next[id]; else next[id] = v;
    settings.thresholdOverrides = next;
    await chrome.storage.local.set({ thresholdOverrides: next });
    num.value = v === null ? '' : String(v);
    range.value = String(v === null ? 0 : v);
    range.hidden = v === null;
    clear.hidden = v === null;
  }
  num.addEventListener('change', () => {
    const raw = num.value.trim();
    if (raw === '') { err.hidden = true; commit(null); return; }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > 1) { err.textContent = 'Enter a number from 0 to 1, or leave it empty for no threshold.'; err.hidden = false; return; }
    err.hidden = true;
    commit(Math.round(v * 1000) / 1000);
  });
  range.addEventListener('input', () => { num.value = range.value; });
  range.addEventListener('change', () => commit(Number(range.value)));

  return h('div', { class: 'th-box' },
    h('label', { class: 'th-row' }, h('span', { class: 'th-label' }, 'Warning threshold'), num, clear),
    range,
    err,
    h('div', { class: 'mc-status' }, 'Your choice for this demo. Shown as “set in Settings, not by the model owner”. Empty = no threshold, scores only. Scores are not calibrated, so 0.5 has no special meaning.'));
}

async function runDiagnostics(out) {
  out.hidden = false;
  out.textContent = 'Running…';
  try {
    const id = await currentTabId();
    const r = await chrome.tabs.sendMessage(id, { type: 'diagnostics' });
    out.textContent = r && r.ok ? JSON.stringify(r.report, null, 2) : (r && r.error) || 'No report.';
  } catch (e) {
    out.textContent = 'The active tab is not a supported Outlook Web page (or needs a reload).';
  }
}

// ---------------------------------------------------------------- wiring
async function currentTabId() {
  if (FORCED_TAB !== null) return FORCED_TAB;
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t ? t.id : null;
}

async function refresh() {
  tabId = await currentTabId();
  if (tabId === null || tabId === undefined) { tabState = { status: 'no_tab' }; render(); return; }
  try {
    tabState = await chrome.tabs.sendMessage(tabId, { type: 'getState' });
    if (!tabState) tabState = { status: 'not_supported_page' };
  } catch (_) {
    tabState = { status: 'not_supported_page' };
  }
  lastReveal = tabState.reveal;
  render();
}

async function reanalyze() {
  if (tabId !== null) chrome.tabs.sendMessage(tabId, { type: 'reanalyze' }).catch(() => {});
}
function replayPhishermen() {
  if (tabId !== null) chrome.tabs.sendMessage(tabId, { type: 'phishermen' }).catch(() => {});
}
function reveal(action) {
  if (tabId !== null) chrome.tabs.sendMessage(tabId, { type: 'reveal', action }).catch(() => {});
}
async function save(patch) {
  Object.assign(settings, patch);
  await chrome.storage.local.set(patch);
  render();
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'tabState' && sender.tab && sender.tab.id === tabId) {
    tabState = msg.state;
    render();
  }
});
chrome.tabs.onActivated.addListener(() => { if (FORCED_TAB === null) refresh(); });
chrome.tabs.onUpdated.addListener((id, info) => { if (id === tabId && info.status === 'complete') refresh(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const [k, v] of Object.entries(changes)) settings[k] = v.newValue;
  render();
});

$('enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }));
$('settings-btn').addEventListener('click', () => { settingsOpen = !settingsOpen; render(); });
$('rv-next').addEventListener('click', () => reveal('next'));
$('rv-prev').addEventListener('click', () => reveal('prev'));
$('rv-reset').addEventListener('click', () => reveal('reset'));
document.addEventListener('keydown', (e) => {
  if ($('presenter').hidden || e.target.closest('input, textarea')) return;
  if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); reveal('next'); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); reveal('prev'); }
  else if (e.key === 'r' || e.key === 'R') reveal('reset');
});

chrome.storage.local.get(settings).then((s) => { settings = { ...settings, ...s }; refresh(); });
