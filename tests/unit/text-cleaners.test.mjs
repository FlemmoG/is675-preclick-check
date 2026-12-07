// The JS text cleaners must reproduce their Python twins (models/export/text_cleaners.py) exactly:
// a single differing character changes the TF-IDF vector or the token ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIELD_CLEANERS, htmlUnescape, pyStrip } from '../../extension/core/preprocess/text-cleaners.js';
import { buildModelText } from '../../extension/core/preprocess/text.js';
import { validatePackage } from '../../extension/core/model-package.js';
import { createTeamProvider } from '../../extension/core/providers/team-provider.js';

const golden = JSON.parse(readFileSync(new URL('../fixtures/text-cleaner-golden.json', import.meta.url), 'utf8'));

test('every named cleaner reproduces the Python golden file', () => {
  for (const [id, cases] of Object.entries(golden)) {
    const clean = FIELD_CLEANERS[id];
    assert.ok(clean, `cleaner ${id} exists`);
    const bad = cases.filter((c) => clean(c.in) !== c.out);
    assert.equal(bad.length, 0, `${bad.length} mismatches, first: ${JSON.stringify(bad[0])}`);
  }
});

test('htmlUnescape follows Python html.unescape (HTML5 rules)', () => {
  assert.equal(htmlUnescape('&amp; &lt;b&gt; &#65;&#x42;'), '& <b> AB');
  assert.equal(htmlUnescape('&#x80;'), '€'); // windows-1252 remap
  assert.equal(htmlUnescape('&#0;'), '�');
  assert.equal(htmlUnescape('&#xD800;'), '�');
  assert.equal(htmlUnescape('&#1;'), ''); // invalid code point is dropped
  assert.equal(htmlUnescape('&notit;'), '¬it;'); // longest legacy prefix
  assert.equal(htmlUnescape('&AMP'), '&');
  assert.equal(htmlUnescape('&nosuchentity;'), '&nosuchentity;');
});

test('buildModelText cleans subject and body separately, then joins and strips', () => {
  const cfg = { template: '{subject} {body}', field_cleaner: 'is675-email-clean/1', strip_joined: true };
  assert.equal(buildModelText(cfg, { subject: "Don't miss", body_text: 'Visit http://x.example now: $5,000!' }), 'dont miss visit urltoken now moneytoken');
  assert.equal(buildModelText(cfg, { subject: '', body_text: 'Hello' }), 'hello');
  assert.equal(buildModelText(cfg, { subject: 'Hello', body_text: '' }), 'hello');
  assert.equal(buildModelText({ template: '{subject} {body}' }, { subject: 'A', body_text: 'B' }), 'A B');
  assert.equal(pyStrip('\x1c a \x85'), 'a');
});

test('a package naming an unknown field cleaner is invalid', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../extension/models/arham-email-logreg/package.json', import.meta.url), 'utf8'));
  assert.equal(validatePackage(pkg).errors.length, 0);
  pkg.input.field_cleaner = 'notebook-custom/9';
  assert.match(validatePackage(pkg).errors.join(' '), /field_cleaner/);
});

test('team models never see the [demo:<id>] test token', async () => {
  const seen = [];
  const model = {
    status: 'ready', statusText: 'Ready', parity: null, threshold: null,
    summary: { package_id: 'probe', name: 'Probe', task: 'email', family: 'classical_ml', feature_set: 'email_text' },
    async score(input) { seen.push(input); return { score: 0.1, attribution: null }; },
  };
  const provider = createTeamProvider({ models: [model], disabled: new Set() });
  await provider.emailChecks({ subject: '[demo:main-suspicious] Renew your session', body_text: 'Body [DEMO:no-link] text' });
  assert.equal(seen[0].subject, 'Renew your session');
  assert.equal(seen[0].body_text, 'Body   text');
});
