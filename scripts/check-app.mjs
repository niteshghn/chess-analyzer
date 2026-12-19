// End-to-end check of either build: import, analyse, review, what-if, drill, insights.
// Usage: APP_URL=http://127.0.0.1:3001 bun scripts/check-app.mjs   (add BROWSER=1 for the VITE_BACKEND=browser build)
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://127.0.0.1:3001';
const inBrowser = !!process.env.BROWSER;
// Two short public-domain games with clear mistakes; "Trainee" is the player being trained.
const PGN = `[Event "Check"]
[White "Trainee"]
[Black "Opponent"]
[Result "0-1"]
[TimeControl "180"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1

[Event "Check"]
[White "Opponent"]
[Black "Trainee"]
[Result "1-0"]
[TimeControl "180"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const ok = (name) => console.log(`✓ ${name}`);

await page.goto(`${URL}/#/games`);
await page.getByRole('button', { name: 'Settings' }).click();
await page.getByPlaceholder('e.g. hikaru').fill('Trainee');
assert.equal(await page.getByText('AI coach').count(), inBrowser ? 0 : 1);
await page.getByRole('button', { name: 'Save' }).click();
await page.getByRole('dialog').waitFor({ state: 'detached' });
assert.equal(await page.getByRole('link', { name: 'Coach Chat' }).count(), inBrowser ? 0 : 1);
ok('settings saved, AI features match the build');

await page.getByRole('button', { name: 'PGN', exact: true }).click();
await page.getByPlaceholder('Paste one or more PGN games…').fill(PGN);
await page.getByRole('button', { name: 'Import PGN' }).click();
const row = page.locator('section', { hasText: 'Opponent' }).last();
await row.waitFor();
ok('PGN imported');

const t0 = Date.now();
for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Analyze', exact: true }).first().click();
await page.getByText('Practice', { exact: true }).nth(1).waitFor({ timeout: 60000 });
ok(`two games analysed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

await page.getByText('Review', { exact: true }).nth(1).click();
await page.getByRole('button', { name: 'Start Review' }).click();
await page.locator('[data-ply="1"]').click(); // position after 1. e4
const gameHash = await page.evaluate(() => location.hash);
const box = await page.locator('cg-container').first().boundingBox();
const at = (file, rank, white) => [
  box.x + (((white ? file : 7 - file) + 0.5) * box.width) / 8,
  box.y + (((white ? 7 - rank : rank) + 0.5) * box.height) / 8,
];
const white = (await page.locator('.cg-wrap.orientation-white').count()) > 0;
await page.mouse.move(...at(2, 6, white)); // after 1. e4, answer c7-c5 instead of the game move
await page.mouse.down();
await page.mouse.move(...at(2, 4, white), { steps: 8 });
await page.mouse.up();
await page.getByText('Exploring a variation').waitFor();
await page.getByText(/depth 1[2-9]|depth 2\d/).waitFor({ timeout: 20000 });
ok('what-if board streams engine lines');

await page.goto(`${URL}/#/learn`);
await page.getByText('Find a better move!').waitFor();
await page.getByRole('button', { name: 'Coach hint' }).click();
ok('drills created');
await page.goto(`${URL}/#/insights`);
await page.getByText('Tactical blindspots').waitFor();
ok('insights render');

await page.waitForTimeout(600);
await page.reload();
await page.goto(`${URL}/${gameHash}`);
await page.getByRole('button', { name: 'Start Review' }).waitFor();
ok('data survives a reload');

if (inBrowser) {
  const second = await ctx.newPage();
  await second.goto(`${URL}/#/games`);
  await second.getByText('already open in another tab').waitFor({ timeout: 8000 });
  await second.close();
  ok('a second tab is refused instead of overwriting data');
}
assert.deepEqual(errors, []);
ok('no console errors');
await browser.close();
