// Named text cleaners that reproduce a team notebook's own cleaning function exactly.
// A package opts in with input.field_cleaner = "<id>"; the cleaner runs on subject and body
// separately, before the template joins them. Each cleaner has a Python twin in
// models/export/text_cleaners.py, and tests/unit/text-cleaners.test.mjs checks both against a
// golden file generated from the Python twin.

import { HTML5, INVALID_CHARREFS, INVALID_CODEPOINTS } from './html-entities.js';

// ---- Python `re` character classes, written out for JS (verified over every code point) --------
// \w (str patterns) == [\p{L}\p{N}_];  \d == \p{Nd};  \s == str.isspace() characters.
const W = '\\p{L}\\p{N}_';
const S = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const NS = `[^${S}]`;
const B = `(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`; // Python's Unicode \b
// Under re.IGNORECASE Python's [a-z] also matches U+0130 (İ) and U+0131 (ı); JS /iu does not.
const AZ_I = 'a-z\\u0130\\u0131';

// ---- html.unescape (Python 3 html module, HTML5 rules) ------------------------------------------
const INVALID_CP = new Set(INVALID_CODEPOINTS);
const CHARREF = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu;

function replaceCharref(_, s) {
  if (s[0] === '#') {
    const digits = s[1] === 'x' || s[1] === 'X' ? s.slice(2).replace(/;+$/, '') : s.slice(1).replace(/;+$/, '');
    const num = parseInt(digits, s[1] === 'x' || s[1] === 'X' ? 16 : 10);
    if (Object.prototype.hasOwnProperty.call(INVALID_CHARREFS, num)) return INVALID_CHARREFS[num];
    if ((num >= 0xd800 && num <= 0xdfff) || num > 0x10ffff) return '�';
    if (INVALID_CP.has(num)) return '';
    return String.fromCodePoint(num);
  }
  if (Object.prototype.hasOwnProperty.call(HTML5, s)) return HTML5[s];
  const cps = Array.from(s);
  for (let x = cps.length - 1; x > 1; x--) {
    const prefix = cps.slice(0, x).join('');
    if (Object.prototype.hasOwnProperty.call(HTML5, prefix)) return HTML5[prefix] + cps.slice(x).join('');
  }
  return '&' + s;
}

export function htmlUnescape(s) {
  if (!s.includes('&')) return s;
  return s.replace(CHARREF, replaceCharref);
}

// ---- is675-email-clean/1: Arham's clean_text (IS675_Email_Prep_and_Classic_ML.ipynb) -----------
const R = {
  HTML_TAG: new RegExp(`<[${S}]*/?[${S}]*[${AZ_I}][${AZ_I}0-9]*[^<>]{0,300}>`, 'giu'),
  URL_SPACED: new RegExp(`(?:https?[${S}]:[${S}]/[${S}]/[${S}]|www[${S}]\\.[${S}])${NS}+(?:[${S}][./\\-_?=&~%#:][${S}]${NS}+)*`, 'giu'),
  URL_STRICT: new RegExp(`(?:https?://|www\\.)[^${S}<>"']+`, 'giu'),
  EMAIL_SPACED: new RegExp(`[${W}.+\\-]+[${S}]@[${S}][${W}\\-]+(?:[${S}]\\.[${S}][${W}\\-]+)*`, 'gu'),
  EMAIL_STRICT: new RegExp(`[${W}.+\\-]+@[${W}\\-]+(?:\\.[${W}\\-]+)+`, 'gu'),
  MONEY: new RegExp(`[$£€][${S}]?\\p{Nd}[\\p{Nd},.${S}]*\\p{Nd}|[$£€][${S}]?\\p{Nd}|${B}\\p{Nd}[\\p{Nd},.]*[${S}]?(?:usd|dollars?|euros?|pounds?)${B}`, 'giu'),
  CONTRACTION: new RegExp(`[${S}]*'[${S}]*(s|t|re|ve|ll|d|m)${B}`, 'gu'),
  NUMBER: /\p{Nd}+/gu,
  NON_WORD: new RegExp(`[^a-z${S}]`, 'gu'),
  SPACES: new RegExp(`[${S}]+`, 'gu'),
  STRIP: new RegExp(`^[${S}]+|[${S}]+$`, 'gu'),
};

function cleanIs675Email(text) {
  let t = htmlUnescape(String(text));
  t = t.replace(R.HTML_TAG, ' ');
  t = t.replace(R.URL_SPACED, ' urltoken ');
  t = t.replace(R.URL_STRICT, ' urltoken ');
  t = t.replace(R.EMAIL_SPACED, ' emailtoken ');
  t = t.replace(R.EMAIL_STRICT, ' emailtoken ');
  t = t.replace(R.MONEY, ' moneytoken ');
  t = t.toLowerCase();
  t = t.replace(R.CONTRACTION, '$1');
  t = t.replace(R.NUMBER, ' numtoken ');
  t = t.replace(R.NON_WORD, ' ');
  return t.replace(R.SPACES, ' ').replace(R.STRIP, '');
}

/** Python str.strip() with no arguments. */
export function pyStrip(text) {
  return String(text).replace(R.STRIP, '');
}

export const FIELD_CLEANERS = {
  'is675-email-clean/1': cleanIs675Email,
};

export function supportedFieldCleaner(id) {
  return Object.prototype.hasOwnProperty.call(FIELD_CLEANERS, id);
}
