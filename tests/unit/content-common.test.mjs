import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../extension/content/common.js';

const PHD = globalThis.PHD;

test('Safe Links wrappers are decoded locally to the original destination', () => {
  const href = 'https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fnorthbridge-sso-renewal.example%2Fsession%2Fverify%3Fref%3Dit-desk&data=05%7C02&sdata=abc&reserved=0';
  const r = PHD.resolveDestination(href);
  assert.equal(r.destination, 'https://northbridge-sso-renewal.example/session/verify?ref=it-desk');
  assert.equal(r.destination_source, 'safelinks_decoded');
  assert.equal(r.scheme, 'https:');
});

test('plain links, originalsrc and mailto', () => {
  assert.equal(PHD.resolveDestination('https://a.example/x').destination_source, 'href');
  const o = PHD.resolveDestination('https://tracking.example/r?1', { originalsrc: 'https://real.example/' });
  assert.equal(o.destination, 'https://real.example/');
  assert.equal(PHD.resolveDestination('mailto:x@y.example').scheme, 'mailto:');
});

test('a safelinks host lookalike is not decoded', () => {
  const r = PHD.resolveDestination('https://safelinks.protection.outlook.com.evil.example/?url=https%3A%2F%2Fgood.example');
  assert.equal(r.destination_source, 'href');
  assert.match(r.destination, /evil\.example/);
});

test('normalize drops simulation-only extras outside the simulation', () => {
  const links = [{ id: 'l1', text: 't', destination: 'https://a.example/', destination_source: 'href', scheme: 'https:' }];
  const extras = { l1: { preview_path: '/previews/x.html', preloaded_features: { values: { A: 1 } } } };
  const sim = PHD.normalize({ context: 'localhost_sim', adapter: 'x', subject: 's', body: 'b', links, extras });
  const owa = PHD.normalize({ context: 'outlook_web', adapter: 'x', subject: 's', body: 'b', links, extras });
  assert.equal(sim.links[0].preview_path, '/previews/x.html');
  assert.ok(sim.links[0].preloaded_features);
  assert.equal(owa.links[0].preview_path, null);
  assert.equal(owa.links[0].preloaded_features, null);
  assert.equal(sim.message_key, owa.message_key);
});

const CSULB_BANNER = 'CAUTION: This email was sent from a CSULB student account. Job offers, exclusive free items, or reports of account problems are not legitimate when you see this warning. You can forward suspicious emails to alert@csulb.edu for validation.';

test('the CSULB CAUTION banner is removed from the body text, top or bottom', () => {
  const body = 'Hi all,\nmeeting Thursday at 4pm?\nAlex';
  for (const text of [`${CSULB_BANNER}\n\n${body}`, `${body}\n\n${CSULB_BANNER}`, `${CSULB_BANNER}\n${body}`]) {
    const r = PHD.stripMailSystemBanners(text);
    assert.equal(r.text, body);
    assert.deepEqual(r.removed, ['csulb_caution']);
  }
});

test('the banner is matched across Outlook line breaks and table cells', () => {
  const wrapped = CSULB_BANNER.replace('sent from', 'sent\nfrom').replace(' Job offers', '\n\tJob offers').replace(' for validation', '\nfor validation');
  const r = PHD.stripMailSystemBanners(`${wrapped}\n\nLunch tomorrow?`);
  assert.equal(r.text, 'Lunch tomorrow?');
  const bannerOnly = PHD.stripMailSystemBanners(CSULB_BANNER);
  assert.equal(bannerOnly.text, '');
});

test('mail without the banner, or quoting its words, is left unchanged', () => {
  const plain = 'Job offers and account problems: forward suspicious emails to the help desk.';
  assert.deepEqual(PHD.stripMailSystemBanners(plain), { text: plain, removed: [] });
  const partial = 'CAUTION: This email was sent from a CSULB student account. Please read carefully.';
  assert.equal(PHD.stripMailSystemBanners(partial).removed.length, 0);
});

const EXTERNAL_CAUTION = 'CAUTION: This email was sent from an external source.';
const TIP_DE = 'Sie erhalten nicht häufig E-Mails von flemm.test@gmx.example. Erfahren Sie, warum dies wichtig ist';
const TIP_EN = 'You don’t often get email from a.sender@mail.example. Learn why this is important';
const TIP_URL = 'https://aka.ms/LearnAboutSenderIdentification';

test('the external CAUTION banner and Outlook’s first-contact tip are removed from the body text', () => {
  const body = 'Hello,\nsessions created before Friday need to be renewed.\nIT Service Desk';
  for (const tip of [TIP_DE, TIP_EN, TIP_EN.replace('’', "'")]) {
    const r = PHD.stripMailSystemBanners(`${tip}\n${EXTERNAL_CAUTION}\n\n${body}`);
    assert.equal(r.text, body);
    assert.deepEqual(r.removed, ['csulb_caution_external', 'outlook_first_contact']);
  }
  const plain = 'This email was sent from an external partner. Learn why this is important for the project.';
  assert.deepEqual(PHD.stripMailSystemBanners(plain), { text: plain, removed: [] });
});

/** Minimal element chain: container > block > anchor, with the block's visible text. */
function fakeLinkIn(blockText, destination) {
  const container = { innerText: `${blockText}\n\nHello,\nmail body`, parentElement: null };
  const block = { innerText: blockText, parentElement: container };
  const el = { innerText: 'link', parentElement: block };
  return { container, link: { el, destination } };
}

test('only the tip’s own Microsoft link is left out, not a link hidden behind copied tip text', () => {
  const tip = fakeLinkIn(TIP_DE, TIP_URL);
  assert.equal(PHD.isMailSystemBannerLink(tip.link, tip.container), true);
  const copied = fakeLinkIn(TIP_DE, 'https://csulb-sso-login.example/renew');
  assert.equal(PHD.isMailSystemBannerLink(copied.link, copied.container), false);
  const inExternal = fakeLinkIn(EXTERNAL_CAUTION, 'https://evil.example/');
  assert.equal(PHD.isMailSystemBannerLink(inExternal.link, inExternal.container), false);
  const csulb = fakeLinkIn(CSULB_BANNER, 'mailto:alert@csulb.edu');
  assert.equal(PHD.isMailSystemBannerLink(csulb.link, csulb.container), true);
  const body = fakeLinkIn('Renew my session', TIP_URL);
  assert.equal(PHD.isMailSystemBannerLink(body.link, body.container), false);
});

test('the tip link resolves to exactly the destination the filter expects', () => {
  assert.equal(PHD.resolveDestination(TIP_URL).destination, TIP_URL);
});
