// Renders each static preview page in mailbox/public/previews/*.html to a PNG next to it.
// The side panel shows the PNG (a still image never re-loads or flickers between reveal steps).
// Re-run after editing or adding a preview page:  node tools/render-previews.mjs
import { chromium } from 'playwright';
import { readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'mailbox', 'public', 'previews');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 720, height: 460 }, deviceScaleFactor: 2 });
await page.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : route.abort()));
for (const f of readdirSync(dir).filter((x) => x.endsWith('.html'))) {
  await page.goto(pathToFileURL(join(dir, f)).href);
  await page.screenshot({ path: join(dir, f.replace(/\.html$/, '.png')) });
  console.log('rendered', f);
}
await browser.close();
