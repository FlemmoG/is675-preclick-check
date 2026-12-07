import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isInertDestination, parseBody, validateMessageInput } from '../../mailbox/public/js/mail-core.js';

test('only reserved or local destinations are allowed in demo messages', () => {
  for (const ok of ['https://x.example/a', 'http://a.test', 'https://b.invalid/', 'http://localhost:4675/previews/x.html', 'mailto:a@b.example']) assert.equal(isInertDestination(ok).ok, true, ok);
  for (const bad of ['https://google.com', 'https://example.com', 'javascript:alert(1)', 'ftp://x.example', 'not a url']) assert.equal(isInertDestination(bad).ok, false, bad);
});

test('body link markup is parsed into numbered links', () => {
  const p = parseBody('Hi\n\nGo [here](https://a.example/x) or [there](https://b.example).');
  const links = p.flat().filter((x) => x.type === 'link');
  assert.deepEqual(links.map((l) => [l.id, l.text, l.href]), [['l1', 'here', 'https://a.example/x'], ['l2', 'there', 'https://b.example']]);
});

test('every seeded message is valid and contains no scores', () => {
  const seed = JSON.parse(readFileSync(new URL('../../mailbox/seed/messages.json', import.meta.url), 'utf8'));
  for (const m of seed.messages) {
    const v = validateMessageInput(m);
    assert.equal(v.ok, true, `${m.id}: ${v.errors.join(' ')}`);
    const keys = [];
    JSON.stringify(m, (k, v) => { keys.push(k); return v; });
    assert.ok(!keys.some((k) => /^(score|positive_score|threshold|predicted_label|decision)$/i.test(k)), `${m.id} should not carry score fields`);
  }
});

test('real-looking link domains are rejected with a clear reason', () => {
  const v = validateMessageInput({ from_name: 'a', subject: 's', body: '[x](https://bank.com/login)' });
  assert.equal(v.ok, false);
  assert.match(v.errors[0], /reserved/);
});
