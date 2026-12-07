// Pre-click URL features ("preclick-url-v1").
//
// Computed ONLY from the destination URL string. Nothing here fetches, resolves, or visits the URL.
// The Python twin lives at models/export/preclick_url_features.py and must stay identical:
// tests/unit/url-features.test.mjs checks both against tests/fixtures/url-features-golden.json.
//
// The feature names follow PhiUSIIL column names where the definition is reproducible from the
// URL string alone. PhiUSIIL's stored columns do NOT always equal these recomputed values (see
// docs/phiusiil-url-feature-findings.md), so a model trained on the stored columns will fail
// the parity check and be shown as unavailable rather than silently fed different inputs.

export const EXTRACTOR_ID = 'preclick-url-v1';

/** Features this extractor can compute before a click, in canonical order. */
export const PRECLICK_URL_FEATURES = [
  'URLLength',
  'DomainLength',
  'IsDomainIP',
  'TLDLength',
  'NoOfSubDomain',
  'HasObfuscation',
  'NoOfObfuscatedChar',
  'ObfuscationRatio',
  'NoOfLettersInURL',
  'LetterRatioInURL',
  'NoOfDegitsInURL',
  'DegitRatioInURL',
  'NoOfEqualsInURL',
  'NoOfQMarkInURL',
  'NoOfAmpersandInURL',
  'NoOfOtherSpecialCharsInURL',
  'SpacialCharRatioInURL',
  'IsHTTPS',
];

/**
 * PhiUSIIL features that cannot be produced before a click, with the reason shown in the UI.
 * `kind: 'page'` needs the destination page's HTML; `kind: 'lookup'` needs an external list or
 * dataset-derived table that the extension does not have.
 */
export const NOT_PRECLICK = {
  URLSimilarityIndex: { kind: 'lookup', why: 'needs the dataset authors’ list of top legitimate URLs' },
  TLDLegitimateProb: { kind: 'lookup', why: 'needs the dataset authors’ TLD probability table' },
  URLCharProb: { kind: 'lookup', why: 'needs the dataset authors’ character probability table' },
  CharContinuationRate: { kind: 'lookup', why: 'definition could not be reproduced from the URL string' },
  TLD: { kind: 'categorical', why: 'categorical text column; needs the training-time encoding' },
  Domain: { kind: 'categorical', why: 'raw text column' },
  URL: { kind: 'categorical', why: 'raw text column' },
  Title: { kind: 'page', why: 'read from the destination page' },
};
for (const f of [
  'LineOfCode', 'LargestLineLength', 'HasTitle', 'DomainTitleMatchScore', 'URLTitleMatchScore',
  'HasFavicon', 'Robots', 'IsResponsive', 'NoOfURLRedirect', 'NoOfSelfRedirect', 'HasDescription',
  'NoOfPopup', 'NoOfiFrame', 'HasExternalFormSubmit', 'HasSocialNet', 'HasSubmitButton',
  'HasHiddenFields', 'HasPasswordField', 'Bank', 'Pay', 'Crypto', 'HasCopyrightInfo', 'NoOfImage',
  'NoOfCSS', 'NoOfJS', 'NoOfSelfRef', 'NoOfEmptyRef', 'NoOfExternalRef',
]) {
  NOT_PRECLICK[f] = { kind: 'page', why: 'read from the destination page' };
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** Round half up to 3 decimals. Python's round() uses banker's rounding, so both twins use this formula instead. */
export function round3(x) {
  // Both implementations use: floor(x * 1000 + 0.5) / 1000 (round-half-up), documented in the contract.
  return Math.floor(x * 1000 + 0.5) / 1000;
}

function isAsciiLetter(c) { return c >= 'a' && c <= 'z'; }
function isDigit(c) { return c >= '0' && c <= '9'; }

/**
 * Split a URL string without using the WHATWG URL parser (which normalises and percent-decodes),
 * so the result is byte-for-byte reproducible in Python.
 */
export function splitUrl(raw) {
  const url = String(raw).trim().toLowerCase();
  const m = /^([a-z][a-z0-9+.-]*):\/\//.exec(url);
  const scheme = m ? m[1] : '';
  const afterScheme = m ? url.slice(m[0].length) : url;
  let authority = afterScheme.split(/[/?#]/, 1)[0];
  const at = authority.lastIndexOf('@');
  if (at >= 0) authority = authority.slice(at + 1);
  let host = authority;
  if (host.startsWith('[')) {
    host = host.slice(0, host.indexOf(']') + 1);
  } else {
    host = host.split(':', 1)[0];
  }
  return { url, scheme, afterScheme, host };
}

/** Returns { values: {name: number}, domain, tld } for every feature in PRECLICK_URL_FEATURES. */
export function extractUrlFeatures(raw) {
  const { url, scheme, afterScheme, host } = splitUrl(raw);
  const len = Array.from(url).length; // code points, same as Python len()
  const labels = host.startsWith('[') ? [host] : host.split('.');
  const tld = host.startsWith('[') ? '' : labels[labels.length - 1];
  const isIp = IPV4.test(host) || host.startsWith('[');

  let letters = 0, digits = 0, eq = 0, qm = 0, amp = 0, other = 0;
  for (const c of url) {
    if (isDigit(c)) digits++;
    else if (c === '=') eq++;
    else if (c === '?') qm++;
    else if (c === '&') amp++;
  }
  for (const c of afterScheme) {
    if (isAsciiLetter(c)) letters++;
    else if (!isDigit(c) && c !== '=' && c !== '?' && c !== '&') other++;
  }
  const obf = (url.match(/%[0-9a-f]{2}/g) || []).length;
  const safeDiv = (a) => (len > 0 ? round3(a / len) : 0);

  const values = {
    URLLength: len,
    DomainLength: Array.from(host).length,
    IsDomainIP: isIp ? 1 : 0,
    TLDLength: Array.from(tld).length,
    NoOfSubDomain: Math.max(0, (host.match(/\./g) || []).length - 1),
    HasObfuscation: obf > 0 ? 1 : 0,
    NoOfObfuscatedChar: obf,
    ObfuscationRatio: safeDiv(obf),
    NoOfLettersInURL: letters,
    LetterRatioInURL: safeDiv(letters),
    NoOfDegitsInURL: digits,
    DegitRatioInURL: safeDiv(digits),
    NoOfEqualsInURL: eq,
    NoOfQMarkInURL: qm,
    NoOfAmpersandInURL: amp,
    NoOfOtherSpecialCharsInURL: other,
    SpacialCharRatioInURL: safeDiv(other),
    IsHTTPS: scheme === 'https' ? 1 : 0,
  };
  return { values, domain: host, tld };
}

/**
 * Check which of a model's required features can be supplied before a click.
 * Returns { ok, missing: [{name, kind, why}] }.
 */
export function preclickAvailability(featureNames) {
  const missing = [];
  for (const name of featureNames) {
    if (PRECLICK_URL_FEATURES.includes(name)) continue;
    const info = NOT_PRECLICK[name] || { kind: 'unknown', why: 'not produced by the pre-click URL extractor' };
    missing.push({ name, ...info });
  }
  return { ok: missing.length === 0, missing };
}
