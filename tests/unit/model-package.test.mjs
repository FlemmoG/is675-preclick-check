import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModelPackage, validatePackage } from '../../extension/core/model-package.js';
import { vectorize, analyze } from '../../extension/core/preprocess/text.js';

const load = (id) => JSON.parse(readFileSync(new URL(`../fixtures/models/${id}/package.json`, import.meta.url), 'utf8'));
const host = { loadArtifact: async () => { throw new Error('no artifacts in this test'); }, getOrt: async () => { throw new Error('no ort'); } };

test('a package whose class order is not confirmed is unresolved and unused', async () => {
  const p = load('fixture-email-linear');
  p.verification.class_order_confirmed_by = '';
  const m = await loadModelPackage(p, host);
  assert.equal(m.status, 'unresolved');
  assert.match(m.statusText, /not confirmed class order/);
});

test('a package without exactly one suspicious class is unresolved', () => {
  const p = load('fixture-email-linear');
  p.output.raw_class_meaning = ['suspicious', 'suspicious'];
  assert.ok(validatePackage(p).unresolved.length > 0);
});

test('a package that does not reproduce its Python scores fails parity and is unused', async () => {
  const p = load('fixture-email-linear');
  p.verification.parity_examples[0].expected_score += 0.05;
  const m = await loadModelPackage(p, host);
  assert.equal(m.status, 'parity_failed');
  assert.match(m.statusText, /not used/);
});

test('a package without parity examples is not trusted', async () => {
  const p = load('fixture-email-linear');
  p.verification.parity_examples = [];
  assert.equal((await loadModelPackage(p, host)).status, 'unresolved');
});

test('an unconfirmed threshold is not applied', async () => {
  const p = load('fixture-email-linear');
  p.threshold.same_direction_and_scale_confirmed = false;
  const m = await loadModelPackage(p, host);
  assert.equal(m.status, 'ready');
  assert.equal(m.threshold, null);
  assert.ok(m.notices.some((n) => /not applied/.test(n)));
});

test('PhiUSIIL original encoding (class 0 = phishing) is flipped to a suspicious score', async () => {
  const p = load('fixture-url-linear');
  assert.deepEqual(p.output.raw_class_meaning, ['suspicious', 'legitimate']);
  const m = await loadModelPackage(p, host);
  assert.equal(m.status, 'ready');
  const sus = await m.score({ url: 'http://192.0.2.10/login.php?acct=1&verify=true' });
  const leg = await m.score({ url: 'https://www.northbridge.example/' });
  assert.ok(sus.score > leg.score, 'higher score must mean more suspicious');
  const top = sus.attribution.items[0];
  assert.ok(typeof top.raw_value === 'number');
});

test('LinearSVC-style packages with custom preprocessing functions are rejected', () => {
  const p = load('fixture-email-linear');
  p.preprocessing.preprocessor_custom = true;
  assert.ok(validatePackage(p).errors.some((e) => /Custom Python/.test(e)));
});

test('scikit-learn analyzer rules: char_wb n-grams and word bigrams', () => {
  assert.deepEqual(analyze('ab cd', { analyzer: 'char_wb', ngram_range: [2, 2] }), [' a', 'ab', 'b ', ' c', 'cd', 'd ']);
  assert.deepEqual(analyze('The quick fox', { ngram_range: [1, 2] }), ['the', 'quick', 'fox', 'the quick', 'quick fox']);
  const v = vectorize('a b b', { vocabulary: { b: 0 }, idf: [2], norm: 'l2', analyzer: 'word', token_pattern: '(?u)\\b\\w+\\b' });
  assert.equal(v.get(0), 1);
});
