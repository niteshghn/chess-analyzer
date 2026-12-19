import { describe, expect, test } from 'bun:test';
import { classify, estimateRating, gameAccuracy, moveAccuracy, winPctFromCp } from './classifier';
import { detectMotifs } from './motifs';
import { buildBook, parseGames } from './pgn';
import { drillStatus, schedule } from './srs';

const base = {
  winBefore: 50,
  winAfter: 50,
  isBest: false,
  isBook: false,
  hadForcedMate: false,
  allowsForcedMate: false,
  isSacrifice: false,
  isRecapture: false,
  deliversMate: false,
  opponentErred: false,
};

describe('classifier', () => {
  test('win% and accuracy curves', () => {
    expect(winPctFromCp(0)).toBe(50);
    expect(winPctFromCp(100)).toBeCloseTo(59.1, 1);
    expect(moveAccuracy(0)).toBeCloseTo(100, 0);
    expect(moveAccuracy(50)).toBeLessThan(10);
  });

  test('ΔW thresholds map to the 11 tiers', () => {
    expect(classify({ ...base, deltaW: 25 })).toBe('blunder');
    expect(classify({ ...base, deltaW: 15 })).toBe('mistake');
    expect(classify({ ...base, deltaW: 7 })).toBe('inaccuracy');
    expect(classify({ ...base, deltaW: 3 })).toBe('good');
    expect(classify({ ...base, deltaW: 1 })).toBe('excellent');
    expect(classify({ ...base, deltaW: 0, isBest: true })).toBe('best');
    expect(classify({ ...base, deltaW: 0, isBest: true, gap12: 20 })).toBe('great');
    expect(classify({ ...base, deltaW: 0, isBest: true, gap12: 20, isRecapture: true })).toBe('best');
    expect(classify({ ...base, deltaW: 1, isSacrifice: true, winAfter: 55 })).toBe('brilliant');
    expect(classify({ ...base, deltaW: 3, opponentGap: 30 })).toBe('tricky');
    expect(classify({ ...base, deltaW: 0, isBook: true })).toBe('book');
    expect(classify({ ...base, deltaW: 15, opponentErred: true, winBefore: 80, winAfter: 65 })).toBe('miss');
    expect(classify({ ...base, deltaW: 0, hadForcedMate: true, winAfter: 50 })).toBe('blunder');
    // sacrifice into a forced mate counts even from a won position; plain mate is just best
    expect(
      classify({
        ...base,
        deltaW: 0,
        isBest: true,
        isSacrifice: true,
        hadForcedMate: true,
        winBefore: 100,
        winAfter: 100,
      }),
    ).toBe('brilliant');
    expect(
      classify({
        ...base,
        deltaW: 0,
        isBest: true,
        gap12: 50,
        deliversMate: true,
        winBefore: 100,
        winAfter: 100,
      }),
    ).toBe('best');
  });

  test('game accuracy and estimated rating', () => {
    const perfect = gameAccuracy(
      [50, 50, 50, 50, 50],
      [0, 1, 2, 3].map((k) => ({ accuracy: 100, isWhite: k % 2 === 0, isBook: false })),
    );
    expect(perfect.white).toBe(100);
    expect(estimateRating(95, 1500)).toBeGreaterThan(1800);
    expect(estimateRating(50, 1500)).toBeLessThan(1000);
  });
});

describe('srs', () => {
  test('1 → 4 → 12 days → mastered; failure resets', () => {
    let d = { easeFactor: 2.5, intervalDays: 0, repetitions: 0, attempts: 0, nextReviewAt: 0 };
    const intervals: number[] = [];
    for (let k = 0; k < 4; k++) {
      d = { ...d, ...schedule(d, 'solved', 0) };
      intervals.push(d.intervalDays);
    }
    expect(intervals.slice(0, 3)).toEqual([1, 4, 12]);
    expect(drillStatus({ ...d, lastResult: 'solved' }, 0)).toBe('mastered');
    const failed = schedule(d, 'failed', 0);
    expect(failed.repetitions).toBe(0);
    expect(failed.intervalDays).toBe(1);
  });
});

describe('pgn', () => {
  test('parses moves, %clk and time spent', () => {
    const [g] = parseGames(
      '[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:01]} e5 {[%clk 0:02:55]} 2. Nf3 {[%clk 0:02:50]} *',
    );
    expect(g.plies.map((p) => p.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(g.plies[1].timeSpentSec).toBe(7);
    expect(g.plies[2].timeSpentSec).toBe(13);
    expect(g.plies[0].uci).toBe('e2e4');
  });

  test('castling uses engine-style UCI', () => {
    const [g] = parseGames('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O *');
    expect(g.plies[6].uci).toBe('e1g1');
  });

  test('opening book lookup', () => {
    const book = buildBook("eco\tname\tpgn\nC20\tKing's Pawn Game\t1. e4 e5\n");
    const [g] = parseGames('1. e4 e5 2. Qh5 *');
    expect(book.has(g.plies[1].fenAfter)).toBe(true);
    expect(book.has(g.plies[2].fenAfter)).toBe(false);
    expect(book.name(g.plies[1].fenAfter)?.eco).toBe('C20');
  });
});

describe('motifs', () => {
  test('detects a missed knight fork of king and rook', () => {
    const fen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
    const { motifs, details } = detectMotifs({
      fenBefore: fen,
      fenAfter: '4k3/8/8/1N6/8/8/4K3/8 b - - 1 1',
      color: 'white',
      playedUci: 'e1e2',
      topLines: [{ cp: 500, pv: ['b5c7', 'e8d7', 'c7a8'], depth: 10 }],
      winPctBefore: 90,
      winPctAfter: 60,
      phase: 'endgame',
    });
    expect(motifs).toContain('missed_fork');
    expect(details.forkTargets?.sort()).toEqual(['king', 'rook']);
  });

  test('detects a hanging piece', () => {
    // Bf1-c4 walks into the d6 knight with no defender.
    const { motifs, details } = detectMotifs({
      fenBefore: '4k3/8/3n4/8/8/8/8/4KB2 w - - 0 1',
      fenAfter: '4k3/8/3n4/8/2B5/8/8/4K3 b - - 1 1',
      color: 'white',
      playedUci: 'f1c4',
      topLines: [{ cp: 0, pv: ['e1e2'], depth: 10 }],
      replyLine: { cp: 300, pv: ['d6c4', 'e1e2'], depth: 10 },
      winPctBefore: 50,
      winPctAfter: 20,
      phase: 'endgame',
    });
    expect(motifs).toContain('hanging_piece');
    expect(details.lostPiece?.role).toBe('bishop');
  });
});
