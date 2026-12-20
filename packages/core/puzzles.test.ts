import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { playUci } from './pgn';
import { nextPuzzleRating, PUZZLE_BAND, parsePuzzle, puzzleBand } from './puzzles';

test('rating moves with the result, faster at the start', () => {
  expect(nextPuzzleRating(1500, 1500, true, 0)).toBe(1520);
  expect(nextPuzzleRating(1500, 1500, false, 0)).toBe(1480);
  expect(nextPuzzleRating(1500, 1500, true, 20)).toBe(1510);
  expect(nextPuzzleRating(1500, 1900, true, 20)).toBe(1518); // harder puzzle, bigger gain
  expect(nextPuzzleRating(100, 100, false, 0)).toBe(100);
});

test('every rating has a file of playable puzzles', async () => {
  expect(puzzleBand(1549)).toBe(1500);
  expect(puzzleBand(0)).toBe(PUZZLE_BAND.min);
  expect(puzzleBand(9999)).toBe(PUZZLE_BAND.max);
  for (let band = PUZZLE_BAND.min; band <= PUZZLE_BAND.max; band += PUZZLE_BAND.size) {
    const file = Bun.file(join(import.meta.dir, `../../apps/web/public/puzzles/${band}.tsv`));
    const lines = (await file.text()).trimEnd().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(500);
    for (const line of lines.slice(0, 20)) {
      const p = parsePuzzle(line);
      expect(puzzleBand(p.rating)).toBe(band);
      expect(p.moves.length % 2).toBe(0); // ends on the solver's move
      let fen: string | null = p.fen;
      for (const m of p.moves) fen = fen && playUci(fen, m);
      expect(fen).not.toBeNull();
    }
  }
});
