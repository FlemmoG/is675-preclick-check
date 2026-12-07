import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, validatePredictionCsv, decisionFor, outcomeFor, buildIndex, validateMetricsCsv } from '../../mailbox/public/js/replay-core.js';

const H = 'task,dataset_id,split_id,sample_id,model_name,true_label,predicted_label,positive_score,model_family,feature_set,threshold,case_title,case_summary';
const csv = (...rows) => [H, ...rows].join('\n');

test('CSV parser handles quotes, commas, CRLF and BOM', () => {
  const t = parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\r\n');
  assert.deepEqual(t, [['a', 'b'], ['x, y', 'he said "hi"']]);
});

test('the Sample data file validates cleanly', () => {
  const text = readFileSync(new URL('../../templates/sample_predictions.csv', import.meta.url), 'utf8');
  const r = validatePredictionCsv(text, { filename: 'sample.csv' });
  assert.deepEqual(r.fatal, []);
  assert.deepEqual(r.rejected, []);
  assert.equal(r.accepted.length, 17);
});

test('the template has exactly the documented columns', () => {
  const text = readFileSync(new URL('../../templates/predictions_template.csv', import.meta.url), 'utf8');
  const r = validatePredictionCsv(text, { filename: 't.csv' });
  assert.deepEqual(r.fatal, ['The file has a header but no data rows.']);
});

test('missing required columns are fatal and name the columns', () => {
  const r = validatePredictionCsv('task,sample_id,positive_score\nemail,1,0.2', { filename: 'x.csv' });
  assert.match(r.fatal[0], /dataset_id, split_id, model_name, true_label/);
});

test('row validation: labels, scores, thresholds, families, direction', () => {
  const r = validatePredictionCsv(H + ',score_direction\n' + [
    'email,d,s,1,m,phishing,1,0.9,,,,,,',
    'email,d,s,2,m,1,,1.4,,,,,,',
    'email,d,s,3,m,1,,,,,,,,',
    'email,d,s,4,m,0,0,0.1,sklearn,,,,,',
    'email,d,s,5,m,0,,0.2,,,0.5,,,lower_is_suspicious',
    'video,d,s,6,m,0,0,,,,,,,',
    'email,d,s,7,m,1.0,1,,,,,,,',
    'email,d,s,8,m,1,,0.7,,,,,,higher_is_suspicious',
  ].join('\n'), { filename: 'x.csv' });
  const reasons = Object.fromEntries(r.rejected.map((x) => [x.line, x.reasons.join(' ')]));
  assert.match(reasons[2], /text label/);
  assert.match(reasons[3], /outside 0/);
  assert.match(reasons[4], /Both predicted_label and positive_score are empty/);
  assert.match(reasons[5], /model_family/);
  assert.match(reasons[6], /score_direction/);
  assert.match(reasons[7], /task/);
  assert.match(reasons[8], /0 or 1/);
  assert.deepEqual(r.accepted.map((x) => x.sample_id), ['8']);
});

test('a row with only a decision, or only a score, is accepted', () => {
  const r = validatePredictionCsv(csv('email,d,s,1,m,1,1,,,,,,', 'email,d,s,2,m,0,,0.3,,,,,'), { filename: 'x.csv' });
  assert.equal(r.accepted.length, 2);
});

test('decision rules: recorded label wins; else score >= threshold; else none (never 0.5)', () => {
  assert.deepEqual(decisionFor({ predicted_label: 0, positive_score: 0.9, threshold: 0.5 }), { decision: 0, source: 'recorded' });
  assert.deepEqual(decisionFor({ predicted_label: null, positive_score: 0.5, threshold: 0.5 }), { decision: 1, source: 'derived_from_threshold' });
  assert.deepEqual(decisionFor({ predicted_label: null, positive_score: 0.49, threshold: 0.5 }), { decision: 0, source: 'derived_from_threshold' });
  assert.deepEqual(decisionFor({ predicted_label: null, positive_score: 0.99, threshold: null }), { decision: null, source: null });
  assert.equal(outcomeFor({ predicted_label: null, positive_score: 0.99, threshold: null, true_label: 1 }), null);
  assert.equal(outcomeFor({ predicted_label: 1, true_label: 0 }), 'FP');
  assert.equal(outcomeFor({ predicted_label: 0, true_label: 1 }), 'FN');
});

test('a recorded label that contradicts score/threshold produces a direction warning', () => {
  const r = validatePredictionCsv(csv('email,d,s,1,m,1,0,0.9,,,0.5,,'), { filename: 'x.csv' });
  assert.ok(r.warnings.some((w) => /disagrees with positive_score/.test(w.message)));
});

test('conflicting duplicates are rejected; identical duplicates are kept once', () => {
  const r = validatePredictionCsv(csv('email,d,s,1,m,1,1,,,,,,', 'email,d,s,1,m,1,0,,,,,,', 'email,d,s,2,m,1,1,,,,,,', 'email,d,s,2,m,1,1,,,,,,'), { filename: 'x.csv' });
  assert.deepEqual(r.rejected.map((x) => x.line), [2, 3]);
  assert.match(r.rejected[0].reasons[0], /lines 2, 3/);
  assert.equal(r.accepted.length, 1);
  assert.ok(r.warnings.some((w) => /kept once/.test(w.message)));
});

test('rows conflicting with an already loaded file are rejected; loaded data stays', () => {
  const first = validatePredictionCsv(csv('email,d,s,1,m,1,1,,,,,,'), { filename: 'a.csv' }).accepted;
  const r = validatePredictionCsv(csv('email,d,s,1,m,1,0,,,,,,', 'email,d,s,2,m,0,0,,,,,,'), { filename: 'b.csv', existingRows: first });
  assert.match(r.rejected[0].reasons[0], /Conflicts with a\.csv line 2/);
  assert.equal(r.accepted.length, 1);
});

test('true-label disagreements across models are flagged and disable comparison', () => {
  const a = validatePredictionCsv(csv('email,d,s,1,m1,1,1,,,,,,'), { filename: 'a.csv' }).accepted;
  const b = validatePredictionCsv(csv('email,d,s,1,m2,0,0,,,,,,'), { filename: 'b.csv', existingRows: a });
  assert.equal(b.label_inconsistencies.length, 1);
  assert.deepEqual(b.label_inconsistencies[0].rows.map((x) => x.source_file).sort(), ['a.csv', 'b.csv']);
  const idx = buildIndex([{ id: 'A', scope: 'selected_cases', rows: a }, { id: 'B', scope: 'selected_cases', rows: b.accepted }]);
  const s = idx.splits.get('email|d|s').samples.get('1');
  assert.equal(s.label_conflict, true);
  assert.equal(s.disagreement, false);
  assert.deepEqual(s.outcomes, []);
});

test('index groups by task/dataset/split/model and never mixes email with website', () => {
  const text = readFileSync(new URL('../../templates/sample_predictions.csv', import.meta.url), 'utf8');
  const rows = validatePredictionCsv(text, { filename: 's.csv' }).accepted;
  const idx = buildIndex([{ id: 'S', scope: 'selected_cases', is_sample: true, rows }]);
  assert.deepEqual([...idx.splits.keys()].sort(), ['email|sample-email-v0|sample-test', 'website|sample-phiusiil-v0|sample-test']);
  for (const sp of idx.splits.values()) for (const s of sp.samples.values()) assert.ok(s.rows.every((r) => r.task === sp.task));
  const e = idx.splits.get('email|sample-email-v0|sample-test').samples;
  assert.equal(e.get('S-E-002').disagreement, true); // derived 0 vs recorded 1
  assert.equal(e.get('S-E-004').decision_count, 1); // score-only row adds no decision
  assert.equal(idx.groups.length, 4);
});

test('metrics CSV is validated and kept as reported', () => {
  const r = validateMetricsCsv('task,dataset_id,split_id,model_name,metric,value\nemail,d,s,m,recall,0.91\nwebsite,d,s,m,f1,abc', { filename: 'm.csv' });
  assert.equal(r.accepted.length, 1);
  assert.equal(r.rejected[0].line, 3);
});
