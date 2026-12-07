// Integration-behaviour tests for the shared analysis engine. These verify states and labels,
// not model performance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeMessage, finalizeCheck } from '../../extension/core/engine.js';
import { createDemoProvider } from '../../extension/core/providers/demo-provider.js';
import { createTeamProvider } from '../../extension/core/providers/team-provider.js';
import { nodeRegistry } from '../../tools/verify-models.mjs';

const seed = JSON.parse(readFileSync(new URL('../../mailbox/seed/messages.json', import.meta.url), 'utf8')).messages;
const LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** Build the normalized message the localhost adapter would produce for a seeded message. */
function simMessage(id, context = 'localhost_sim') {
  const m = seed.find((x) => x.id === id);
  const links = [...m.body.matchAll(LINK_RE)].map((x, i) => ({
    id: `l${i + 1}`, text: x[1], destination: x[2], destination_source: 'href', scheme: new URL(x[2]).protocol,
    preloaded_features: context === 'localhost_sim' ? m.link_extras?.[x[2]]?.preloaded_features || null : null,
    preview_path: context === 'localhost_sim' ? m.link_extras?.[x[2]]?.preview_path || null : null,
  }));
  return {
    schema: 'preclick.message/1', source: { context, adapter: 'test' }, message_key: id,
    demo_case_id: context === 'localhost_sim' ? m.demo_case_id : null,
    sender: { name: m.from_name, address: m.from_address },
    subject: m.subject, body_text: m.body_unavailable ? '' : m.body.replace(LINK_RE, '$1'),
    links: m.body_unavailable ? [] : links, input_issues: m.body_unavailable ? ['body_unavailable'] : [],
  };
}

const demo = createDemoProvider();
const emptyTeam = createTeamProvider({ models: [], disabled: new Set() });
const run = (msg, mode = 'demo', team = emptyTeam) => analyzeMessage(msg, { mode, providers: { demo, team } });

// ---------------------------------------------------------------- Demo Model test cases (docs/test-cases.md)
test('TC1 main scenario: email below threshold, destination above, checks disagree', async () => {
  const r = await run(simMessage('seed-main'));
  const e = r.email.checks[0];
  assert.equal(e.source, 'demo_model');
  assert.equal(e.score, 0.31);
  assert.deepEqual(e.threshold, { value: 0.5, origin: 'illustrative' });
  assert.equal(e.decision, 'below_threshold');
  const d = r.destinations.items[0].checks[0];
  assert.equal(d.score, 0.87);
  assert.equal(d.decision, 'meets_threshold');
  assert.equal(d.warning, true);
  assert.equal(r.destinations.items[0].preview_path, '/previews/sso-renewal.html');
  assert.deepEqual(r.comparison, { email_warns: false, destination_warns: true, disagree: true });
  assert.equal(r.any_warning, true);
});

test('TC2 legitimate: both scores below threshold, no warning', async () => {
  const r = await run(simMessage('seed-legit'));
  assert.equal(r.email.checks[0].decision, 'below_threshold');
  assert.equal(r.destinations.items[0].checks[0].decision, 'below_threshold');
  assert.equal(r.any_warning, false);
  assert.equal(r.comparison.disagree, false);
});

test('TC3 no link: only the email check runs and the destination says so', async () => {
  const r = await run(simMessage('seed-nolink'));
  assert.equal(r.email.checks[0].score, 0.22);
  assert.equal(r.destinations.status, 'no_destination');
  assert.equal(r.destinations.text, 'No destination to analyze');
  assert.equal(r.comparison, null);
});

test('TC4 missing email model: email unavailable, destination still warns', async () => {
  const r = await run(simMessage('seed-t-email'));
  assert.equal(r.email.checks[0].status, 'unavailable');
  assert.equal(r.email.checks[0].code, 'simulated_model_missing');
  assert.equal(r.destinations.items[0].checks[0].warning, true);
  assert.equal(r.comparison, null);
});

test('TC5 missing URL model: destination unavailable, email scored', async () => {
  const r = await run(simMessage('seed-t-url'));
  assert.equal(r.email.checks[0].score, 0.41);
  assert.equal(r.destinations.items[0].checks[0].status, 'unavailable');
  assert.equal(r.destinations.items[0].checks[0].code, 'simulated_model_missing');
});

test('TC6 no threshold: scores shown, no decision, no warning', async () => {
  const r = await run(simMessage('seed-t-nothr'));
  for (const c of [r.email.checks[0], r.destinations.items[0].checks[0]]) {
    assert.equal(c.status, 'scored');
    assert.equal(c.threshold, null);
    assert.equal(c.decision, null);
    assert.equal(c.warning, false);
  }
  assert.equal(r.any_warning, false);
});

test('TC7 unavailable message input: both checks unavailable with reasons', async () => {
  const r = await run(simMessage('seed-t-noinput'));
  assert.equal(r.email.status, 'unavailable');
  assert.equal(r.email.code, 'missing_input');
  assert.equal(r.destinations.status, 'unavailable');
});

test('Demo Model gives no value for messages outside its catalog (no text heuristics)', async () => {
  const r = await run(simMessage('seed-filler-1'));
  assert.equal(r.email.checks[0].status, 'unavailable');
  assert.equal(r.email.checks[0].code, 'demo_no_entry');
  assert.equal(r.destinations.items[0].checks[0].code, 'demo_no_entry');
});

test('Demo Model works on Outlook messages through the [demo:<id>] token', async () => {
  const msg = simMessage('seed-main', 'outlook_web');
  msg.subject = `[demo:main-suspicious] ${msg.subject}`;
  const r = await run(msg);
  assert.equal(r.email.checks[0].score, 0.31);
  assert.equal(r.destinations.items[0].checks[0].score, 0.87);
  assert.equal(r.destinations.items[0].preview_path, null, 'no previews outside the simulation');
});

// ---------------------------------------------------------------- provider modes
test('Team mode never substitutes Demo values when a team model is missing', async () => {
  const r = await run(simMessage('seed-main'), 'team');
  assert.equal(r.email.checks.length, 1);
  assert.equal(r.email.checks[0].status, 'unavailable');
  assert.equal(r.email.checks[0].code, 'no_model_installed');
  assert.ok(r.email.checks.every((c) => c.source !== 'demo_model' && c.source !== 'demo_fallback'));
});

test('Explicit fallback mode labels Demo values as fallback and keeps the reason', async () => {
  const r = await run(simMessage('seed-main'), 'team_with_demo_fallback');
  const [missing, fb] = r.email.checks;
  assert.equal(missing.code, 'no_model_installed');
  assert.equal(fb.source, 'demo_fallback');
  assert.match(fb.fallback_reason, /No team email model/);
});

test('scores outside 0-1 are refused, not displayed', () => {
  const c = finalizeCheck({ status: 'scored', score: 1.7, threshold: { value: 0.5 } });
  assert.equal(c.status, 'error');
  assert.equal(c.score, null);
});

test('a score exactly at the threshold meets it', () => {
  assert.equal(finalizeCheck({ status: 'scored', score: 0.5, threshold: { value: 0.5 } }).decision, 'meets_threshold');
});

// ---------------------------------------------------------------- team models (self-test fixtures, not phishing models)
const reg = await nodeRegistry(new URL('../fixtures/models/', import.meta.url).pathname);
const team = createTeamProvider({ models: reg.models, disabled: new Set() });

test('fixtures load and pass parity', () => {
  assert.equal(reg.models.length, 5);
  for (const m of reg.models) assert.equal(m.status, 'ready', `${m.summary.package_id}: ${m.statusText}`);
});

test('team models run the same way for Outlook and the simulation (except preloaded records)', async () => {
  const sim = await run(simMessage('seed-main'), 'team', team);
  const owa = await run(simMessage('seed-main', 'outlook_web'), 'team', team);
  // Email: two email fixtures, same scores in both contexts.
  assert.equal(sim.email.checks.length, 2);
  assert.deepEqual(sim.email.checks.map((c) => c.score), owa.email.checks.map((c) => c.score));
  assert.ok(sim.email.checks.every((c) => c.source === 'live_model' && c.status === 'scored'));
  const byId = (r) => Object.fromEntries(r.destinations.items[0].checks.map((c) => [c.model.package_id, c]));
  const s = byId(sim);
  const o = byId(owa);
  // URL-only models: computed from the URL string in both contexts.
  for (const id of ['fixture-url-linear', 'fixture-url-rf-onnx']) {
    assert.equal(s[id].status, 'scored');
    assert.equal(s[id].input_basis, 'url_features_computed');
    assert.equal(s[id].score, o[id].score);
  }
  // URL+website model: unavailable in Outlook, preloaded illustrative record in the simulation.
  assert.equal(o['fixture-website-full'].status, 'unavailable');
  assert.equal(o['fixture-website-full'].code, 'requires_page_features');
  assert.match(o['fixture-website-full'].text, /never visits a link/);
  assert.equal(s['fixture-website-full'].status, 'scored');
  assert.equal(s['fixture-website-full'].input_basis, 'preloaded_feature_record');
  assert.match(s['fixture-website-full'].record_label, /Illustrative/);
});

test('a team model without a threshold shows a score but no decision', async () => {
  const r = await run(simMessage('seed-main'), 'team', team);
  const rf = r.destinations.items[0].checks.find((c) => c.model.package_id === 'fixture-url-rf-onnx');
  assert.equal(rf.status, 'scored');
  assert.equal(rf.decision, null);
  assert.equal(rf.warning, false);
});

test('linear models return exact attributions; ONNX models say no explanation is available', async () => {
  const r = await run(simMessage('seed-main'), 'team', team);
  const lin = r.email.checks.find((c) => c.model.package_id === 'fixture-email-linear');
  const onnx = r.email.checks.find((c) => c.model.package_id === 'fixture-email-torch-onnx');
  assert.equal(lin.attribution.method, 'linear_contributions');
  assert.ok(lin.attribution.items.length > 0);
  assert.equal(onnx.attribution, null);
  assert.match(onnx.explanation_note, /No model explanation/);
});

test('disabled team models are skipped, not replaced', async () => {
  const t = createTeamProvider({ models: reg.models, disabled: new Set(['fixture-email-linear', 'fixture-email-torch-onnx']) });
  const r = await run(simMessage('seed-main'), 'team', t);
  assert.equal(r.email.checks[0].code, 'no_model_installed');
});

test('a threshold set in Settings applies to that team model only and is labeled as such', async () => {
  const { thresholdFor } = await import('../../extension/core/providers/team-provider.js');
  const owner = { value: 0.7, origin: 'model_owner', provided_by: 'Owner' };
  const m = { summary: { package_id: 'p1' }, threshold: owner };
  assert.equal(thresholdFor(m, {}), owner);
  assert.equal(thresholdFor(m, { p2: 0.1 }), owner);
  assert.equal(thresholdFor(m, { p1: 1.5 }), owner, 'out-of-range values are ignored');
  const t = thresholdFor(m, { p1: 0.25 });
  assert.equal(t.value, 0.25);
  assert.equal(t.origin, 'settings');
  assert.equal(t.replaces, owner);
  assert.equal(thresholdFor({ summary: { package_id: 'p3' }, threshold: null }, {}), null, 'no default threshold');
  const c = finalizeCheck({ status: 'scored', source: 'live_model', score: 0.3, threshold: t });
  assert.equal(c.decision, 'meets_threshold');
  assert.equal(c.warning, true);
});
