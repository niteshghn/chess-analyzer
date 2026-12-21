// Records docs/demo.mp4, docs/demo.gif and docs/screenshots/*.png from a running app.
// Needs analysed games, ffmpeg, `bunx playwright install chromium` and a signed-in `claude` CLI (for the chat part).
// Solving a drill changes its schedule, so point the app at a copy of your database first (see README, "Re-recording the demo").
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const URL = process.env.APP_URL ?? 'http://127.0.0.1:3001';
const size = { width: 1440, height: 900 };
const api = (p) => fetch(`${URL}/api${p}`).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The game with the most to show: the player's own blunders and misses.
const { games } = await api('/games?limit=300');
const score = (g) => (g.badgeCounts.blunder + g.badgeCounts.miss) * 3 + g.badgeCounts.mistake;
const game = games
  .filter((g) => g.analysisStatus === 'done' && g.userColor)
  .sort((a, b) => score(b) - score(a))[0];
if (!game) throw new Error('No analysed game found. Sync and analyse some games first.');
const { analysis } = await api(`/games/${game.id}`);
const blunder = analysis.plies.find((p) => p.color === game.userColor && p.classification === 'blunder');
const { drills } = await api(`/drills?gameId=${game.id}`);
const drill = drills[0];
if (!blunder || !drill) throw new Error(`Game ${game.id} has no blunder or no drill to show.`);

const tmp = mkdtempSync(join(tmpdir(), 'chess-demo-'));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: tmp, size } });
await ctx.addInitScript(() => {
  addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div');
    cursor.id = 'demo-cursor';
    cursor.style.cssText =
      'position:fixed;z-index:9999;left:-40px;top:0;width:22px;height:22px;margin:-11px;border-radius:50%;background:#ffd23fb0;border:2px solid #fff;pointer-events:none';
    const caption = document.createElement('div');
    caption.id = 'demo-caption';
    caption.style.cssText =
      'position:fixed;z-index:9998;left:50%;bottom:4px;transform:translateX(-50%);padding:8px 20px;border-radius:999px;background:#0b0f1aee;border:1px solid #4f9cf0;color:#fff;font:700 19px system-ui;white-space:nowrap;pointer-events:none;visibility:hidden';
    document.body.append(cursor, caption);
    addEventListener('mousemove', (e) => {
      cursor.style.left = `${e.clientX}px`;
      cursor.style.top = `${e.clientY}px`;
    });
  });
});
const page = await ctx.newPage();
const started = Date.now();
page.on('pageerror', (e) => console.error('page error:', e.message));

const caption = (text) =>
  page.evaluate((t) => {
    const el = document.getElementById('demo-caption');
    el.textContent = t;
    el.style.visibility = t ? 'visible' : 'hidden';
  }, text);
async function shot(name) {
  const text = await page.locator('#demo-caption').textContent();
  const cursor = (v) =>
    page.evaluate((x) => (document.getElementById('demo-cursor').style.visibility = x), v);
  await caption('');
  await cursor('hidden');
  await page.screenshot({ path: `docs/screenshots/${name}.png` });
  await cursor('visible');
  await caption(text);
}
async function click(locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.mouse.down();
  await page.mouse.up();
}
async function drag(uci) {
  const box = await page.locator('cg-container').first().boundingBox();
  const at = (sq) => {
    const file = sq.charCodeAt(0) - 97;
    const rank = Number(sq[1]) - 1;
    const white = drill.userColor === 'white';
    return [
      box.x + (((white ? file : 7 - file) + 0.5) * box.width) / 8,
      box.y + (((white ? 7 - rank : rank) + 0.5) * box.height) / 8,
    ];
  };
  await page.mouse.move(...at(uci.slice(0, 2)), { steps: 12 });
  await page.mouse.down();
  await page.mouse.move(...at(uci.slice(2, 4)), { steps: 18 });
  await page.mouse.up();
}
const button = (name) => page.getByRole('button', { name }).first();
const cut = {};

try {
  await page.goto(`${URL}/#/games`);
  await page.waitForSelector('text=Review');
  cut.start = (Date.now() - started) / 1000 + 0.4;
  await caption('Sync your games and analyse them with Stockfish');
  await sleep(2600);
  await shot('games');

  await page.goto(`${URL}/#/review/${game.id}`);
  await page.waitForSelector('text=Start Review');
  await caption('Game Review: accuracy, move classes and a coach summary');
  await sleep(2600);
  await shot('review-summary');
  await caption('Eight board skins, one click each');
  for (const name of ['Emerald', 'Neon Violet', 'Sunset', 'Ocean']) {
    await click(page.getByRole('radio', { name }));
    await sleep(700);
  }

  await caption('Step through every move');
  await click(button('Start Review'));
  for (let i = 0; i < 6; i++) {
    await click(button('Next →'));
    await sleep(380);
  }
  await caption('See why a move was a blunder, and what was better');
  await click(page.locator(`[data-ply="${blunder.ply}"]`));
  await sleep(1300);
  await click(button('Explain'));
  await sleep(1500);
  await click(button('★ Best'));
  await sleep(1800);
  await shot('review-move');

  await page.goto(`${URL}/#/learn?game=${game.id}`);
  await page.waitForSelector('text=Find a better move!');
  await caption('Learn from Mistakes: replay your own blunders as drills');
  await sleep(1900);
  await drag(drill.playedMoveUci);
  await page.waitForSelector('text=/exact .* from your game/');
  await sleep(2400);
  await click(button('Coach hint'));
  await sleep(900);
  await click(button('Highlight piece'));
  await sleep(1300);
  await shot('learn-from-mistakes');
  for (let k = 0; k < drill.solutionLineUci.length; k += 2) {
    await drag(drill.solutionLineUci[k]);
    await sleep(1400);
  }
  await page.waitForSelector('text=Next drill');
  await caption('Solved drills come back on a spaced-repetition schedule');
  await sleep(2000);

  await page.goto(`${URL}/#/insights`);
  await page.waitForSelector('text=Tactical blindspots');
  await caption('Insights: trends, blind spots, openings and time trouble');
  await sleep(2300);
  await shot('insights');
  await page.mouse.move(720, 500);
  for (let i = 0; i < 25; i++) {
    await page.mouse.wheel(0, 30);
    await sleep(50);
  }
  await sleep(1500);

  await page.goto(`${URL}/#/chat?game=${game.id}`);
  await page.waitForSelector('text=Coach Chat');
  await page.evaluate(() => scrollTo(0, 0));
  await caption('Coach Chat: ask an AI about your own games');
  await click(page.getByRole('button', { name: 'Claude Code', exact: true }));
  await sleep(900);
  await click(page.getByText('What was the turning point of this game?'));
  await sleep(700);
  cut.waitFrom = (Date.now() - started) / 1000;
  await page.waitForFunction(() => !document.body.textContent.includes('Coach is reading your games'), null, {
    timeout: 200000,
  });
  cut.waitTo = (Date.now() - started) / 1000;
  await page.waitForSelector('button:has-text("Send")', { timeout: 200000 });
  await sleep(2500);
  await shot('coach-chat');
  await sleep(300);
} finally {
  await ctx.close();
  await browser.close();
}

const raw = await page.video().path();
const ffmpeg = (...args) =>
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const keep = `select='gte(t,${cut.start})*not(between(t,${cut.waitFrom},${cut.waitTo}))',setpts=N/25/TB`;
ffmpeg(
  '-i',
  raw,
  '-vf',
  `fps=25,${keep}`,
  '-c:v',
  'libx264',
  '-crf',
  '20',
  '-preset',
  'slow',
  '-pix_fmt',
  'yuv420p',
  '-movflags',
  '+faststart',
  '-an',
  'docs/demo.mp4',
);
ffmpeg(
  '-i',
  'docs/demo.mp4',
  '-vf',
  'setpts=PTS/1.6,fps=8,scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
  'docs/demo.gif',
);
rmSync(tmp, { recursive: true });
console.log('Wrote docs/demo.mp4, docs/demo.gif and docs/screenshots/', cut);
