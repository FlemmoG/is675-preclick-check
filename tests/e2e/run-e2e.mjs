// End-to-end check of the installed extension against the localhost simulation, in Chromium.
// Loads the real unpacked extension, starts the mailbox server on port 4675 with a throwaway
// data folder, and drives both. Verifies integration and presentation behaviour only.
//
//   npm run test:e2e            (headless)
//   HEADED=1 npm run test:e2e   (watch it)
//   SHOTS=/some/dir npm run test:e2e   (save screenshots)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, cpSync, writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SIM = 'http://localhost:4675';
const SHOTS = process.env.SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const work = mkdtempSync(join(tmpdir(), 'preclick-e2e-'));
const extDir = join(work, 'extension');
cpSync(join(ROOT, 'extension'), extDir, { recursive: true });
// Install the self-test fixtures into the COPY only. The copy keeps the real packages' folders, but
// the fixtures' index.json replaces the real one; the "team packages" step switches to it.
const realIndex = readFileSync(join(ROOT, 'extension', 'models', 'index.json'), 'utf8');
cpSync(join(ROOT, 'tests', 'fixtures', 'models'), join(extDir, 'models'), { recursive: true });
const fixtureIndex = readFileSync(join(extDir, 'models', 'index.json'), 'utf8');
const dataDir = join(work, 'data');

let passed = 0;
async function step(name, fn) {
  process.stdout.write(`- ${name} ... `);
  await fn();
  passed++;
  console.log('ok');
}

function startServer() {
  const p = spawn(process.execPath, [join(ROOT, 'mailbox', 'server.js')], { env: { ...process.env, CAMPUS_MAIL_DATA: dataDir, PORT: '4675' }, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    p.stdout.on('data', (d) => { if (String(d).includes('running at')) resolve(p); });
    p.stderr.on('data', (d) => reject(new Error(String(d))));
    p.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
}

let server = await startServer();
const ctx = await chromium.launchPersistentContext(join(work, 'profile'), {
  headless: !process.env.HEADED,
  channel: 'chromium',
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  viewport: { width: 1280, height: 800 },
});
const external = [];
ctx.on('request', (r) => {
  const u = new URL(r.url());
  if (!['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol !== 'chrome-extension:' && u.protocol !== 'data:') external.push(r.url());
});

try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = new URL(sw.url()).host;

  const page = await ctx.newPage();
  await page.goto(`${SIM}/#/mail/inbox`);
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 420, height: 1000 });
  await panel.goto(`chrome-extension://${extId}/sidepanel/sidepanel.html`);
  const tabId = await panel.evaluate(async () => (await chrome.tabs.query({ url: 'http://localhost:4675/*' }))[0].id);
  await panel.goto(`chrome-extension://${extId}/sidepanel/sidepanel.html?tabId=${tabId}`);
  const setSettings = (s) => panel.evaluate((x) => chrome.storage.local.set(x), s);
  const panelText = () => panel.locator('body').innerText();
  const waitPanel = (re, timeout = 10000) => panel.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), re.source, { timeout });
  const open = async (hash) => { await page.bringToFront(); await page.goto(`${SIM}/${hash}`); };
  const shot = async (name) => {
    if (!SHOTS) return;
    await page.screenshot({ path: join(SHOTS, `${name}-page.png`) });
    await panel.screenshot({ path: join(SHOTS, `${name}-panel.png`), fullPage: true });
  };
  // The phishermen animation covers the page for ~5 s; it has its own step below.
  await setSettings({ providerMode: 'demo', stepReveal: false, enabled: true, largeText: false, phishermen: false });

  await step('no message open -> "No message open"', async () => {
    await waitPanel(/No message open/);
  });

  await step('TC1 main scenario: Demo Model scores, warning beside link, disagreement', async () => {
    await open('#/mail/inbox/seed-main');
    await waitPanel(/The checks disagree/);
    const t = await panelText();
    for (const s of ['Localhost simulation', 'Demo Model (illustrative)', '0.31', '0.87', 'Below threshold', 'meets threshold \u2192 warning', 'ILLUSTRATIVE', 'Static local preview', 'Not opened']) {
      assert.ok(t.includes(s) || t.toUpperCase().includes(s.toUpperCase()), `panel should show "${s}"`);
    }
    await page.waitForSelector('[data-preclick-ui="badge"]');
    assert.equal(await page.locator('[data-preclick-ui="badge"]').count(), 1);
    assert.match(await page.locator('[data-preclick-ui="badge"]').getAttribute('aria-label'), /Illustrative/);
    await panel.waitForFunction(() => { const i = document.querySelector('.preview img'); return i && i.complete && i.naturalWidth > 0; });
    await shot('01-main-all');
  });

  await step('clicking the link opens nothing', async () => {
    const before = page.url();
    const tabs = ctx.pages().length;
    await page.locator('a[data-sim-link-id]').first().click();
    await page.locator('a[data-sim-link-id]').first().click({ button: 'middle' });
    await page.waitForTimeout(400);
    assert.equal(page.url(), before);
    assert.equal(ctx.pages().length, tabs, 'no new tab opened');
    await page.waitForSelector('#toast:not([hidden])');
  });

  await step('TC2 legitimate: both below threshold, no badge', async () => {
    await open('#/mail/inbox/seed-legit');
    await waitPanel(/Neither check meets its threshold/);
    assert.equal(await page.locator('[data-preclick-ui="badge"]').count(), 0);
  });

  await step('TC3 no link: "No destination to analyze"', async () => {
    await open('#/mail/inbox/seed-nolink');
    await waitPanel(/No destination to analyze/);
    assert.match(await panelText(), /0\.22/);
  });

  await step('TC4 missing email model', async () => {
    await open('#/mail/tests/seed-t-email');
    await waitPanel(/simulates an installation with no email model/);
    await page.waitForSelector('[data-preclick-ui="badge"]');
  });

  await step('TC5 missing URL model', async () => {
    await open('#/mail/tests/seed-t-url');
    await waitPanel(/simulates an installation with no URL model/);
    assert.match(await panelText(), /0\.41/);
  });

  await step('TC6 no threshold: score only, no decision, no badge', async () => {
    await open('#/mail/tests/seed-t-nothr');
    await waitPanel(/No threshold configured/);
    assert.match(await panelText(), /0\.58/);
    assert.equal(await page.locator('[data-preclick-ui="badge"]').count(), 0);
    await shot('06-no-threshold');
  });

  await step('TC7 message body unavailable', async () => {
    await open('#/mail/tests/seed-t-noinput');
    await waitPanel(/Email check unavailable/);
    assert.match(await panelText(), /links are unknown/);
  });

  await step('unsupported view (Manage messages, Imported predictions)', async () => {
    await open('#/manage');
    await waitPanel(/Nothing to analyze on this view/);
    await open('#/replay');
    await waitPanel(/replay of held-out test results/);
  });

  await step('enable/disable switch', async () => {
    await open('#/mail/inbox/seed-main');
    await waitPanel(/The checks disagree/);
    await panel.locator('.switch').click();
    await waitPanel(/Analysis is off/);
    assert.equal(await page.locator('[data-preclick-ui="badge"]').count(), 0);
    await panel.locator('.switch').click();
    await waitPanel(/The checks disagree/);
  });

  await step('message without demo case: Demo Model shows no value', async () => {
    await open('#/mail/inbox/seed-filler-1');
    await waitPanel(/only has predefined outputs/);
  });

  await step('presenter flow: step-by-step reveal, warning only at step 4, restart resets', async () => {
    await setSettings({ stepReveal: true, largeText: true });
    await open('#/demo');
    await waitPanel(/renew your NB-SSO session[\s\S]*Would you open the link\?/);
    let t = await panelText();
    assert.ok(!t.includes('0.31') && !t.includes('0.87'), 'scores hidden at step 1');
    assert.equal(await page.locator('[data-preclick-ui="badge"]').count(), 0);
    await shot('10-step1-question');
    await panel.locator('#rv-next').click();
    await waitPanel(/0\.31/);
    assert.ok(!(await panelText()).includes('0.87'));
    await shot('11-step2-email');
    await panel.locator('#rv-next').click();
    await waitPanel(/0\.87/);
    assert.equal(await page.locator('[data-preclick-ui="badge"]').count(), 0, 'no badge before the warning step');
    await shot('12-step3-destination');
    await panel.locator('#rv-next').click();
    await page.waitForSelector('[data-preclick-ui="badge"]');
    await shot('13-step4-warning');
    await panel.locator('#rv-next').click();
    await waitPanel(/email check alone would have let this message through/);
    await shot('14-step5-compare');
    await page.locator('.presenter-bar button', { hasText: 'Restart scenario' }).click();
    await waitPanel(/Step 1\/5[\s\S]*Ask the audience/);
    await waitPanel(/Would you open the link\?/);
    assert.equal(await page.locator('[data-preclick-ui="badge"]').count(), 0);
    await setSettings({ stepReveal: false, largeText: false });
  });

  await step('team models (self-test fixtures): live inference incl. ONNX, page features handled', async () => {
    await setSettings({ providerMode: 'team' });
    await open('#/mail/inbox/seed-main');
    await waitPanel(/LIVE MODEL|Live model/i, 20000);
    await waitPanel(/Preloaded feature record/, 20000);
    const t = await panelText();
    assert.ok(t.includes('SELF-TEST FIXTURE: email PyTorch embedding model'), 'PyTorch ONNX fixture scored');
    assert.ok(t.includes('SELF-TEST FIXTURE: URL-only RandomForest ONNX'), 'sklearn ONNX fixture scored');
    assert.ok(!/Check failed|ONNX model could not be loaded/.test(t), 'no runtime failures');
    assert.ok(/parity examples reproduced/.test(t));
    assert.ok(!/Illustrative · Demo/i.test(t), 'no demo values in team mode');
    await shot('20-team-fixtures');
  });

  await step('installed team packages (extension/models): live inference in the extension', async () => {
    const real = JSON.parse(realIndex).packages;
    if (!real.length) { console.log('(none installed, skipped)'); return; }
    writeFileSync(join(extDir, 'models', 'index.json'), realIndex);
    await setSettings({ providerMode: 'demo' });
    await panel.evaluate(() => chrome.runtime.sendMessage({ target: 'background', type: 'reloadModels' }));
    await open('#/mail/inbox');
    await setSettings({ providerMode: 'team' });
    await open('#/mail/inbox/seed-main');
    for (const p of real) {
      const pkg = JSON.parse(readFileSync(join(extDir, 'models', p), 'utf8'));
      await waitPanel(new RegExp(pkg.model.name.replace(/[()]/g, '.')), 30000);
    }
    const t = await panelText();
    assert.ok(!/Check failed|could not be loaded|did not reproduce|Inference failed/.test(t), 'no runtime or parity failures');
    assert.ok(!/Illustrative · Demo/i.test(t), 'no demo values in team mode');
    await shot('25-team-packages');
    // Warning threshold set in Settings: typed into the model card, labeled, then cleared.
    const first = JSON.parse(readFileSync(join(extDir, 'models', real[0]), 'utf8'));
    await panel.locator('#settings-btn').click();
    const num = panel.locator(`input.th-num[aria-label="Warning threshold for ${first.model.name}"]`);
    await num.waitFor({ timeout: 20000 });
    assert.equal(await num.inputValue(), '', 'threshold is not pre-filled');
    await num.fill('0.01');
    await num.press('Enter');
    await num.blur();
    await shot('26-threshold-setting');
    await panel.locator('#settings-btn').click();
    await waitPanel(/meets threshold/, 20000);
    assert.match(await panelText(), /set in Settings, not by the model owner/i);
    await shot('27-threshold-applied');
    await setSettings({ thresholdOverrides: {} });
    await waitPanel(/No threshold configured/, 20000);
    assert.ok(!/set in Settings, not by the model owner/i.test(await panelText()), 'cleared threshold removes the Settings decision');
    writeFileSync(join(extDir, 'models', 'index.json'), fixtureIndex);
    await panel.evaluate(() => chrome.runtime.sendMessage({ target: 'background', type: 'reloadModels' }));
    await setSettings({ providerMode: 'demo' });
  });

  await step('team mode with fallback labels Demo values as fallback', async () => {
    // Disable the fixture email models to force the fallback path.
    await setSettings({ providerMode: 'team_with_demo_fallback', disabledModels: ['fixture-email-linear', 'fixture-email-torch-onnx'] });
    await open('#/mail/inbox/seed-main');
    await waitPanel(/Demo fallback/i, 20000);
    assert.match(await panelText(), /Scripted fallback in use/);
    await setSettings({ providerMode: 'demo', disabledModels: [] });
  });

  await step('settings view lists packages with verification status', async () => {
    await panel.locator('#settings-btn').click();
    await waitPanel(/Installed team model packages/);
    await waitPanel(/fixture-email-linear|SELF-TEST FIXTURE/, 20000);
    await shot('30-settings');
    await panel.locator('#settings-btn').click();
  });

  await step('message editor: add a message, it persists across a server restart', async () => {
    await open('#/manage/new');
    await page.locator('.editor input[type=text]').nth(0).fill('E2E Sender');
    await page.locator('.editor input[type=text]').nth(2).fill('E2E persistence check');
    await page.locator('.editor textarea').first().fill('Hello\n\n[Open](https://e2e-check.example/x)');
    await page.locator('button', { hasText: 'Save message' }).click();
    await page.waitForFunction(() => /#\/manage\/m-/.test(location.hash));
    server.kill();
    await new Promise((r) => setTimeout(r, 300));
    server = await startServer();
    await open('#/mail/inbox');
    await page.waitForSelector('text=E2E persistence check');
  });

  await step('editor rejects real-looking link domains', async () => {
    await open('#/manage/new');
    await page.locator('.editor input[type=text]').nth(0).fill('X');
    await page.locator('.editor input[type=text]').nth(2).fill('Bad link');
    await page.locator('.editor textarea').first().fill('[x](https://real-bank.com/login)');
    await page.locator('button', { hasText: 'Save message' }).click();
    await page.waitForSelector('text=reserved, never resolve');
  });

  await step('replay: Sample data import report, case browser, label reveal, pins persist', async () => {
    await open('#/replay');
    await page.locator('button', { hasText: 'Load Sample data' }).click();
    await page.waitForSelector('text=Add 17 accepted rows');
    await page.locator('button', { hasText: 'Add 17 accepted rows' }).click();
    await page.locator('[role=tab]', { hasText: 'Case browser' }).click();
    await page.waitForSelector('text=Sample data: password reset lure');
    await page.locator('.case', { hasText: 'overdue invoice' }).click();
    await page.waitForSelector('text=The models disagree on this sample');
    assert.equal(await page.locator('.lv', { hasText: 'Hidden' }).count(), 1, 'label hidden by default');
    assert.equal(await page.locator('.outcome').count(), 0);
    await page.locator('button', { hasText: 'Reveal dataset label' }).click();
    await page.waitForSelector('text=False negative (missed detection)');
    await page.locator('.pin').click();
    await page.waitForSelector('.pin[aria-pressed="true"]');
    await page.locator('.filt', { hasText: 'False positives' }).click();
    await page.waitForSelector('text=department newsletter');
    await shot('40-replay');
    await page.reload();
    await page.waitForSelector('text=Imported model predictions');
    await page.locator('.filt', { hasText: 'False positives' }).click(); // toggle off (persisted on)
    await page.locator('.filt', { hasText: 'Pinned (1)' }).click();
    await page.waitForSelector('.case >> text=overdue invoice');
  });

  await step('replay: a bad file is rejected with reasons and loaded data stays', async () => {
    await page.locator('input[type=file][accept=".csv,text/csv"]').first().setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('task,sample_id\nemail,1\n') });
    await page.waitForSelector('text=File rejected');
    await page.waitForSelector('text=Missing required column');
    await page.locator('[role=tab]', { hasText: 'Summary' }).click();
    await page.waitForSelector('text=Sample TF-IDF + LogReg');
  });

  await step('phishermen animation: plays on a warning, once per message, dismissable, not on legit mail', async () => {
    const host = '[data-preclick-ui="phishermen"]';
    await setSettings({ providerMode: 'demo', stepReveal: false, phishermen: true });
    await open('#/mail/inbox/seed-legit');
    await waitPanel(/Neither check meets its threshold/);
    await page.waitForTimeout(400);
    assert.equal(await page.locator(host).count(), 0, 'no animation without a warning');
    await open('#/mail/inbox/seed-main');
    await page.waitForSelector(host, { state: 'attached', timeout: 5000 });
    if (SHOTS) {
      await page.waitForTimeout(1700); await page.screenshot({ path: join(SHOTS, '50-phishermen-a.png') });
      await page.waitForTimeout(1900); await page.screenshot({ path: join(SHOTS, '51-phishermen-b.png') });
      await page.waitForTimeout(1300); await page.screenshot({ path: join(SHOTS, '52-phishermen-c.png') });
    }
    await page.waitForSelector(host, { state: 'detached', timeout: 8000 });
    await page.waitForTimeout(600);
    assert.equal(await page.locator(host).count(), 0, 'plays once per message');
    // Replay from the side panel, then dismiss with a click
    await waitPanel(/Replay phishermen/);
    await panel.locator('#phishermen').click();
    await page.waitForSelector(host, { state: 'attached', timeout: 3000 });
    await page.waitForTimeout(500);
    await page.mouse.click(640, 400);
    await page.waitForSelector(host, { state: 'detached', timeout: 1500 });
    // Step-by-step: nothing until the warning step
    await setSettings({ stepReveal: true });
    await open('#/mail/inbox/seed-main');
    await waitPanel(/Would you open the link/);
    await panel.locator('#rv-next').click(); await panel.locator('#rv-next').click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator(host).count(), 0, 'not before the warning step');
    await panel.locator('#rv-next').click();
    await page.waitForSelector(host, { state: 'attached', timeout: 3000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector(host, { state: 'detached', timeout: 1500 });
    await setSettings({ stepReveal: false, phishermen: false });
  });

  await step('no request ever went to a link destination or the internet', async () => {
    assert.deepEqual(external, []);
  });

  console.log(`\nAll ${passed} end-to-end checks passed.`);
} catch (e) {
  console.log('FAILED');
  console.error(e);
  process.exitCode = 1;
} finally {
  await ctx.close();
  server.kill();
  rmSync(work, { recursive: true, force: true });
}
