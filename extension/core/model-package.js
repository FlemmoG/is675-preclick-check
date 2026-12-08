// Model package contract "preclick.model-package/1" (see models/MODEL_PACKAGE_CONTRACT.md).
// Validates a package, resolves class order and score direction, runs its parity examples,
// and exposes a single score() used by the team provider for both page types.

import { vectorize, tokenizeToIds, buildModelText, analyze, supportedTokenPattern, charTokenize } from './preprocess/text.js';
import { supportedFieldCleaner } from './preprocess/text-cleaners.js';
import { extractUrlFeatures, preclickAvailability, EXTRACTOR_ID } from './preprocess/url-features.js';
import { normalizeHttpHost, extractHostFeatures, HOST_NORMALIZER_ID, HOST_FEATURES_ID, HOST_FEATURE_NAMES } from './preprocess/url-host.js';
import { linearLogit, sigmoid } from './runtimes/linear.js';
import { createOnnxSession, runOnnx } from './runtimes/onnx.js';

export const CONTRACT_VERSION = 'preclick.model-package/1';

const PREPROCESSING = ['sklearn_text_vectorizer', 'word_vocab_tokenizer', 'char_vocab_tokenizer', 'raw_text', 'url_features', 'feature_record'];
const SCORE_SOURCES = ['sigmoid_of_decision', 'probabilities', 'softmax_of_logits', 'sigmoid_of_logit'];

const isNonEmpty = (s) => typeof s === 'string' && s.trim().length > 0;
const finite01 = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;

/** Static checks. Returns { errors: string[], unresolved: string[], notices: string[] }. */
export function validatePackage(pkg) {
  const errors = [];
  const unresolved = [];
  const notices = [];
  if (!pkg || typeof pkg !== 'object') return { errors: ['Package is not a JSON object.'], unresolved, notices };
  if (pkg.contract_version !== CONTRACT_VERSION) errors.push(`contract_version must be "${CONTRACT_VERSION}".`);
  if (!isNonEmpty(pkg.package_id)) errors.push('package_id is required.');
  const m = pkg.model || {};
  if (!isNonEmpty(m.name)) errors.push('model.name is required.');
  if (!['classical_ml', 'pytorch'].includes(m.family)) errors.push('model.family must be "classical_ml" or "pytorch".');
  if (!['email', 'website'].includes(pkg.task)) errors.push('task must be "email" or "website".');
  if (!isNonEmpty(pkg.dataset?.dataset_id)) errors.push('dataset.dataset_id is required.');

  const fs = pkg.feature_set;
  if (pkg.task === 'email' && fs !== 'email_text') errors.push('Email packages must use feature_set "email_text".');
  if (pkg.task === 'website' && !['url_only', 'url_and_website'].includes(fs)) errors.push('Website packages must use feature_set "url_only" or "url_and_website".');

  const input = pkg.input || {};
  if (pkg.task === 'email' && !isNonEmpty(input.template)) errors.push('input.template (e.g. "{subject} {body}") is required for email packages.');
  if (input.field_cleaner !== undefined && input.field_cleaner !== null && !supportedFieldCleaner(input.field_cleaner)) errors.push(`input.field_cleaner "${input.field_cleaner}" is not one of the extension's named cleaners.`);
  if (pkg.task === 'website') {
    if (!['url_string', 'url_features', 'feature_record'].includes(input.kind)) errors.push('input.kind must be "url_string", "url_features" or "feature_record" for website packages.');
    if (input.kind !== 'url_string' && !(Array.isArray(input.feature_names) && input.feature_names.length)) errors.push('input.feature_names is required for feature-based website packages.');
    if (input.kind === 'url_features' && ![EXTRACTOR_ID, HOST_FEATURES_ID].includes(input.extractor)) errors.push(`input.extractor must be "${EXTRACTOR_ID}" or "${HOST_FEATURES_ID}" for url_features packages.`);
    if (input.extractor === HOST_FEATURES_ID && Array.isArray(input.feature_names)) {
      const unknown = input.feature_names.filter((n) => !HOST_FEATURE_NAMES.includes(n));
      if (unknown.length) errors.push(`${HOST_FEATURES_ID} does not compute ${unknown.join(', ')}.`);
    }
    if (fs === 'url_only' && input.kind === 'feature_record') notices.push('This URL-only model reads stored feature values; it cannot compute them from a link.');
  }

  const pre = pkg.preprocessing || {};
  if (!PREPROCESSING.includes(pre.type)) errors.push(`preprocessing.type must be one of ${PREPROCESSING.join(', ')}.`);
  if (pre.type === 'sklearn_text_vectorizer') {
    if (!pre.vocabulary || typeof pre.vocabulary !== 'object') errors.push('preprocessing.vocabulary is required.');
    if ((pre.analyzer || 'word') === 'word' && !supportedTokenPattern(pre.token_pattern || '(?u)\\b\\w\\w+\\b')) errors.push(`token_pattern ${pre.token_pattern} is not supported by the extension.`);
    if (!['word', 'char', 'char_wb', undefined].includes(pre.analyzer)) errors.push(`analyzer ${pre.analyzer} is not supported.`);
    if (pre.preprocessor_custom || pre.tokenizer_custom) errors.push('Custom Python preprocessor/tokenizer functions cannot run in the extension; export an equivalent declarative config.');
  }
  if (pre.type === 'word_vocab_tokenizer') {
    if (!pre.vocab || !Number.isInteger(pre.max_length) || !Number.isInteger(pre.pad_id) || !Number.isInteger(pre.unk_id)) errors.push('word_vocab_tokenizer needs vocab, max_length, pad_id and unk_id.');
  }

  if (pre.type === 'char_vocab_tokenizer') {
    if (!pre.vocab || typeof pre.vocab !== 'object' || !Number.isInteger(pre.max_length) || pre.max_length < 1 || ![pre.pad_id, pre.unk_id].every(Number.isInteger)) errors.push('char_vocab_tokenizer needs vocab, max_length, pad_id and unk_id.');
    if (pre.url_normalizer !== HOST_NORMALIZER_ID) errors.push(`char_vocab_tokenizer needs url_normalizer "${HOST_NORMALIZER_ID}".`);
    if (pkg.task !== 'website' || input.kind !== 'url_string') errors.push('char_vocab_tokenizer is for website packages with input.kind "url_string".');
  }
  if (pre.log1p_columns !== undefined && !(Array.isArray(pre.log1p_columns) && pre.log1p_columns.every((n) => (input.feature_names || []).includes(n)))) {
    errors.push('preprocessing.log1p_columns must list feature names of this package.');
  }

  const rt = pkg.runtime || {};
  if (rt.type === 'linear') {
    if (!Array.isArray(rt.coefficients) || typeof rt.intercept !== 'number') errors.push('Linear runtime needs coefficients[] and intercept.');
  } else if (rt.type === 'onnx') {
    if (!rt.artifact || (!isNonEmpty(rt.artifact.path) && !isNonEmpty(rt.artifact.base64))) errors.push('ONNX runtime needs artifact.path or artifact.base64.');
    if (!Array.isArray(rt.inputs) || !rt.inputs.length) errors.push('ONNX runtime needs inputs[] with name, role and dtype.');
    if (!isNonEmpty(rt.output?.name)) errors.push('ONNX runtime needs output.name.');
  } else {
    errors.push('runtime.type must be "linear" or "onnx".');
  }

  const out = pkg.output || {};
  if (!Array.isArray(out.raw_classes) || out.raw_classes.length !== 2) unresolved.push('output.raw_classes must list the model’s two classes in the model’s own order.');
  const meaning = out.raw_class_meaning;
  if (!Array.isArray(meaning) || meaning.length !== 2 || meaning.filter((x) => x === 'suspicious').length !== 1 || meaning.filter((x) => x === 'legitimate').length !== 1) {
    unresolved.push('output.raw_class_meaning must map each raw class to "legitimate" or "suspicious" (exactly one each).');
  }
  if (out.score_dtype !== undefined && out.score_dtype !== 'float32') errors.push('output.score_dtype must be "float32" or absent.');
  if (!SCORE_SOURCES.includes(out.score_source)) errors.push(`output.score_source must be one of ${SCORE_SOURCES.join(', ')}.`);
  if (out.higher_is_suspicious !== true) unresolved.push('output.higher_is_suspicious must be true (the exported score must point toward the suspicious class).');
  if (!isNonEmpty(pkg.verification?.class_order_confirmed_by)) unresolved.push('verification.class_order_confirmed_by is empty: the model owner has not confirmed class order and score direction.');
  if (!Array.isArray(pkg.verification?.parity_examples) || pkg.verification.parity_examples.length === 0) {
    unresolved.push('verification.parity_examples is empty: preprocessing and inference cannot be checked against Python.');
  }

  const t = pkg.threshold;
  if (t !== null && t !== undefined) {
    if (!finite01(t.value)) errors.push('threshold.value must be a number from 0 to 1, or threshold must be null.');
    if (t.rule !== undefined && !['at_or_above', 'greater_than'].includes(t.rule)) errors.push('threshold.rule must be "at_or_above" (default) or "greater_than".');
    else if (!isNonEmpty(t.provided_by) || t.same_direction_and_scale_confirmed !== true) {
      notices.push('Threshold present but not confirmed by its owner for this score direction and scale, so it is not applied.');
    }
  }
  const expl = pkg.explanation?.method || 'none';
  if (!['linear_contributions', 'none'].includes(expl)) errors.push('explanation.method must be "linear_contributions" or "none".');
  if (expl === 'linear_contributions' && rt.type !== 'linear') errors.push('linear_contributions explanations are only supported for linear runtimes.');
  if (out.calibrated === true && !isNonEmpty(out.calibration_confirmed_by)) notices.push('output.calibrated is true but calibration_confirmed_by is empty, so the score is shown as uncalibrated.');
  return { errors, unresolved, notices };
}

function appliedThreshold(pkg) {
  const t = pkg.threshold;
  if (!t || !finite01(t.value) || !isNonEmpty(t.provided_by) || t.same_direction_and_scale_confirmed !== true) return null;
  return { value: t.value, origin: 'model_owner', provided_by: t.provided_by, strict: t.rule === 'greater_than' };
}

function summarize(pkg) {
  return {
    package_id: pkg.package_id,
    name: pkg.model?.name,
    family: pkg.model?.family,
    algorithm: pkg.model?.algorithm || null,
    owner: pkg.model?.owner || null,
    version: pkg.model?.version || null,
    task: pkg.task,
    dataset_id: pkg.dataset?.dataset_id,
    split_id: pkg.dataset?.split_id || null,
    feature_set: pkg.feature_set,
    input_kind: pkg.input?.kind || 'subject_body',
    runtime: pkg.runtime?.type,
    calibrated: pkg.output?.calibrated === true && isNonEmpty(pkg.output?.calibration_confirmed_by),
    threshold: appliedThreshold(pkg),
    explanation: pkg.explanation?.method || 'none',
    is_fixture: pkg.is_test_fixture === true,
    notes: typeof pkg.notes === 'string' && pkg.notes.trim() ? pkg.notes.trim() : null,
  };
}

const softmax = (v) => {
  const m = Math.max(...v);
  const e = v.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};

async function sha256Hex(bytes) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Load and verify a package. `host` = { loadArtifact(path) -> Uint8Array, getOrt() -> ort }.
 * Never throws: failures become a non-ready status with a human-readable reason.
 */
export async function loadModelPackage(pkg, host) {
  const summary = summarize(pkg || {});
  const model = { summary, status: 'ready', statusText: 'Ready', notices: [], parity: null, pkg };
  const { errors, unresolved, notices } = validatePackage(pkg);
  model.notices = notices;
  if (errors.length) return Object.assign(model, { status: 'invalid', statusText: errors.join(' ') });
  if (unresolved.length) return Object.assign(model, { status: 'unresolved', statusText: unresolved.join(' ') });

  const posIdx = pkg.output.raw_class_meaning.indexOf('suspicious');
  const pre = pkg.preprocessing;
  const rt = pkg.runtime;
  let session = null;
  let ort = null;
  let invVocab = null;

  if (rt.type === 'onnx') {
    try {
      ort = await host.getOrt();
      const bytes = rt.artifact.base64 ? b64ToBytes(rt.artifact.base64) : await host.loadArtifact(rt.artifact.path);
      if (rt.artifact.sha256) {
        const got = await sha256Hex(bytes);
        if (got !== rt.artifact.sha256) return Object.assign(model, { status: 'invalid', statusText: `ONNX artifact checksum mismatch (expected ${rt.artifact.sha256.slice(0, 12)}…, got ${got.slice(0, 12)}…).` });
      }
      session = await createOnnxSession(ort, bytes);
    } catch (e) {
      return Object.assign(model, { status: 'runtime_unavailable', statusText: `ONNX model could not be loaded: ${e.message || e}` });
    }
  }

  const orient = (p1) => (posIdx === 1 ? p1 : 1 - p1);

  /** Features for website models: from the URL extractor or from a supplied record. */
  function featureVector(input) {
    const names = pkg.input.feature_names;
    let values;
    if (pkg.input.kind === 'url_features' && !input.features) values = extractFeatures(input.url);
    else values = input.features || {};
    // cast_float32: the notebook cast the features to float32 first (astype(np.float32)), so every
    // step below rounds to float32 the way numpy does.
    const f = pre.cast_float32 ? Math.fround : (x) => x;
    const logCols = new Set(pre.log1p_columns || []);
    const vec = names.map((n) => {
      const v = Number(values[n]);
      if (!Number.isFinite(v)) throw Object.assign(new Error(`Feature ${n} is missing or not numeric.`), { code: 'missing_feature' });
      return logCols.has(n) ? f(Math.log1p(f(v))) : f(v);
    });
    const sc = pre.scaler;
    if (sc && sc.type === 'standard') return vec.map((x, i) => f(f(x - sc.mean[i]) / (sc.scale[i] || 1)));
    if (sc && sc.type !== 'none') throw new Error(`scaler ${sc.type} is not supported`);
    return vec;
  }

  function extractFeatures(url) {
    return pkg.input.extractor === HOST_FEATURES_ID ? extractHostFeatures(url).values : extractUrlFeatures(url).values;
  }

  function textFor(input) {
    return pkg.task === 'email' ? buildModelText(pkg.input, input) : String(input.url);
  }

  async function score(input) {
    if (rt.type === 'linear') {
      let x;
      let names;
      if (pre.type === 'sklearn_text_vectorizer') {
        x = vectorize(textFor(input), pre);
        names = (i) => {
          if (!invVocab) {
            invVocab = [];
            for (const [term, idx] of Object.entries(pre.vocabulary)) invVocab[idx] = term;
          }
          return invVocab[i];
        };
      } else if (pre.type === 'url_features' || pre.type === 'feature_record') {
        x = featureVector(input);
        names = (i) => pkg.input.feature_names[i];
      } else {
        throw new Error(`preprocessing ${pre.type} cannot feed a linear runtime`);
      }
      const { z, contributions } = linearLogit(rt.coefficients, rt.intercept, x);
      const s = orient(sigmoid(z));
      let attribution = null;
      if (pkg.explanation?.method === 'linear_contributions') {
        const sign = posIdx === 1 ? 1 : -1;
        const rawValues = pre.type === 'sklearn_text_vectorizer' ? null : (pkg.input.kind === 'url_features' && !input.features ? extractFeatures(input.url) : input.features);
        attribution = {
          method: 'linear_contributions',
          unit: 'logit',
          items: contributions
            .map((c) => ({
              feature: names(c.index),
              raw_value: rawValues ? rawValues[names(c.index)] : null,
              contribution: sign * c.contribution,
            }))
            .filter((c) => c.contribution !== 0)
            .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
            .slice(0, 8),
        };
      }
      return { score: s, attribution };
    }

    // ONNX
    const feeds = [];
    let tok = null;
    for (const inp of rt.inputs) {
      if (inp.role === 'text') feeds.push({ name: inp.name, dtype: 'string', dims: inp.dims || [1, 1], data: [textFor(input)] });
      else if (inp.role === 'features') { const v = featureVector(input); feeds.push({ name: inp.name, dtype: inp.dtype || 'float32', dims: [1, v.length], data: v }); }
      else if (['token_ids', 'attention_mask', 'length'].includes(inp.role)) {
        tok = tok || (pre.type === 'char_vocab_tokenizer' ? charTokenize(normalizeHttpHost(input.url), pre) : tokenizeToIds(textFor(input), pre));
        if (inp.role === 'token_ids') feeds.push({ name: inp.name, dtype: inp.dtype || 'int64', dims: [1, pre.max_length], data: tok.ids });
        if (inp.role === 'attention_mask') feeds.push({ name: inp.name, dtype: inp.dtype || 'int64', dims: [1, pre.max_length], data: tok.mask });
        if (inp.role === 'length') feeds.push({ name: inp.name, dtype: inp.dtype || 'int64', dims: [1], data: [tok.length] });
      } else throw new Error(`Unknown ONNX input role ${inp.role}`);
    }
    const raw = await runOnnx(ort, session, feeds, rt.output.name);
    let s;
    const src = pkg.output.score_source;
    if (src === 'probabilities') s = raw[posIdx];
    else if (src === 'softmax_of_logits') s = softmax(raw)[posIdx];
    else s = orient(sigmoid(raw[0]));
    // score_dtype float32: the notebook's scores (and a threshold taken from them) are float32 values.
    if (pkg.output.score_dtype === 'float32') s = Math.fround(s);
    return { score: s, attribution: null };
  }

  model.score = score;
  model.applicableTo = (input) => applicability(pkg, input);
  model.threshold = appliedThreshold(pkg);

  // Parity: every example must reproduce the Python score within tolerance.
  const tol = typeof pkg.verification.parity_tolerance === 'number' ? pkg.verification.parity_tolerance : 1e-4;
  const results = [];
  for (const ex of pkg.verification.parity_examples) {
    try {
      const { score: got } = await score(ex.input);
      let ok = Math.abs(got - ex.expected_score) <= tol;
      // expected_label: the owner's own decision for this example under the package threshold.
      const t = model.threshold;
      if (ok && Number.isInteger(ex.expected_label) && t) {
        const label = (t.strict ? got > t.value : got >= t.value) ? 1 : 0;
        if (label !== ex.expected_label) results.push({ ok: false, expected: `label ${ex.expected_label}`, got: `label ${label} (score ${got})` });
        else results.push({ ok, expected: ex.expected_score, got });
        continue;
      }
      results.push({ ok, expected: ex.expected_score, got });
    } catch (e) {
      results.push({ ok: false, expected: ex.expected_score, got: null, error: e.message });
    }
  }
  const failed = results.filter((r) => !r.ok);
  model.parity = { checked: results.length, failed: failed.length, tolerance: tol, first_failure: failed[0] || null };
  if (failed.length) {
    const f = failed[0];
    return Object.assign(model, {
      status: 'parity_failed',
      statusText: `${failed.length} of ${results.length} parity examples did not reproduce the Python score (expected ${f.expected}, got ${f.got ?? f.error}). The extension's preprocessing or runtime does not match the notebook, so this model is not used.`,
    });
  }
  model.statusText = `Ready — ${results.length} parity examples reproduced the Python scores (tolerance ${tol}).`;
  return model;
}

/**
 * Can this model score this input before a click?
 * input = { url, preloaded: {feature_set, label, values} | null, context }.
 * Returns { ok: true, basis, input } or { ok: false, code, text }.
 */
function applicability(pkg, input) {
  if (pkg.task === 'email') return { ok: true, basis: 'subject_body', input };
  const kind = pkg.input.kind;
  if (kind === 'url_string' && pkg.preprocessing?.url_normalizer === HOST_NORMALIZER_ID) return hostApplicability(input, () => normalizeHttpHost(input.url));
  if (kind === 'url_string') return { ok: true, basis: 'url_string', input: { url: input.url } };
  if (kind === 'url_features' && pkg.input.extractor === HOST_FEATURES_ID) return hostApplicability(input, () => extractHostFeatures(input.url).host);
  if (kind === 'url_features') {
    const avail = preclickAvailability(pkg.input.feature_names);
    if (avail.ok) return { ok: true, basis: 'url_features_computed', input: { url: input.url } };
    return fromPreloadedOr(pkg, input, avail.missing);
  }
  // feature_record: needs stored values for every feature.
  const avail = preclickAvailability(pkg.input.feature_names);
  return fromPreloadedOr(pkg, input, avail.missing.length ? avail.missing : [{ name: 'feature record', kind: 'lookup', why: 'model reads stored feature values' }]);
}

/** Host-only models read the link's host name; links without an http(s) host are not scored. */
function hostApplicability(input, readHost) {
  try {
    const host = readHost();
    return { ok: true, basis: 'url_hostname', host, input: { url: input.url } };
  } catch (e) {
    if (!e.code) throw e;
    return { ok: false, code: e.code, text: `${e.message} This model reads only the host name of a link, so it gives no score here.` };
  }
}

function fromPreloadedOr(pkg, input, missing) {
  const rec = input.preloaded;
  if (input.context === 'localhost_sim' && rec && rec.values) {
    const lacking = pkg.input.feature_names.filter((n) => !Number.isFinite(Number(rec.values[n])));
    if (lacking.length === 0) {
      return { ok: true, basis: 'preloaded_feature_record', record_label: rec.label || 'Preloaded feature record', input: { url: input.url, features: rec.values } };
    }
    return { ok: false, code: 'preloaded_incomplete', text: `The stored feature record for this link lacks ${lacking.length} feature(s) this model needs (e.g. ${lacking.slice(0, 3).join(', ')}).` };
  }
  const page = missing.filter((m) => m.kind === 'page');
  const other = missing.filter((m) => m.kind !== 'page');
  const parts = [];
  if (page.length) parts.push(`${page.length} page-content feature(s) such as ${page.slice(0, 3).map((m) => m.name).join(', ')} that can only be read by visiting the site`);
  if (other.length) parts.push(`${other.slice(0, 3).map((m) => `${m.name} (${m.why})`).join('; ')}`);
  return {
    ok: false,
    code: page.length ? 'requires_page_features' : 'requires_unavailable_features',
    text: `This ${pkg.feature_set} model needs ${parts.join(' and ')}. The extension never visits a link before you click, so this check is unavailable here.`,
  };
}

export { analyze as _analyzeForTests };
