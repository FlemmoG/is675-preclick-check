// Imported model prediction replay: CSV parsing, validation and derived fields.
// Shared by the browser app and the Node server (ES module, no DOM). Never computes
// performance metrics; it only replays per-sample predictions the team already produced.

export const REQUIRED = ['task', 'dataset_id', 'split_id', 'sample_id', 'model_name', 'true_label'];
export const PREDICTION = ['predicted_label', 'positive_score'];
export const OPTIONAL = ['model_family', 'feature_set', 'threshold', 'case_title', 'case_summary', 'score_direction'];
export const SCORE_DIRECTION = 'higher_is_suspicious';
export const METRICS_REQUIRED = ['task', 'dataset_id', 'split_id', 'model_name', 'metric', 'value'];
export const METRICS_OPTIONAL = ['model_family', 'feature_set', 'threshold', 'notes'];

/** RFC 4180 CSV parser (quotes, doubled quotes, CRLF, BOM). Returns string[][]. */
export function parseCsv(text) {
  const s = String(text).replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"' && field === '') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
}

const LABEL_WORDS = /^(phishing|legit|legitimate|spam|fraud|ham|benign|malicious|suspicious|safe|true|false|yes|no)$/i;

function parseLabel(v, field) {
  if (v === '0' || v === '1') return { value: Number(v) };
  if (v === '0.0' || v === '1.0') return { error: `${field} "${v}" must be written as 0 or 1.` };
  if (LABEL_WORDS.test(v)) return { error: `${field} "${v}" is a text label. Use normalized 0 = legitimate, 1 = suspicious (for PhiUSIIL, flip the original 1 = legitimate encoding).` };
  return { error: `${field} "${v}" must be 0 or 1.` };
}

function parseUnit(v, field) {
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v)) return { error: `${field} "${v}" is not a number.` };
  const x = Number(v);
  if (!Number.isFinite(x)) return { error: `${field} "${v}" is not finite.` };
  if (x < 0 || x > 1) return { error: `${field} ${v} is outside 0–1.` };
  return { value: x };
}

export const sampleKey = (r) => [r.task, r.dataset_id, r.split_id, r.sample_id].join('|');
export const rowKey = (r) => [r.task, r.dataset_id, r.split_id, r.sample_id, r.model_name].join('|');
export const splitKey = (r) => [r.task, r.dataset_id, r.split_id].join('|');

const sameValues = (a, b) => ['true_label', 'predicted_label', 'positive_score', 'threshold', 'model_family', 'feature_set'].every((k) => (a[k] ?? null) === (b[k] ?? null));

/**
 * Validate a prediction CSV. `existingRows` are rows already loaded (from other files): exact
 * repeats are skipped, conflicting rows are rejected so previously loaded data stays intact.
 * Returns { fatal, accepted, rejected, warnings, label_inconsistencies, summary }.
 */
export function validatePredictionCsv(text, { filename = 'upload.csv', existingRows = [] } = {}) {
  const report = { filename, fatal: [], accepted: [], rejected: [], warnings: [], label_inconsistencies: [], summary: null };
  let table;
  try { table = parseCsv(text); } catch (e) { report.fatal.push(`Could not read the CSV: ${e.message}`); return report; }
  if (!table.length) { report.fatal.push('The file is empty.'); return report; }
  const header = table[0].map((h) => h.trim().toLowerCase());
  const dupHeader = header.filter((h, i) => h && header.indexOf(h) !== i);
  if (dupHeader.length) report.fatal.push(`Duplicate column(s): ${[...new Set(dupHeader)].join(', ')}.`);
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) report.fatal.push(`Missing required column(s): ${missing.join(', ')}. Use templates/predictions_template.csv.`);
  if (!PREDICTION.some((c) => header.includes(c))) report.fatal.push('Add at least one prediction column: predicted_label or positive_score.');
  const unknown = header.filter((h) => h && !REQUIRED.includes(h) && !PREDICTION.includes(h) && !OPTIONAL.includes(h));
  if (unknown.length) report.warnings.push({ line: 1, message: `Ignored unknown column(s): ${unknown.join(', ')}.` });
  if (table.length < 2) report.fatal.push('The file has a header but no data rows.');
  if (report.fatal.length) return report;

  const col = (name) => header.indexOf(name);
  const candidates = [];
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    const line = i + 1;
    const get = (name) => (col(name) >= 0 ? String(cells[col(name)] ?? '').trim() : '');
    const reasons = [];
    if (cells.length !== header.length) reasons.push(`Row has ${cells.length} cells but the header has ${header.length}. Check for unquoted commas.`);
    for (const c of REQUIRED) if (!get(c)) reasons.push(`${c} is empty.`);
    const task = get('task').toLowerCase();
    if (task && task !== 'email' && task !== 'website') reasons.push(`task "${get('task')}" must be email or website.`);
    const r = {
      task, dataset_id: get('dataset_id'), split_id: get('split_id'), sample_id: get('sample_id'), model_name: get('model_name'),
      true_label: null, predicted_label: null, positive_score: null, threshold: null,
      model_family: get('model_family') || null, feature_set: get('feature_set') || null,
      case_title: get('case_title').slice(0, 140) || null, case_summary: get('case_summary').slice(0, 1200) || null,
      source_file: filename, line,
    };
    if (get('true_label')) { const p = parseLabel(get('true_label'), 'true_label'); if (p.error) reasons.push(p.error); else r.true_label = p.value; }
    if (get('predicted_label')) { const p = parseLabel(get('predicted_label'), 'predicted_label'); if (p.error) reasons.push(p.error); else r.predicted_label = p.value; }
    if (get('positive_score')) { const p = parseUnit(get('positive_score'), 'positive_score'); if (p.error) reasons.push(p.error); else r.positive_score = p.value; }
    if (get('threshold')) { const p = parseUnit(get('threshold'), 'threshold'); if (p.error) reasons.push(p.error); else r.threshold = p.value; }
    if (!get('predicted_label') && !get('positive_score')) reasons.push('Both predicted_label and positive_score are empty; fill at least one.');
    if (r.model_family && !['classical_ml', 'pytorch'].includes(r.model_family)) reasons.push(`model_family "${r.model_family}" must be classical_ml or pytorch (or empty).`);
    const dir = get('score_direction');
    if (dir && dir !== SCORE_DIRECTION) reasons.push(`score_direction "${dir}" is not ${SCORE_DIRECTION}. Export the score for normalized class 1 (e.g. 1 − p if your column is P(legitimate)).`);
    if (reasons.length) { report.rejected.push({ line, sample_id: r.sample_id || null, model_name: r.model_name || null, reasons }); continue; }
    if (r.threshold !== null && r.positive_score === null) report.warnings.push({ line, message: 'threshold is set but positive_score is empty; the threshold is not used.' });
    if (r.task === 'website' && !r.feature_set) report.warnings.push({ line, message: 'Website row without feature_set: say whether the model used url_only or url_and_website.' });
    if (r.predicted_label !== null && r.positive_score !== null && r.threshold !== null) {
      const derived = r.positive_score >= r.threshold ? 1 : 0;
      if (derived !== r.predicted_label) report.warnings.push({ line, message: `predicted_label ${r.predicted_label} disagrees with positive_score ${r.positive_score} vs threshold ${r.threshold}. The recorded predicted_label is used; check the score direction and threshold.` });
    }
    candidates.push(r);
  }

  // Duplicates within this file
  const byKey = new Map();
  for (const r of candidates) {
    const k = rowKey(r);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }
  const existingByKey = new Map(existingRows.map((r) => [rowKey(r), r]));
  for (const [k, group] of byKey) {
    const first = group[0];
    if (group.length > 1) {
      if (group.every((g) => sameValues(g, first))) {
        report.warnings.push({ line: group[1].line, message: `Repeated row for ${first.model_name} / ${first.sample_id} (same values as line ${first.line}); kept once.` });
      } else {
        const lines = group.map((g) => g.line).join(', ');
        for (const g of group) report.rejected.push({ line: g.line, sample_id: g.sample_id, model_name: g.model_name, reasons: [`Conflicting duplicate rows for model ${g.model_name}, sample ${g.sample_id} (lines ${lines}). Keep exactly one row per model per sample.`] });
        continue;
      }
    }
    const prior = existingByKey.get(k);
    if (prior) {
      if (sameValues(prior, first)) report.warnings.push({ line: first.line, message: `Already loaded from ${prior.source_file} (line ${prior.line}); skipped.` });
      else report.rejected.push({ line: first.line, sample_id: first.sample_id, model_name: first.model_name, reasons: [`Conflicts with ${prior.source_file} line ${prior.line} for the same model and sample. Remove one of the two, or delete the older file first.`] });
      continue;
    }
    report.accepted.push(first);
  }
  report.accepted.sort((a, b) => a.line - b.line);
  report.rejected.sort((a, b) => a.line - b.line);

  // Label consistency across models and files for the same sample
  report.label_inconsistencies = findLabelInconsistencies(existingRows.concat(report.accepted)).filter((x) => x.rows.some((r) => r.source_file === filename));

  // Score-direction sanity check (warning only; not a performance figure)
  for (const [model, rows] of groupBy(report.accepted.filter((r) => r.positive_score !== null && r.true_label !== null), (r) => `${splitKey(r)}|${r.model_name}`)) {
    const pos = rows.filter((r) => r.true_label === 1).map((r) => r.positive_score);
    const neg = rows.filter((r) => r.true_label === 0).map((r) => r.positive_score);
    if (pos.length >= 5 && neg.length >= 5) {
      const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
      if (mean(pos) < mean(neg)) report.warnings.push({ line: null, message: `Check score direction for ${model.split('|').pop()}: its scores are higher on samples labeled 0 than on samples labeled 1. positive_score must point toward normalized class 1 (suspicious).` });
    }
  }
  report.summary = { rows_in_file: table.length - 1, accepted: report.accepted.length, rejected: report.rejected.length, warnings: report.warnings.length };
  return report;
}

export function groupBy(rows, fn) {
  const m = new Map();
  for (const r of rows) {
    const k = fn(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

export function findLabelInconsistencies(rows) {
  const out = [];
  for (const [key, group] of groupBy(rows, sampleKey)) {
    const labels = new Set(group.map((r) => r.true_label));
    if (labels.size > 1) out.push({ sample_key: key, sample_id: group[0].sample_id, rows: group.map((r) => ({ source_file: r.source_file, line: r.line, model_name: r.model_name, true_label: r.true_label })) });
  }
  return out;
}

/** The model's decision for a row: recorded label first, else score >= threshold, else none. Never assumes 0.5. */
export function decisionFor(r) {
  if (r.predicted_label === 0 || r.predicted_label === 1) return { decision: r.predicted_label, source: 'recorded' };
  if (typeof r.positive_score === 'number' && typeof r.threshold === 'number') return { decision: r.positive_score >= r.threshold ? 1 : 0, source: 'derived_from_threshold' };
  return { decision: null, source: null };
}

/** TP/TN/FP/FN only when both a decision and a recorded true label exist. */
export function outcomeFor(r) {
  const { decision } = decisionFor(r);
  if (decision === null || (r.true_label !== 0 && r.true_label !== 1)) return null;
  if (decision === 1) return r.true_label === 1 ? 'TP' : 'FP';
  return r.true_label === 0 ? 'TN' : 'FN';
}

/**
 * Build browsing structures. files = [{id, filename, scope, is_sample, rows}].
 * Returns { groups, splits: Map(splitKey -> {task, dataset_id, split_id, samples: Map(sampleId -> sample)}) }.
 */
export function buildIndex(files) {
  const rows = files.flatMap((f) => f.rows.map((r) => ({ ...r, file_id: f.id, scope: f.scope, is_sample: f.is_sample })));
  const groups = [];
  for (const [k, g] of groupBy(rows, (r) => `${splitKey(r)}|${r.model_name}`)) {
    const [task, dataset_id, split_id, model_name] = k.split('|');
    groups.push({
      task, dataset_id, split_id, model_name,
      model_family: [...new Set(g.map((r) => r.model_family).filter(Boolean))].join(', ') || null,
      feature_set: [...new Set(g.map((r) => r.feature_set).filter(Boolean))].join(', ') || null,
      count: g.length,
      with_score: g.filter((r) => r.positive_score !== null).length,
      with_decision: g.filter((r) => decisionFor(r).decision !== null).length,
      thresholds: [...new Set(g.map((r) => r.threshold).filter((t) => t !== null))],
      files: [...new Set(g.map((r) => r.source_file))],
      scopes: [...new Set(g.map((r) => r.scope))],
      is_sample: g.some((r) => r.is_sample),
    });
  }
  groups.sort((a, b) => (a.task + a.dataset_id + a.split_id + a.model_name).localeCompare(b.task + b.dataset_id + b.split_id + b.model_name));

  const splits = new Map();
  const conflicts = new Set(findLabelInconsistencies(rows).map((x) => x.sample_key));
  for (const r of rows) {
    const sk = splitKey(r);
    if (!splits.has(sk)) splits.set(sk, { key: sk, task: r.task, dataset_id: r.dataset_id, split_id: r.split_id, samples: new Map(), models: new Set() });
    const sp = splits.get(sk);
    sp.models.add(r.model_name);
    if (!sp.samples.has(r.sample_id)) sp.samples.set(r.sample_id, { key: sampleKey(r), sample_id: r.sample_id, rows: [], title: null, summary: null });
    const s = sp.samples.get(r.sample_id);
    s.rows.push(r);
    s.title = s.title || r.case_title;
    s.summary = s.summary || r.case_summary;
  }
  for (const sp of splits.values()) {
    for (const s of sp.samples.values()) {
      s.rows.sort((a, b) => a.model_name.localeCompare(b.model_name));
      s.label_conflict = conflicts.has(s.key);
      const decided = s.rows.map(decisionFor).filter((d) => d.decision !== null);
      s.decision_count = decided.length;
      s.disagreement = !s.label_conflict && decided.length >= 2 && new Set(decided.map((d) => d.decision)).size > 1;
      s.outcomes = s.label_conflict ? [] : s.rows.map(outcomeFor).filter(Boolean);
      s.is_sample = s.rows.some((r) => r.is_sample);
    }
  }
  return { groups, splits, rows };
}

/** Aggregate metrics reported by a model owner (displayed only, never recomputed). */
export function validateMetricsCsv(text, { filename = 'metrics.csv' } = {}) {
  const report = { filename, fatal: [], accepted: [], rejected: [], warnings: [] };
  const table = parseCsv(text);
  if (table.length < 2) { report.fatal.push('The file needs a header and at least one row.'); return report; }
  const header = table[0].map((h) => h.trim().toLowerCase());
  const missing = METRICS_REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) { report.fatal.push(`Missing required column(s): ${missing.join(', ')}. Use templates/metrics_template.csv.`); return report; }
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    const get = (n) => (header.indexOf(n) >= 0 ? String(cells[header.indexOf(n)] ?? '').trim() : '');
    const reasons = [];
    for (const c of METRICS_REQUIRED) if (!get(c)) reasons.push(`${c} is empty.`);
    if (get('task') && !['email', 'website'].includes(get('task').toLowerCase())) reasons.push('task must be email or website.');
    const value = Number(get('value'));
    if (get('value') && !Number.isFinite(value)) reasons.push(`value "${get('value')}" is not a number.`);
    if (reasons.length) { report.rejected.push({ line: i + 1, reasons }); continue; }
    report.accepted.push({
      task: get('task').toLowerCase(), dataset_id: get('dataset_id'), split_id: get('split_id'), model_name: get('model_name'),
      model_family: get('model_family') || null, feature_set: get('feature_set') || null, metric: get('metric'), value,
      threshold: get('threshold') || null, notes: get('notes') || null, source_file: filename, line: i + 1,
    });
  }
  return report;
}
