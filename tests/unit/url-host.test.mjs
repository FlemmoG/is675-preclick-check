// Saurav's host-only URL models: the extension's normalize_host, host_features and encode_hosts must
// match the Python twin (models/export/saurav_host_models.py) on every golden case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeHttpHost, hostFeatures, HostError } from '../../extension/core/preprocess/url-host.js';
import { charTokenize } from '../../extension/core/preprocess/text.js';
import { finalizeCheck } from '../../extension/core/engine.js';

const golden = JSON.parse(readFileSync(new URL('../fixtures/url-host-golden.json', import.meta.url), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL(`../../extension/models/${golden.vocab_from}/package.json`, import.meta.url), 'utf8'));
const pre = pkg.preprocessing;

function jsHost(url) {
  try {
    return { host: normalizeHttpHost(url) };
  } catch (e) {
    if (!(e instanceof HostError)) throw e;
    return { host: null, code: e.code };
  }
}

test('normalized host, features and token ids reproduce the Python golden file', () => {
  const bad = [];
  let ipv6 = 0;
  for (const c of golden.cases) {
    const js = jsHost(c.url);
    if (js.code === 'ipv6_host') {
      // Documented gap: bracketed IPv6 hosts are not scored. Python may or may not accept them.
      assert.ok(c.url.includes('['), c.url);
      ipv6++;
      continue;
    }
    if (js.host !== c.host) { bad.push({ url: c.url, py: c.host, js: js.host, code: js.code }); continue; }
    if (c.host === null) continue;
    const ids = charTokenize(c.host, pre).ids;
    if (ids.slice(0, c.ids.length).join(',') !== c.ids.join(',') || ids.slice(c.ids.length).some((x) => x !== pre.pad_id)) bad.push({ url: c.url, ids: true });
    if (c.features) {
      const f = hostFeatures(c.host);
      for (const [k, v] of Object.entries(c.features)) {
        if (f[k] !== v) bad.push({ url: c.url, feature: k, py: v, js: f[k] });
      }
    }
  }
  assert.equal(bad.length, 0, `${bad.length} mismatches of ${golden.cases.length}; first: ${JSON.stringify(bad.slice(0, 3))}`);
  assert.ok(golden.cases.length > 3000);
  assert.ok(ipv6 < 100);
});

test('host normalization follows Saurav\'s normalize_host', () => {
  assert.equal(normalizeHttpHost('https://www.csulb.edu/academic-affairs'), 'csulb.edu');
  assert.equal(normalizeHttpHost('HTTPS://WWW.Example.COM./Path'), 'example.com');
  assert.equal(normalizeHttpHost('https://user@evil.example:8443/x'), 'evil.example');
  assert.equal(normalizeHttpHost('https://www.www.example.com'), 'www.example.com', 'only one www. is removed');
  assert.equal(normalizeHttpHost('https://bücher.example/'), 'bücher.example', 'Unicode host stays as written, like Python');
  assert.equal(jsHost('mailto:someone@example.com').code, 'not_http_url');
  assert.equal(jsHost('www.no-scheme.example/a').code, 'not_http_url');
  assert.equal(jsHost('https://[2001:db8::1]/').code, 'ipv6_host');
});

test('host features: IPv4 hosts have no dot count or last label', () => {
  const f = hostFeatures('192.168.10.5');
  assert.equal(f.host_is_ip, 1);
  assert.equal(f.host_dot_count, 0);
  assert.equal(f.last_label_length, 0);
  assert.equal(hostFeatures('010.1.1.1').host_is_ip, 0, 'leading zeros are not an IP address for Python');
  assert.throws(() => hostFeatures(''), HostError);
});

test('long hosts keep the first max_length characters; an empty host is all padding, as in Python', () => {
  const t = charTokenize('a'.repeat(300), pre);
  assert.equal(t.ids.length, pre.max_length);
  assert.equal(t.length, pre.max_length);
  assert.equal(t.ids.filter((x) => x === pre.pad_id).length, 0);
  const e = charTokenize('', pre);
  assert.ok(e.ids.every((x) => x === pre.pad_id));
  assert.equal(e.length, 0);
});

test('a "greater_than" threshold treats a tie as below threshold', () => {
  const strict = { value: 0.5, origin: 'model_owner', provided_by: 'Saurav', strict: true };
  assert.equal(finalizeCheck({ status: 'scored', score: 0.5, threshold: strict }).decision, 'below_threshold');
  assert.equal(finalizeCheck({ status: 'scored', score: 0.5000001, threshold: strict }).decision, 'meets_threshold');
  assert.equal(finalizeCheck({ status: 'scored', score: 0.5, threshold: { ...strict, strict: false } }).decision, 'meets_threshold');
});
