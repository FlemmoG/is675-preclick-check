// Copies third-party runtime files into the extension and mailbox so both run offline
// without a build step. Run after `npm install` if you upgrade a dependency.
import { cpSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');

const ortDist = join(nm, 'onnxruntime-web', 'dist');
const ortOut = join(root, 'extension', 'vendor', 'ort');
mkdirSync(ortOut, { recursive: true });
// Plain WebAssembly CPU build only (no WebGPU/WebGL): smallest file that runs ONNX models locally.
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  cpSync(join(ortDist, f), join(ortOut, f));
}
cpSync(join(nm, 'onnxruntime-web', 'README.md'), join(ortOut, 'README-onnxruntime-web.md')); // MIT licensed (see README)

const fontTargets = [join(root, 'extension', 'fonts'), join(root, 'mailbox', 'public', 'fonts')];
const fonts = [
  ['ibm-plex-sans', [400, 500, 600]],
  ['ibm-plex-mono', [400, 500, 600]],
];
for (const out of fontTargets) {
  mkdirSync(out, { recursive: true });
  for (const [fam, weights] of fonts) {
    for (const w of weights) {
      const file = `${fam}-latin-${w}-normal.woff2`;
      cpSync(join(nm, '@fontsource', fam, 'files', file), join(out, file));
    }
    cpSync(join(nm, '@fontsource', fam, 'LICENSE'), join(out, `${fam}-LICENSE.txt`));
  }
}
console.log('Vendored onnxruntime-web (wasm) and IBM Plex fonts.');
