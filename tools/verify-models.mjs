// Verifies model packages with the extension's own loader, preprocessing and runtimes
// (ONNX via onnxruntime-web's WebAssembly build, the same engine the extension uses).
// Usage: npm run models:verify [-- <models dir>]   (default: extension/models)
import { readFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry, describeModel } from '../extension/core/registry.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(process.argv[2] || join(root, 'extension', 'models'));

export async function nodeRegistry(modelsDir) {
  return loadRegistry({
    readJson: async (p) => JSON.parse(await readFile(join(modelsDir, p), 'utf8')),
    readBytes: async (p) => new Uint8Array(await readFile(join(modelsDir, p))),
    getOrt: async () => {
      const ort = await import('onnxruntime-web');
      ort.env.wasm.numThreads = 1;
      return ort;
    },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const reg = await nodeRegistry(dir);
  console.log(`Model packages in ${dir}: ${reg.packagesListed}`);
  let bad = 0;
  for (const m of reg.models.map(describeModel)) {
    const ok = m.status === 'ready';
    if (!ok) bad++;
    console.log(`\n${ok ? 'READY ' : 'NOT USED'}  ${m.summary.package_id}  [${m.summary.task} / ${m.summary.feature_set} / ${m.summary.runtime}]`);
    console.log(`  ${m.summary.name}`);
    console.log(`  ${m.statusText}`);
    if (ok) console.log(`  Threshold: ${m.summary.threshold ? `${m.summary.threshold.value} (set by ${m.summary.threshold.provided_by})` : 'none (scores shown without a decision)'}`);
    for (const n of m.notices) console.log(`  Note: ${n}`);
  }
  if (!reg.packagesListed) console.log('No packages listed in index.json. See README, "Install a team model".');
  process.exitCode = bad ? 1 : 0;
}
