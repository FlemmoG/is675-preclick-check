// Loads every model package listed in models/index.json. Host-agnostic: the offscreen document
// passes fetch-based loaders, Node tools pass filesystem loaders.
import { loadModelPackage } from './model-package.js';

export async function loadRegistry({ readJson, readBytes, getOrt }) {
  let index;
  try {
    index = await readJson('index.json');
  } catch (e) {
    return { models: [], indexError: null, packagesListed: 0 }; // no models installed
  }
  const files = Array.isArray(index?.packages) ? index.packages : [];
  const models = [];
  for (const entry of files) {
    const file = typeof entry === 'string' ? entry : entry.file;
    let pkg;
    try {
      pkg = await readJson(file);
    } catch (e) {
      models.push({ summary: { package_id: file, name: file, task: null }, status: 'invalid', statusText: `Package file could not be read: ${e.message || e}`, notices: [], parity: null });
      continue;
    }
    const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
    models.push(await loadModelPackage(pkg, { loadArtifact: (p) => readBytes(dir + p), getOrt }));
  }
  return { models, indexError: null, packagesListed: files.length };
}

export function describeModel(m) {
  return { summary: m.summary, status: m.status, statusText: m.statusText, notices: m.notices || [], parity: m.parity || null };
}
