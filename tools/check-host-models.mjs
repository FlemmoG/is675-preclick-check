// Scores Saurav's whole PhiUSIIL test split with the extension's own code and compares it with Python.
// Input: the file written by
//   python models/export/build_saurav_host_packages.py <run> --phiusiil <csv> --dump-split <file.json>
// Usage: node tools/check-host-models.mjs <file.json> [models dir]
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeRegistry } from './verify-models.mjs';
import { normalizeHttpHost } from '../extension/core/preprocess/url-host.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dump = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const reg = await nodeRegistry(resolve(process.argv[3] || join(root, 'extension', 'models')));

// 1. Host normalization on every PhiUSIIL URL.
let hostBad = 0;
dump.all.urls.forEach((u, i) => {
  let h = null;
  try { h = normalizeHttpHost(u); } catch (_) { h = null; }
  if (h !== dump.all.hosts[i]) { if (hostBad < 3) console.log('host mismatch', JSON.stringify(u), h, dump.all.hosts[i]); hostBad++; }
});
console.log(`Hosts: ${dump.all.urls.length - hostBad} of ${dump.all.urls.length} PhiUSIIL URLs normalize exactly as in Python.`);

// 2. Scores and decisions on the test split.
const PKG = { cnn_host: 'saurav-host-cnn-v1', lstm_host: 'saurav-host-lstm-v1', xgb_host: 'saurav-host-xgb-v1', mlp_host: 'saurav-host-mlp-v1' };
const y = dump.test.labels;
for (const [name, py] of Object.entries(dump.test.models)) {
  const m = reg.models.find((x) => x.summary.package_id === PKG[name]);
  if (!m || m.status !== 'ready') { console.log(`${name}: package not ready (${m ? m.statusText : 'missing'})`); process.exitCode = 1; continue; }
  const t = m.threshold;
  let maxDiff = 0;
  let flips = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < dump.test.urls.length; i++) {
    const { score } = await m.score({ url: dump.test.urls[i] });
    maxDiff = Math.max(maxDiff, Math.abs(score - py.scores[i]));
    const js = score > t.value;
    if (js !== py.scores[i] > py.threshold) flips++;
    if (js && y[i] === 0) fp++;
    if (!js && y[i] === 1) fn++;
  }
  console.log(`${name}: ${dump.test.urls.length} test URLs, max |JS - Python| ${maxDiff.toExponential(2)}, decisions that differ ${flips}; with the extension's scores FP ${fp}, FN ${fn}`);
  if (flips) process.exitCode = 1;
}
if (hostBad) process.exitCode = 1;
