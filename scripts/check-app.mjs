// End-to-end check of either build: import, analyse, review, what-if, drill, insights, puzzles.
// Usage: APP_URL=http://127.0.0.1:3001 bun scripts/check-app.mjs
//   BROWSER=1            for the VITE_BACKEND=browser build
//   ENGINE=webkit        or firefox (default chromium)
//   DEVICE='iPhone 13'   any Playwright device name
import assert from 'node:assert/strict';
import { chromium, devices, firefox, webkit } from 'playwright';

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

const browser = await { chromium, firefox, webkit }[process.env.ENGINE ?? 'chromium'].launch();
const device = process.env.DEVICE ? devices[process.env.DEVICE] : {};
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...device });
const page = await ctx.newPage();
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const ok = (name) => console.log(`✓ ${name}`);
const fitsScreen = async (view) => {
  const extra = await page.evaluate(() => {
    scrollTo(200, scrollY);
    return scrollX;
  });
  assert.equal(extra, 0, `${view} scrolls sideways by ${extra}px`);
};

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
await fitsScreen('Games');
ok('PGN imported');

const t0 = Date.now();
for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Analyze', exact: true }).first().click();
await page.getByText('Practice', { exact: true }).nth(1).waitFor({ timeout: 60000 });
ok(`two games analysed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

await page.locator('table').getByRole('link', { name: 'Review' }).first().click();
await page.getByRole('button', { name: 'Start Review' }).click();
await fitsScreen('Review');
await page.locator('[data-ply="1"]').click(); // position after 1. e4
await page.waitForFunction(() => scrollY === 0); // phones scroll back up to the board
assert.ok(await page.getByRole('button', { name: 'Next →' }).isVisible());
const nextBox = await page.getByRole('button', { name: 'Next →' }).boundingBox();
const navBox = await page
  .getByRole('navigation')
  .boundingBox()
  .catch(() => null);
assert.ok(nextBox.y + nextBox.height <= (navBox?.y ?? page.viewportSize().height), 'Next is off screen');
// Best plays the engine's move on the board, Resume returns to the game
const pieces = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('cg-board piece:not(.ghost)')]
      .map((p) => `${p.cgKey}${p.cgPiece}`)
      .sort()
      .join(),
  );
const weak = (await page.locator('[data-ply]').count()) > 10 ? 9 : 6; // 5. Nxf7 in one game, 3... Nf6 in the other
await page.locator(`[data-ply="${weak}"]`).click();
await page.waitForTimeout(400);
const played = await pieces();
await page.getByRole('button', { name: '★ Best' }).click();
await page.getByTestId('variation').waitFor();
await page.getByText(/ is best$/).waitFor();
await page.waitForTimeout(400);
assert.notEqual(await pieces(), played, 'Best must move a piece on the board');
await page.getByRole('button', { name: 'Resume' }).click();
await page.waitForTimeout(400);
assert.equal(await pieces(), played, 'Resume must return to the game');
await page.locator('[data-ply="1"]').click();
await page.waitForFunction(() => scrollY === 0);
ok('Best plays the move, Resume goes back');
const gameHash = await page.evaluate(() => location.hash);
// two taps on touch screens, a drag elsewhere
async function playMove(uci) {
  const box = await page.locator('cg-container').first().boundingBox();
  const white = (await page.locator('.cg-wrap.orientation-white').count()) > 0;
  const at = (square) => {
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]) - 1;
    return [
      box.x + (((white ? file : 7 - file) + 0.5) * box.width) / 8,
      box.y + (((white ? 7 - rank : rank) + 0.5) * box.height) / 8,
    ];
  };
  const [from, to] = [at(uci.slice(0, 2)), at(uci.slice(2, 4))];
  if (device.hasTouch) {
    await page.touchscreen.tap(...from);
    await page.touchscreen.tap(...to);
  } else {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 8 });
    await page.mouse.up();
  }
}
await playMove('c7c5'); // after 1. e4, instead of the game move
await page.getByText('Exploring a variation').waitFor();
await page.getByText(/depth 1[2-9]|depth 2\d/).waitFor({ timeout: 20000 });
ok('what-if board streams engine lines');

await page.goto(`${URL}/#/learn`);
await page.getByText('Find a better move!').waitFor();
await page.getByRole('button', { name: 'Coach hint' }).click();
await fitsScreen('Learn');
ok('drills created');
await page.goto(`${URL}/#/insights`);
await page.getByText('Tactical blindspots').waitFor();
await fitsScreen('Insights');
ok('insights render');

// "Trainee" may be a real Chess.com user, so answer for Chess.com here
const stats = {
  chess_rapid: { last: { rating: 1480 }, best: { rating: 1510 }, record: { win: 5, loss: 4, draw: 1 } },
};
if (inBrowser)
  await page.route('https://api.chess.com/**', (r) =>
    r.fulfill({ json: { ...stats, tactics: { highest: { rating: 1700 } } } }),
  );
else
  await page.route('**/api/chesscom/ratings', (r) =>
    r.fulfill({
      json: {
        username: 'trainee',
        games: [{ type: 'rapid', rating: 1480, best: 1510, win: 5, loss: 4, draw: 1 }],
        puzzles: { rating: 1650, best: 1700, attempts: 10, solved: 7 },
      },
    }),
  );
const puzzles = new Map();
page.on('response', async (r) => {
  if (!r.url().includes('/puzzles/') || !r.url().endsWith('.tsv')) return;
  for (const line of (await r.text()).split('\n')) puzzles.set(line.slice(0, 5), line.split('\t'));
});
await page.goto(`${URL}/#/puzzles`);
await page.getByRole('cell', { name: '1480' }).waitFor();
const startRating = inBrowser ? '1700' : '1650'; // the hosted build can only see the best rating
await page.waitForFunction((v) => document.querySelector('input[type=number]')?.value === v, startRating);
await page.getByRole('button', { name: 'Start puzzles' }).click();
const rating = async () => Number(await page.getByTestId('puzzle-rating').innerText());
const inPhase = (p) => page.locator(`[data-phase="${p}"]`).waitFor();
await inPhase('solving');
const id = await page.locator('[data-puzzle]').getAttribute('data-puzzle');
const solution = puzzles.get(id)[3].split(' ');
for (let i = 1; i < solution.length; i += 2) {
  await inPhase('solving');
  await page.waitForTimeout(250); // let the opponent's piece land
  await playMove(solution[i]);
  await page.locator('[data-phase="solving"]').waitFor({ state: 'detached' }); // the move was taken
}
await inPhase('done');
await page.getByText('Solved!').waitFor();
await page.waitForFunction(
  (v) => Number(document.querySelector('[data-testid=puzzle-rating]').textContent) > v,
  Number(startRating),
);
const solvedRating = await rating();
await fitsScreen('Puzzles');
await page.getByRole('button', { name: 'Next puzzle' }).click();
await inPhase('solving');
assert.notEqual(await page.locator('[data-puzzle]').getAttribute('data-puzzle'), id);
await page.getByRole('button', { name: 'Show solution' }).click();
await inPhase('done');
const missedRating = await rating();
assert.ok(missedRating < solvedRating, 'a miss must lower the rating');
ok(`puzzles start at ${startRating}, solved → ${solvedRating}, missed → ${missedRating}`);

await page.waitForTimeout(600);
await page.reload();
assert.equal(await rating(), missedRating);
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
