// Rebuilds apps/web/public/puzzles from the Lichess puzzle database (CC0, https://database.lichess.org/#puzzles):
//   curl -s https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | bun scripts/build-puzzles.ts
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PUZZLE_BAND, playUci, puzzleBand } from '../packages/core';

const PER_BAND = 2500;
// length, result and phase tags say nothing about the tactic
const SKIP =
  /^(short|long|veryLong|oneMove|crushing|advantage|equality|middlegame|opening|endgame|master|masterVsMaster|superGM|mate)$/;
const bands = new Map<number, string[]>();
let first = true;

for await (const line of createInterface({ input: process.stdin })) {
  if (first) {
    first = false; // header
    continue;
  }
  const [id, fen, moves, rating, deviation, popularity, plays, themes] = line.split(',');
  const r = Number(rating);
  const band = puzzleBand(r);
  const list = bands.get(band) ?? [];
  if (list.length >= PER_BAND) continue;
  // the easiest and hardest puzzles are played and liked less, so accept more of them there
  const rare = r < 900 || r >= 2400;
  if (Number(popularity) < (rare ? 70 : 85) || Number(plays) < (rare ? 100 : 500) || Number(deviation) > 100)
    continue;
  const uci = moves.split(' ');
  if (uci.some((m, i) => i % 2 === 1 && /[nbr]$/.test(m.slice(4)))) continue; // the board always promotes to a queen
  let pos: string | null = fen;
  for (const m of uci) pos = pos && playUci(pos, m);
  if (!pos) continue;
  const tactics = themes.split(' ').filter((t) => !SKIP.test(t));
  list.push([id, rating, fen, moves, tactics.slice(0, 4).join(' ')].join('\t'));
  bands.set(band, list);
}

const dir = join(import.meta.dir, '../apps/web/public/puzzles');
await mkdir(dir, { recursive: true });
for (let b = PUZZLE_BAND.min; b <= PUZZLE_BAND.max; b += PUZZLE_BAND.size) {
  const list = bands.get(b) ?? [];
  await Bun.write(join(dir, `${b}.tsv`), `${list.join('\n')}\n`);
  console.log(b, list.length);
}
