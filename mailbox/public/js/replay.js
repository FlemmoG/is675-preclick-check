// "Imported model predictions": replays held-out test predictions the team already produced.
// Separate from the live extension analysis. Displays imported values only; computes no
// performance metrics and never matches email records to website records.

import { h, svg, toast, api, ICONS } from './dom.js';
import { validatePredictionCsv, validateMetricsCsv, buildIndex, decisionFor, outcomeFor, splitKey } from './replay-core.js';

let db = { files: [], pins: [], metrics: [] };
let index = null;
let loaded = false;
let pending = []; // [{ filename, csv, report, is_sample, scope }]
const UI_KEY = 'campus-mail-replay-ui';
const ui = Object.assign({ tab: 'cases', task: 'email', split: null, caseId: null, search: '', filters: {}, revealed: {} }, safeParse(localStorage.getItem(UI_KEY)));
ui.revealed = {}; // labels are hidden again whenever the view is reopened
let host = null;

function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function saveUi() { localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, task: ui.task, split: ui.split, caseId: ui.caseId, filters: ui.filters })); }

const TASK_LABEL = { email: 'Email', website: 'Website' };
const SCOPE_LABEL = { selected_cases: 'Selected cases', full_test_set: 'Full test set' };
const classText = (task, v) => (v === 1 ? (task === 'email' ? 'Phishing or spam (1)' : 'Suspicious website (1)') : 'Legitimate (0)');
const OUTCOME_TEXT = { TP: 'Correct: suspicious sample flagged', TN: 'Correct: legitimate sample passed', FP: 'False positive (false alarm)', FN: 'False negative (missed detection)' };

async function reload() {
  db = await api('/api/replay');
  db.pins = db.pins || [];
  db.metrics = db.metrics || [];
  index = buildIndex(db.files);
  loaded = true;
}

export async function renderReplay(el) {
  host = el;
  if (!loaded) {
    el.replaceChildren(h('div', { class: 'page' }, h('p', { class: 'muted' }, 'Loading imported predictions…')));
    try { await reload(); } catch (e) { el.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'banner bad' }, `Could not load imports: ${e.message}`))); return; }
  }
  draw();
}

function draw() {
  if (!host || document.documentElement.getAttribute('data-sim-view') !== 'replay') return;
  const main = h('div', { class: 'rp-main' },
    h('div', { class: 'rp-title' },
      h('h1', {}, 'Imported model predictions', h('span', { class: 'stamp replayed' }, 'Imported replay')),
      h('p', {}, 'Replays predictions the team already produced on held-out test data. Separate from live analysis: the extension does not run here, and nothing on this page is a new prediction. Email and website results come from separate, unpaired datasets and are never matched or combined.')),
    h('div', { class: 'subtabs', role: 'tablist' },
      tabBtn('cases', 'Case browser'), tabBtn('summary', 'Summary'), tabBtn('reports', `Import reports${pending.length ? ` (${pending.length} to review)` : ''}`), tabBtn('metrics', 'Reported metrics')),
    h('div', { class: 'rp-body' }, ui.tab === 'summary' ? summaryView() : ui.tab === 'reports' ? reportsView() : ui.tab === 'metrics' ? metricsView() : casesView()),
  );
  host.replaceChildren(h('div', { class: 'replay' }, sideView(), main));
}

function tabBtn(id, label) {
  return h('button', { role: 'tab', 'aria-selected': String(ui.tab === id), onclick: () => { ui.tab = id; saveUi(); draw(); } }, label);
}

// ---------------------------------------------------------------- side: imports
function sideView() {
  const fileInput = h('input', { type: 'file', accept: '.csv,text/csv', multiple: true, hidden: true, onchange: (e) => stageFiles([...e.target.files]) });
  const drop = h('div', { class: 'drop', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); stageFiles([...e.dataTransfer.files]); } },
    h('h2', {}, 'Import prediction CSVs'),
    h('p', { class: 'muted' }, 'One row per model prediction per held-out test sample. You will see every rejected row before anything is added.'),
    h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' },
      h('button', { class: 'btn primary', onclick: () => fileInput.click() }, 'Choose CSV files'),
      h('a', { class: 'btn', href: '/templates/predictions_template.csv', download: 'predictions_template.csv' }, 'Template')),
    fileInput,
  );
  const sampleBtn = h('button', { class: 'btn', onclick: loadSample }, 'Load Sample data');
  const files = db.files.length
    ? db.files.map((f) => h('div', { class: `filecard${f.is_sample ? ' sample' : ''}` },
      h('div', { class: 'fn' }, f.filename),
      h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, f.is_sample && h('span', { class: 'stamp sample' }, 'Sample data'), h('span', { class: 'stamp scope' }, SCOPE_LABEL[f.scope])),
      h('div', { class: 'fm' }, `${f.rows.length} rows accepted · ${f.report.rejected.length} rejected · ${f.report.warnings.length} warnings`),
      h('div', { class: 'fm' }, `Imported ${new Date(f.imported_at).toLocaleString('en-US')}`),
      h('div', { class: 'fa' },
        h('button', { class: 'btn', onclick: () => { ui.tab = 'reports'; ui.reportFor = f.id; draw(); } }, 'View report'),
        h('button', { class: 'btn danger', onclick: () => removeFile(f) }, 'Remove')),
    ))
    : [h('p', { class: 'muted' }, 'No prediction files loaded yet.')];
  return h('aside', { class: 'rp-side' }, drop,
    h('div', { style: 'display:grid;gap:8px' }, h('h2', {}, 'Sample data'), h('p', { class: 'muted' }, 'A small synthetic file for trying the workflow. Always marked “Sample data”; not team results.'), sampleBtn),
    h('div', { style: 'display:grid;gap:8px' }, h('h2', {}, `Loaded files (${db.files.length})`), files));
}

async function stageFiles(list) {
  const existing = db.files.flatMap((f) => f.rows);
  for (const file of list) {
    const csv = await file.text();
    const report = validatePredictionCsv(csv, { filename: file.name, existingRows: existing });
    pending.push({ filename: file.name, csv, report, is_sample: false, scope: 'selected_cases' });
  }
  ui.tab = 'reports';
  ui.reportFor = null;
  draw();
}

async function loadSample() {
  const r = await fetch('/templates/sample_predictions.csv');
  const csv = await r.text();
  const filename = 'Sample data — sample_predictions.csv';
  const report = validatePredictionCsv(csv, { filename, existingRows: db.files.flatMap((f) => f.rows) });
  pending.push({ filename, csv, report, is_sample: true, scope: 'selected_cases' });
  ui.tab = 'reports';
  ui.reportFor = null;
  draw();
}

async function commit(p) {
  try {
    await api('/api/replay/files', { method: 'POST', body: { filename: p.filename, csv: p.csv, scope: p.scope, is_sample: p.is_sample } });
    pending = pending.filter((x) => x !== p);
    await reload();
    toast(`Added ${p.report.accepted.length} rows from ${p.filename}.`);
    // Revalidate the remaining staged files against what is now loaded.
    const existing = db.files.flatMap((f) => f.rows);
    pending = pending.map((x) => ({ ...x, report: validatePredictionCsv(x.csv, { filename: x.filename, existingRows: existing }) }));
  } catch (e) {
    toast(`Not added: ${e.message}. Previously loaded results are unchanged.`);
  }
  draw();
}

async function removeFile(f) {
  if (!confirm(`Remove ${f.filename} and its ${f.rows.length} rows? Pins on cases that no longer exist are removed too.`)) return;
  await api(`/api/replay/files/${f.id}`, { method: 'DELETE' });
  await reload();
  draw();
}

// ---------------------------------------------------------------- reports
function reportCard(r, { pendingItem, saved } = {}) {
  const fatal = r.fatal && r.fatal.length;
  const acceptedCount = r.accepted ? r.accepted.length : r.accepted_count;
  const card = h('section', { class: `report${fatal ? ' fatal' : ''}` },
    h('div', { style: 'display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center' },
      h('h2', {}, r.filename),
      h('div', { style: 'display:flex;gap:6px' }, (pendingItem?.is_sample || saved?.is_sample) && h('span', { class: 'stamp sample' }, 'Sample data'), saved ? h('span', { class: 'stamp scope' }, 'Loaded') : h('span', { class: 'stamp scope' }, 'Not yet added'))),
  );
  if (fatal) {
    card.append(h('div', { class: 'banner bad' }, h('b', {}, 'File rejected. Nothing was added; previously loaded results are unchanged.'), h('ul', {}, r.fatal.map((x) => h('li', {}, x)))));
  } else {
    card.append(h('div', { class: 'tally' },
      h('div', {}, h('b', {}, r.summary?.rows_in_file ?? '—'), h('span', {}, 'rows in file')),
      h('div', {}, h('b', {}, acceptedCount), h('span', {}, 'accepted')),
      h('div', { class: r.rejected.length ? 'bad' : '' }, h('b', {}, r.rejected.length), h('span', {}, 'rejected')),
      h('div', {}, h('b', {}, r.warnings.length), h('span', {}, 'warnings')),
      h('div', { class: r.label_inconsistencies.length ? 'bad' : '' }, h('b', {}, r.label_inconsistencies.length), h('span', {}, 'label conflicts')),
    ));
    if (r.rejected.length) {
      card.append(h('h3', { style: 'font-size:.93rem' }, 'Rejected rows (not added)'), h('table', { class: 't' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Line'), h('th', {}, 'Sample'), h('th', {}, 'Model'), h('th', {}, 'Why, and how to fix'))),
        h('tbody', {}, r.rejected.slice(0, 200).map((x) => h('tr', {}, h('td', { class: 'num' }, x.line), h('td', { class: 'mono' }, x.sample_id || '—'), h('td', {}, x.model_name || '—'), h('td', {}, x.reasons.join(' ')))))));
      if (r.rejected.length > 200) card.append(h('p', { class: 'muted' }, `${r.rejected.length - 200} more rejected rows not shown.`));
    }
    if (r.label_inconsistencies.length) {
      card.append(h('h3', { style: 'font-size:.93rem' }, 'True-label conflicts (comparison disabled for these samples until resolved)'),
        h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Sample'), h('th', {}, 'Rows that disagree'))),
          h('tbody', {}, r.label_inconsistencies.map((x) => h('tr', {}, h('td', { class: 'mono' }, x.sample_id), h('td', {}, x.rows.map((y) => `${y.source_file} line ${y.line} (${y.model_name}): ${y.true_label}`).join('; ')))))),
        h('p', { class: 'muted' }, 'Fix: check that both teammates used the same label encoding (0 = legitimate, 1 = suspicious) and the same sample IDs, then re-export.'));
    }
    if (r.warnings.length) {
      card.append(h('details', {}, h('summary', {}, `${r.warnings.length} warning(s)`), h('ul', {}, r.warnings.slice(0, 200).map((w) => h('li', {}, w.line ? `Line ${w.line}: ${w.message}` : w.message)))));
    }
  }
  if (pendingItem) {
    const scope = h('select', { onchange: (e) => { pendingItem.scope = e.target.value; } },
      h('option', { value: 'selected_cases' }, 'Selected cases (a shortlist)'), h('option', { value: 'full_test_set' }, 'Full held-out test set'));
    scope.value = pendingItem.scope;
    card.append(h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
      !fatal && acceptedCount > 0 && h('label', { class: 'field', style: 'grid-auto-flow:column;align-items:center;gap:8px' }, h('span', {}, 'This file contains'), scope),
      !fatal && acceptedCount > 0 && h('button', { class: 'btn primary', onclick: () => commit(pendingItem) }, `Add ${acceptedCount} accepted row${acceptedCount === 1 ? '' : 's'}`),
      h('button', { class: 'btn', onclick: () => { pending = pending.filter((x) => x !== pendingItem); draw(); } }, fatal || !acceptedCount ? 'Dismiss' : 'Discard file')));
  }
  return card;
}

function reportsView() {
  const out = [];
  if (pending.length) out.push(h('p', { class: 'muted', style: 'margin-bottom:12px' }, 'Review before relying on a file in the presentation. Accepted rows are added only when you click Add.'), pending.map((p) => reportCard(p.report, { pendingItem: p })));
  const saved = db.files.filter((f) => !ui.reportFor || f.id === ui.reportFor);
  if (saved.length) out.push(h('h2', { style: 'font-size:.8rem;letter-spacing:.08em;text-transform:uppercase;color:var(--text-2);margin:18px 0 10px' }, 'Loaded files'), saved.map((f) => reportCard(f.report, { saved: f })));
  if (!out.length) out.push(h('p', { class: 'muted' }, 'No import reports yet. Choose CSV files or load the Sample data.'));
  return out;
}

// ---------------------------------------------------------------- summary
function summaryView() {
  if (!index.groups.length) return h('p', { class: 'muted' }, 'Nothing imported yet.');
  const rows = [];
  for (const task of ['email', 'website']) {
    const g = index.groups.filter((x) => x.task === task);
    if (!g.length) continue;
    rows.push(h('tr', { class: 'task-row' }, h('td', { colspan: '9' }, `${TASK_LABEL[task]} task${task === 'email' ? ' · class 1 = suspicious (phishing, spam, fraud)' : ' · class 1 = suspicious (phishing)'}`)));
    for (const x of g) {
      rows.push(h('tr', {},
        h('td', { class: 'mono' }, x.dataset_id), h('td', { class: 'mono' }, x.split_id), h('td', {}, x.model_name, x.is_sample && h('span', { class: 'stamp sample', style: 'margin-left:6px' }, 'Sample data')),
        h('td', {}, x.model_family || '—'), h('td', {}, x.feature_set ? h('span', { class: 'chip fs' }, x.feature_set) : (task === 'website' ? h('span', { class: 'stamp bad' }, 'not stated') : '—')),
        h('td', { class: 'num' }, x.count), h('td', { class: 'num' }, `${x.with_score} / ${x.with_decision}`),
        h('td', { class: 'mono' }, x.thresholds.length ? x.thresholds.join(', ') : 'none'),
        h('td', {}, x.scopes.map((s) => SCOPE_LABEL[s]).join(', '), h('div', { class: 'muted' }, x.files.join(', '))),
      ));
    }
  }
  return [
    h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Dataset', 'Test split', 'Model', 'Family', 'Feature set', 'Predictions', 'Scores / decisions', 'Thresholds', 'Contents and source'].map((c) => h('th', {}, c)))), h('tbody', {}, rows)),
    h('p', { class: 'muted', style: 'margin-top:12px' }, 'Counts only. This page does not compute accuracy or detection rates from imported rows, especially not from a shortlist of selected cases. Figures the model owners reported are under Reported metrics.'),
  ];
}

// ---------------------------------------------------------------- case browser
function casesView() {
  if (!index.rows.length) {
    return h('div', { class: 'banner info' }, 'No predictions loaded. Import the team’s CSV files on the left, or load the Sample data to try the workflow.');
  }
  const tasks = ['email', 'website'].filter((t) => index.rows.some((r) => r.task === t));
  if (!tasks.includes(ui.task)) ui.task = tasks[0];
  const splits = [...index.splits.values()].filter((s) => s.task === ui.task);
  if (!splits.find((s) => s.key === ui.split)) ui.split = splits[0] ? splits[0].key : null;
  const sp = index.splits.get(ui.split);
  const pins = new Set(db.pins);
  const f = ui.filters;
  const samples = sp ? [...sp.samples.values()] : [];
  const canDisagree = samples.some((s) => s.decision_count >= 2);
  const canErrors = samples.some((s) => s.rows.some((r) => outcomeFor(r)));
  if (!canDisagree) f.disagree = false;
  if (!canErrors) { f.fp = false; f.fn = false; }

  let list = samples;
  const q = ui.search.trim().toLowerCase();
  if (q) list = list.filter((s) => s.sample_id.toLowerCase().includes(q) || (s.title || '').toLowerCase().includes(q));
  if (f.pinned) list = list.filter((s) => pins.has(s.key));
  if (f.disagree) list = list.filter((s) => s.disagreement);
  if (f.fp) list = list.filter((s) => s.outcomes.includes('FP'));
  if (f.fn) list = list.filter((s) => s.outcomes.includes('FN'));
  list.sort((a, b) => (pins.has(b.key) - pins.has(a.key)) || a.sample_id.localeCompare(b.sample_id, undefined, { numeric: true }));
  if (!list.find((s) => s.sample_id === ui.caseId)) ui.caseId = list[0] ? list[0].sample_id : null;
  const sel = sp && ui.caseId ? sp.samples.get(ui.caseId) : null;

  const filt = (key, label, enabled, why) => h('button', { class: 'filt', 'aria-pressed': String(!!f[key]), disabled: enabled ? null : true, title: enabled ? null : why, onclick: () => { f[key] = !f[key]; saveUi(); draw(); } }, label);
  const splitSel = h('select', { onchange: (e) => { ui.split = e.target.value; ui.caseId = null; saveUi(); draw(); } },
    splits.map((s) => h('option', { value: s.key }, `${s.dataset_id} · ${s.split_id} (${s.samples.size} samples, ${s.models.size} model${s.models.size === 1 ? '' : 's'})`)));
  splitSel.value = ui.split || '';
  const search = h('input', { type: 'search', placeholder: 'Search sample ID or title', value: ui.search, oninput: (e) => { ui.search = e.target.value; clearTimeout(search.t); search.t = setTimeout(() => { draw(); const n = document.querySelector('.controls input[type=search]'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); } });

  const controls = h('div', { class: 'controls' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Task' }, ['email', 'website'].map((t) => h('button', { 'aria-pressed': String(ui.task === t), disabled: tasks.includes(t) ? null : true, title: tasks.includes(t) ? null : 'No predictions imported for this task', onclick: () => { ui.task = t; ui.split = null; ui.caseId = null; saveUi(); draw(); } }, TASK_LABEL[t]))),
    h('label', { class: 'field' }, h('span', {}, 'Dataset and test split'), splitSel),
    h('label', { class: 'field' }, h('span', { class: 'sr' }, 'Search'), search),
    h('div', { class: 'filters' },
      filt('pinned', `Pinned (${samples.filter((s) => pins.has(s.key)).length})`, true),
      filt('disagree', 'Model disagreements', canDisagree, 'Needs at least two model decisions for the same sample'),
      filt('fp', 'False positives', canErrors, 'Needs both a model decision and a recorded true label'),
      filt('fn', 'False negatives', canErrors, 'Needs both a model decision and a recorded true label')),
  );
  const cases = h('div', { class: 'cases', role: 'listbox', 'aria-label': 'Cases' },
    list.length ? list.map((s) => h('button', { class: 'case', role: 'option', 'aria-current': s.sample_id === ui.caseId ? 'true' : null, onclick: () => { ui.caseId = s.sample_id; saveUi(); draw(); } },
      h('div', { style: 'min-width:0' }, h('div', { class: 'ct' }, s.title || `Sample ${s.sample_id}`), h('div', { class: 'cid' }, `${s.sample_id} · ${s.rows.length} model${s.rows.length === 1 ? '' : 's'}`)),
      h('div', { class: 'flags' }, s.label_conflict && h('span', { class: 'flag bad', title: 'True labels disagree across files' }, 'LABEL?'), s.disagreement && h('span', { class: 'flag dis', title: 'Model decisions disagree' }, 'DISAGREE'), s.is_sample && h('span', { class: 'flag', title: 'Sample data' }, 'SAMPLE'), pins.has(s.key) && svg(ICONS.star, 'pinned-ico')),
    )) : h('p', { class: 'muted', style: 'padding:14px' }, 'No cases match these filters.'),
  );
  return h('div', { class: 'browser' }, h('div', { style: 'display:grid;gap:12px' }, controls, cases), sel ? caseDetail(sp, sel, pins) : h('p', { class: 'muted' }, 'Select a case.'));
}

function rail(score, threshold) {
  const pct = (x) => `${(x * 100).toFixed(2)}%`;
  const s = threshold !== null && score >= threshold;
  return h('div', { class: 'rail', role: 'img', 'aria-label': `Score ${score}${threshold !== null ? `, threshold ${threshold}` : ', no threshold'}` },
    h('div', { class: 'track' }),
    threshold !== null && h('div', { class: 'zone', style: `left:${pct(threshold)}` }),
    threshold !== null && h('div', { class: 'notch', style: `left:${pct(threshold)}` }),
    threshold !== null && h('div', { class: 'nl', style: `left:${pct(threshold)}` }, `threshold ${threshold}`),
    h('div', { class: `marker${s ? ' s' : ''}`, style: `left:${pct(score)}` }));
}

function caseDetail(sp, s, pins) {
  const revealed = !!ui.revealed[s.key];
  const pinned = pins.has(s.key);
  const files = [...new Set(s.rows.map((r) => r.source_file))];
  const scopes = [...new Set(s.rows.map((r) => r.scope))];

  const head = h('div', { class: 'cd-head' },
    h('div', { style: 'display:flex;justify-content:space-between;gap:10px;align-items:flex-start' },
      h('h2', {}, s.title || `Sample ${s.sample_id}`),
      h('button', { class: 'pin', 'aria-pressed': String(pinned), title: pinned ? 'Unpin from presentation' : 'Pin for the presentation', onclick: () => togglePin(s.key) }, svg(ICONS.star))),
    s.summary ? h('p', { class: 'summary' }, s.summary) : h('p', { class: 'muted' }, 'No presentation-safe description was provided for this sample, so only its ID and model information are shown.'),
    h('div', { class: 'prov' },
      h('span', {}, h('b', {}, 'Task '), TASK_LABEL[sp.task]),
      h('span', {}, h('b', {}, 'Dataset '), h('span', { class: 'mono' }, sp.dataset_id)),
      h('span', {}, h('b', {}, 'Test split '), h('span', { class: 'mono' }, sp.split_id)),
      h('span', {}, h('b', {}, 'Sample ID '), h('span', { class: 'mono' }, s.sample_id)),
      h('span', {}, h('b', {}, 'Source '), files.join(', '))),
    h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, h('span', { class: 'stamp replayed' }, 'Imported replay'), s.is_sample && h('span', { class: 'stamp sample' }, 'Sample data'), scopes.map((x) => h('span', { class: 'stamp scope' }, SCOPE_LABEL[x]))),
  );

  const out = [head];
  if (s.is_sample) out.push(h('div', { class: 'banner sample' }, 'Sample data: synthetic rows for trying the workflow. Not team results.'));
  if (s.label_conflict) {
    out.push(h('div', { class: 'banner bad' }, h('b', {}, 'Label inconsistency. '), `The imported rows disagree about this sample’s true label: ${s.rows.map((r) => `${r.source_file} line ${r.line} says ${r.true_label}`).join('; ')}. Side-by-side comparison and the label reveal are disabled until the records are fixed.`));
  } else if (s.disagreement) {
    out.push(h('div', { class: 'banner info' }, h('b', {}, 'The models disagree on this sample. '), 'Their recorded or threshold-derived decisions differ.'));
  }
  if (!s.label_conflict && s.rows.length === 1) out.push(h('p', { class: 'muted' }, 'Only one model has a prediction for this sample in this dataset and split, so there is nothing to compare side by side.'));

  out.push(h('div', { class: 'models' }, s.rows.map((r) => {
    const d = decisionFor(r);
    const o = revealed && !s.label_conflict ? outcomeFor(r) : null;
    const why = d.source === 'recorded' ? 'Recorded predicted_label from the file' : d.source === 'derived_from_threshold' ? `Derived: score ${r.positive_score} ${r.positive_score >= r.threshold ? '≥' : '<'} threshold ${r.threshold} (supplied in the file)` : 'No decision: the file has a score but no predicted_label or threshold. No threshold is assumed.';
    return h('div', { class: 'mcard' },
      h('div', { class: 'mn' }, r.model_name),
      h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, r.model_family && h('span', { class: 'chip' }, r.model_family === 'pytorch' ? 'PyTorch' : 'classical ML'),
        r.feature_set ? h('span', { class: 'chip fs' }, r.feature_set) : sp.task === 'website' && h('span', { class: 'stamp bad' }, 'feature set not stated')),
      r.positive_score !== null ? [h('div', { class: 'score' }, r.positive_score.toFixed(3)), rail(r.positive_score, r.threshold), h('div', { class: 'why' }, 'positive_score: higher = more suspicious. Imported as recorded; not calibrated or comparable across models unless the owner says so.')]
        : h('div', { class: 'noscore' }, 'No score recorded'),
      d.decision !== null ? h('div', { class: `dec${d.decision === 1 ? ' s' : ''}` }, `Model decision: ${classText(sp.task, d.decision)}`) : h('div', { class: 'dec' }, 'Model decision: none'),
      h('div', { class: 'why' }, why),
      o && h('div', { class: `outcome ${o}` }, OUTCOME_TEXT[o]),
      revealed && !o && !s.label_conflict && h('div', { class: 'why' }, 'Error category not set: no model decision.'),
      h('div', { class: 'src' }, `${r.source_file}, line ${r.line}`),
    );
  })));

  const labelText = s.label_conflict ? 'Disabled: labels conflict' : revealed ? classText(sp.task, s.rows[0].true_label) : 'Hidden';
  out.push(h('div', { class: 'label-reveal' },
    h('div', {}, h('div', { class: 'muted' }, 'Recorded dataset label'), h('div', { class: 'lv' }, labelText),
      revealed && !s.label_conflict && sp.task === 'email' && h('div', { class: 'muted' }, 'In the email dataset, class 1 groups phishing, spam and fraud.')),
    s.label_conflict ? null : revealed
      ? h('button', { class: 'btn', onclick: () => { delete ui.revealed[s.key]; draw(); } }, 'Hide label')
      : h('button', { class: 'btn primary', onclick: () => { ui.revealed[s.key] = true; draw(); } }, 'Reveal dataset label'),
  ));
  return h('div', { class: 'case-detail' }, out);
}

async function togglePin(key) {
  const set = new Set(db.pins);
  if (set.has(key)) set.delete(key); else set.add(key);
  try {
    const r = await api('/api/replay/pins', { method: 'PUT', body: { pins: [...set] } });
    db.pins = r.pins;
  } catch (e) { toast(`Could not save the pin: ${e.message}`); }
  draw();
}

// ---------------------------------------------------------------- reported metrics
function metricsView() {
  const input = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const csv = await file.text();
    const local = validateMetricsCsv(csv, { filename: file.name });
    if (local.fatal.length) { toast(local.fatal[0]); return; }
    try {
      await api('/api/replay/metrics', { method: 'POST', body: { filename: file.name, csv } });
      await reload();
      toast(`Added ${local.accepted.length} reported metric rows${local.rejected.length ? `; ${local.rejected.length} rejected (line ${local.rejected[0].line}: ${local.rejected[0].reasons[0]})` : ''}.`);
    } catch (err) { toast(`Not added: ${err.message}`); }
    draw();
  } });
  const rows = db.metrics.flatMap((m) => m.rows.map((r) => ({ ...r, file_id: m.id })));
  const out = [
    h('div', { class: 'banner info', style: 'margin-bottom:14px' }, 'Aggregate figures exactly as the model owners reported them. Not computed here, and not derived from the imported per-sample rows. Email and website figures come from separate datasets; do not add or combine them.'),
    h('div', { style: 'display:flex;gap:8px;margin-bottom:14px' }, h('button', { class: 'btn primary', onclick: () => input.click() }, 'Import reported metrics CSV'), input, h('a', { class: 'btn', href: '/templates/metrics_template.csv', download: 'metrics_template.csv' }, 'Template')),
  ];
  if (!rows.length) { out.push(h('p', { class: 'muted' }, 'No reported metrics imported.')); return out; }
  for (const task of ['email', 'website']) {
    const t = rows.filter((r) => r.task === task);
    if (!t.length) continue;
    out.push(h('h2', { style: 'font-size:1.07rem;margin:10px 0 8px;display:flex;gap:8px;align-items:center' }, `${TASK_LABEL[task]} task`, h('span', { class: 'stamp reported' }, 'Reported by model owner')),
      h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Dataset', 'Split', 'Model', 'Family', 'Feature set', 'Metric', 'Value', 'Threshold', 'Notes', 'Source'].map((c) => h('th', {}, c)))),
        h('tbody', {}, t.map((r) => h('tr', {}, h('td', { class: 'mono' }, r.dataset_id), h('td', { class: 'mono' }, r.split_id), h('td', {}, r.model_name), h('td', {}, r.model_family || '—'), h('td', {}, r.feature_set ? h('span', { class: 'chip fs' }, r.feature_set) : '—'), h('td', {}, r.metric), h('td', { class: 'num' }, r.value), h('td', { class: 'mono' }, r.threshold || '—'), h('td', {}, r.notes || ''), h('td', { class: 'muted' }, `${r.source_file}:${r.line}`))))));
  }
  out.push(h('div', { style: 'margin-top:12px;display:flex;gap:6px;flex-wrap:wrap' }, db.metrics.map((m) => h('button', { class: 'btn danger', onclick: async () => { await api(`/api/replay/metrics/${m.id}`, { method: 'DELETE' }); await reload(); draw(); } }, `Remove ${m.filename}`))));
  return out;
}

export { splitKey as _splitKeyForTests };
