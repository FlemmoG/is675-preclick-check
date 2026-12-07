import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractUrlFeatures, PRECLICK_URL_FEATURES, preclickAvailability } from '../../extension/core/preprocess/url-features.js';

const golden = JSON.parse(readFileSync(new URL('../fixtures/url-features-golden.json', import.meta.url), 'utf8'));

test('JS extractor matches the Python twin on every golden URL', () => {
  for (const c of golden.cases) {
    const { values } = extractUrlFeatures(c.url);
    assert.deepEqual(Object.keys(values), PRECLICK_URL_FEATURES);
    for (const k of PRECLICK_URL_FEATURES) assert.equal(values[k], c.features[k], `${k} for ${JSON.stringify(c.url)}`);
  }
});

test('page and lookup features are reported as unavailable before a click', () => {
  const r = preclickAvailability(['URLLength', 'HasPasswordField', 'URLSimilarityIndex', 'MadeUpFeature']);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map((m) => [m.name, m.kind]), [['HasPasswordField', 'page'], ['URLSimilarityIndex', 'lookup'], ['MadeUpFeature', 'unknown']]);
  assert.equal(preclickAvailability(PRECLICK_URL_FEATURES).ok, true);
});
