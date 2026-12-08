// Text preprocessing that reproduces what the team's Python pipelines do at inference time.
// Every supported option is listed in models/MODEL_PACKAGE_CONTRACT.md. Anything else makes the
// package invalid (shown as "unsupported preprocessing") instead of being approximated.

import { FIELD_CLEANERS, pyStrip } from './text-cleaners.js';

const WORD_PATTERNS = {
  // scikit-learn default token_pattern: (?u)\b\w\w+\b  -> maximal runs of 2+ word characters
  '(?u)\\b\\w\\w+\\b': /[\p{L}\p{N}_]{2,}/gu,
  '(?u)\\b\\w+\\b': /[\p{L}\p{N}_]+/gu,
  '\\b\\w\\w+\\b': /[\p{L}\p{N}_]{2,}/gu,
  '\\b\\w+\\b': /[\p{L}\p{N}_]+/gu,
};

export function supportedTokenPattern(p) {
  return Object.prototype.hasOwnProperty.call(WORD_PATTERNS, p);
}

/** Build the model's input text from the normalized message, e.g. "{subject} {body}". */
export function buildText(template, message) {
  return String(template).replace(/\{(subject|body)\}/g, (_, k) => (k === 'subject' ? message.subject : message.body_text) || '');
}

/**
 * Model input text for an email package: optional named field cleaner on subject and body
 * separately (input.field_cleaner), then the template, then optional Python str.strip()
 * (input.strip_joined). Mirrors build_text in models/export/preclick_export.py.
 */
export function buildModelText(inputCfg, message) {
  const clean = inputCfg.field_cleaner ? FIELD_CLEANERS[inputCfg.field_cleaner] : null;
  if (inputCfg.field_cleaner && !clean) throw new Error(`field_cleaner ${inputCfg.field_cleaner} is not supported`);
  const fields = clean ? { subject: clean(message.subject || ''), body_text: clean(message.body_text || '') } : message;
  const text = buildText(inputCfg.template, fields);
  return inputCfg.strip_joined ? pyStrip(text) : text;
}

function stripAccents(text, mode) {
  if (!mode) return text;
  if (mode === 'unicode') return text.normalize('NFKD').replace(/\p{Mn}/gu, '');
  if (mode === 'ascii') return text.normalize('NFKD').replace(/[^\x00-\x7F]/g, '');
  throw new Error(`strip_accents=${mode} is not supported`);
}

function wordNgrams(tokens, [minN, maxN]) {
  if (maxN === 1) return tokens;
  const out = minN === 1 ? tokens.slice() : [];
  const start = minN === 1 ? 2 : minN;
  for (let n = start; n <= Math.min(maxN, tokens.length); n++) {
    for (let i = 0; i + n <= tokens.length; i++) out.push(tokens.slice(i, i + n).join(' '));
  }
  return out;
}

function charWbNgrams(text, [minN, maxN]) {
  const t = text.replace(/\s\s+/g, ' ');
  const out = [];
  for (const word of t.split(/\s+/).filter(Boolean)) {
    const w = Array.from(` ${word} `);
    for (let n = minN; n <= maxN; n++) {
      let offset = 0;
      out.push(w.slice(offset, offset + n).join(''));
      while (offset + n < w.length) {
        offset += 1;
        out.push(w.slice(offset, offset + n).join(''));
      }
      if (offset === 0) break; // word shorter than n
    }
  }
  return out;
}

function charNgrams(text, [minN, maxN]) {
  const chars = Array.from(text.replace(/\s\s+/g, ' '));
  const out = [];
  for (let n = minN; n <= Math.min(maxN, chars.length); n++) {
    for (let i = 0; i + n <= chars.length; i++) out.push(chars.slice(i, i + n).join(''));
  }
  return out;
}

/** Terms produced by a scikit-learn CountVectorizer / TfidfVectorizer analyzer. */
export function analyze(text, cfg) {
  let t = stripAccents(text, cfg.strip_accents || null);
  if (cfg.lowercase !== false) t = t.toLowerCase();
  const ngram = cfg.ngram_range || [1, 1];
  const analyzer = cfg.analyzer || 'word';
  if (analyzer === 'word') {
    const re = WORD_PATTERNS[cfg.token_pattern || '(?u)\\b\\w\\w+\\b'];
    if (!re) throw new Error(`token_pattern ${cfg.token_pattern} is not supported`);
    let tokens = t.match(new RegExp(re.source, re.flags)) || [];
    if (cfg.stop_words && cfg.stop_words.length) {
      const stop = new Set(cfg.stop_words);
      tokens = tokens.filter((w) => !stop.has(w));
    }
    return wordNgrams(tokens, ngram);
  }
  if (analyzer === 'char_wb') return charWbNgrams(t, ngram);
  if (analyzer === 'char') return charNgrams(t, ngram);
  throw new Error(`analyzer ${analyzer} is not supported`);
}

/**
 * Sparse TF-IDF / count vector, same as vectorizer.transform([text]) in scikit-learn.
 * Returns Map(index -> value).
 */
export function vectorize(text, cfg) {
  const vocab = cfg.vocabulary; // { term: index }
  const counts = new Map();
  for (const term of analyze(text, cfg)) {
    const idx = vocab[term];
    if (idx === undefined) continue;
    counts.set(idx, (counts.get(idx) || 0) + 1);
  }
  const vec = new Map();
  for (const [idx, c] of counts) {
    let v = cfg.binary ? 1 : c;
    if (cfg.sublinear_tf) v = 1 + Math.log(v);
    if (cfg.idf) v *= cfg.idf[idx];
    vec.set(idx, v);
  }
  const norm = cfg.norm === undefined ? null : cfg.norm;
  if (norm === 'l2' || norm === 'l1') {
    let s = 0;
    for (const v of vec.values()) s += norm === 'l2' ? v * v : Math.abs(v);
    const d = norm === 'l2' ? Math.sqrt(s) : s;
    if (d > 0) for (const [k, v] of vec) vec.set(k, v / d);
  } else if (norm !== null) {
    throw new Error(`norm=${norm} is not supported`);
  }
  return vec;
}

/**
 * Character-vocabulary tokenizer (Saurav's encode_hosts): one id per code point of the first
 * max_length code points, unknown -> unk_id, padded with pad_id on the right. An empty text is all
 * padding: encode_hosts means to write [unk_id] there, but assigns it to a zero-length slice.
 */
export function charTokenize(text, cfg) {
  const L = cfg.max_length;
  const chars = Array.from(text).slice(0, L);
  const ids = chars.map((c) => (Object.prototype.hasOwnProperty.call(cfg.vocab, c) ? cfg.vocab[c] : cfg.unk_id));
  const length = ids.length;
  return {
    ids: ids.concat(new Array(L - length).fill(cfg.pad_id)),
    mask: new Array(length).fill(1).concat(new Array(L - length).fill(0)),
    length,
    tokens: chars,
  };
}

/** Word-vocabulary tokenizer for PyTorch text models exported to ONNX. */
export function tokenizeToIds(text, cfg) {
  let t = cfg.lowercase === false ? text : text.toLowerCase();
  const re = WORD_PATTERNS[cfg.token_pattern || '(?u)\\b\\w+\\b'];
  if (!re) throw new Error(`token_pattern ${cfg.token_pattern} is not supported`);
  const tokens = t.match(new RegExp(re.source, re.flags)) || [];
  let ids = tokens.map((w) => (cfg.vocab[w] !== undefined ? cfg.vocab[w] : cfg.unk_id));
  const L = cfg.max_length;
  if (ids.length > L) ids = cfg.truncation === 'start' ? ids.slice(ids.length - L) : ids.slice(0, L);
  const realLen = ids.length;
  const pad = new Array(L - ids.length).fill(cfg.pad_id);
  const padded = cfg.padding === 'start' ? pad.concat(ids) : ids.concat(pad);
  const mask = cfg.padding === 'start'
    ? new Array(L - realLen).fill(0).concat(new Array(realLen).fill(1))
    : new Array(realLen).fill(1).concat(new Array(L - realLen).fill(0));
  return { ids: padded, mask, length: realLen, tokens };
}
