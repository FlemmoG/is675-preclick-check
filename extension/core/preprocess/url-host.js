// Host-name inputs for Saurav's host-only URL models (PhiUSIIL_Host_Only_Extension_Check.ipynb).
// Everything works on the link text only: nothing is opened, fetched or resolved.
//
// normalizeHttpHost() reproduces his normalize_host():
//     parts = urllib.parse.urlsplit(raw_url.strip())
//     scheme must be http/https and parts.hostname must exist
//     return parts.hostname.lower().rstrip(".").removeprefix("www.")
// It follows Python's urlsplit, not the browser's URL parser, because that is what the models were
// trained on: an internationalized host stays in Unicode (the browser would show xn--…), and
// "0x7f.1" stays as written (the browser would turn it into 127.0.0.1).
// hostFeatures() reproduces his host_features(). Python twin: models/export/saurav_host_models.py;
// tests/unit/url-host.test.mjs checks both against tests/fixtures/url-host-golden.json.

import { pyStrip } from './text-cleaners.js';

export const HOST_NORMALIZER_ID = 'http-hostname/1';
export const HOST_FEATURES_ID = 'host-features/1';
export const HOST_FEATURE_NAMES = [
  'host_length', 'host_is_ip', 'host_dot_count', 'last_label_length',
  'letter_count', 'letter_ratio', 'digit_count', 'digit_ratio', 'special_count', 'special_ratio',
];

/** Thrown when a link has no host the models can read (Python's normalize_host raises here). */
export class HostError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const SCHEME = /^[A-Za-z][A-Za-z0-9+\-.]*$/;

/** urllib.parse.urlsplit(url).scheme and .netloc (CPython 3.12+ rules). */
function pyUrlsplit(url) {
  // urlsplit: lstrip WHATWG C0 control or space, then drop every tab, CR and LF.
  url = url.replace(/^[\x00-\x20]+/, '').replace(/[\t\r\n]/g, '');
  let scheme = '';
  const i = url.indexOf(':');
  if (i > 0 && SCHEME.test(url.slice(0, i))) {
    scheme = url.slice(0, i).toLowerCase();
    url = url.slice(i + 1);
  }
  let netloc = '';
  if (url.startsWith('//')) {
    let delim = url.length;
    for (const c of '/?#') {
      const w = url.indexOf(c, 2);
      if (w >= 0) delim = Math.min(delim, w);
    }
    netloc = url.slice(2, delim);
    const open = netloc.includes('[');
    const close = netloc.includes(']');
    if (open !== close) throw new HostError('invalid_url', 'The link is not a valid URL (unbalanced brackets in the host).');
    // Bracketed hosts are IPv6 literals. PhiUSIIL has none and Python validates them with
    // ipaddress; the extension does not score them rather than approximate that.
    if (open) throw new HostError('ipv6_host', 'The link points to an IPv6 address, which these host models were not trained on.');
  }
  // _checknetloc: a non-ASCII host must not turn into URL delimiters under NFKC.
  if (netloc && /[^\x00-\x7f]/.test(netloc)) {
    const n = netloc.replace(/[@:#?]/g, '');
    const n2 = n.normalize('NFKC');
    if (n !== n2 && /[/?#@:]/.test(n2)) throw new HostError('invalid_url', 'The link is not a valid URL (its host changes under Unicode normalization).');
  }
  return { scheme, netloc };
}

/** Saurav's normalize_host(). Returns the host string or throws HostError. */
export function normalizeHttpHost(raw) {
  const { scheme, netloc } = pyUrlsplit(pyStrip(String(raw)));
  // .hostname: text after the last "@", up to the first ":"; None when empty.
  const hostinfo = netloc.slice(netloc.lastIndexOf('@') + 1);
  const colon = hostinfo.indexOf(':');
  const hostname = colon >= 0 ? hostinfo.slice(0, colon) : hostinfo;
  if ((scheme !== 'http' && scheme !== 'https') || !hostname) {
    throw new HostError('not_http_url', 'The link is not an absolute http(s) address with a host name.');
  }
  let host = hostname.toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  return host;
}

// Python str predicates, per code point (checked against Python over every code point):
// isalpha == \p{L}; isalnum == \p{L} or \p{N}; isdigit == \p{Nd} plus Numeric_Type=Digit below.
const IS_ALPHA = /\p{L}/u;
const IS_ALNUM = /[\p{L}\p{N}]/u;
const IS_DIGIT = /[\p{Nd}\u{b2}-\u{b3}\u{b9}\u{1369}-\u{1371}\u{19da}\u{2070}\u{2074}-\u{2079}\u{2080}-\u{2089}\u{2460}-\u{2468}\u{2474}-\u{247c}\u{2488}-\u{2490}\u{24ea}\u{24f5}-\u{24fd}\u{24ff}\u{2776}-\u{277e}\u{2780}-\u{2788}\u{278a}-\u{2792}\u{10a40}-\u{10a43}\u{10e60}-\u{10e68}\u{11052}-\u{1105a}\u{1f100}-\u{1f10a}]/u;
// ipaddress.ip_address() on a host without ":" accepts only dotted-quad IPv4 with ASCII digits,
// each octet 0-255 and no leading zeros.
const OCTET = '(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])';
const IPV4 = new RegExp(`^${OCTET}(?:\\.${OCTET}){3}$`);

/** Saurav's host_features() on a normalized host. Throws HostError for an empty host (Python divides by zero). */
export function hostFeatures(host) {
  const chars = Array.from(host);
  const length = chars.length;
  if (!length) throw new HostError('empty_host', 'Nothing is left of the host name after normalization.');
  const isIp = IPV4.test(host) ? 1 : 0;
  let letters = 0;
  let digits = 0;
  let special = 0;
  for (const c of chars) {
    if (IS_ALPHA.test(c)) letters++;
    if (IS_DIGIT.test(c)) digits++;
    if (!IS_ALNUM.test(c)) special++;
  }
  return {
    host_length: length,
    host_is_ip: isIp,
    host_dot_count: isIp ? 0 : chars.filter((c) => c === '.').length,
    last_label_length: isIp ? 0 : Array.from(host.slice(host.lastIndexOf('.') + 1)).length,
    letter_count: letters, letter_ratio: letters / length,
    digit_count: digits, digit_ratio: digits / length,
    special_count: special, special_ratio: special / length,
  };
}

/** Feature extractor for packages with input.extractor = "host-features/1". */
export function extractHostFeatures(url) {
  const host = normalizeHttpHost(url);
  return { values: hostFeatures(host), host };
}
