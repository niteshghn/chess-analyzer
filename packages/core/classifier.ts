import type { EngineLine, MoveClassification } from './types';

/** Expected win % for the side whose perspective `cp` is in. */
export const winPctFromCp = (cp: number) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

export function winPct(line: Pick<EngineLine, 'cp' | 'mate'> | undefined): number {
  if (!line) return 50;
  if (line.mate !== undefined) return line.mate > 0 ? 100 : 0; // mate 0 = side to move is mated
  return winPctFromCp(line.cp ?? 0);
}

export const moveAccuracy = (deltaW: number) =>
  Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * Math.max(0, deltaW)) - 3.1669));

export interface ClassifyInput {
  deltaW: number;
  winBefore: number;
  winAfter: number;
  isBest: boolean;
  isBook: boolean;
  gap12?: number; // mover's Win% gap between engine line 1 and 2 (undefined = fewer than 2 lines)
  opponentGap?: number; // opponent's gap after the move
  hadForcedMate: boolean;
  allowsForcedMate: boolean;
  isSacrifice: boolean;
  isRecapture: boolean;
  deliversMate: boolean;
  /** Opponent's previous move handed us a winning chance. */
  opponentErred: boolean;
}

export function classify(c: ClassifyInput): MoveClassification {
  const { deltaW: d } = c;
  if (c.isBook && d < 5) return 'book';
  if (c.opponentErred && d >= 12 && c.winAfter >= 35 && !c.allowsForcedMate) return 'miss';
  if (d > 20 || (c.hadForcedMate && c.winAfter <= 50) || (c.allowsForcedMate && c.winBefore > 30))
    return 'blunder';
  if (d > 10) return 'mistake';
  // already-winning positions only count when the sacrifice is the forced mate itself
  if (d <= 2 && c.isSacrifice && c.winAfter >= 45 && (c.winBefore < 85 || (c.hadForcedMate && c.isBest)))
    return 'brilliant';
  if (c.deliversMate) return 'best';
  if (
    (c.isBest || d <= 1.5) &&
    c.gap12 !== undefined &&
    !c.isRecapture &&
    (c.gap12 >= 12 || (c.opponentErred && c.gap12 >= 8))
  )
    return 'great';
  if (d > 1.5 && d <= 6 && (c.opponentGap ?? 0) >= 15 && c.winAfter >= 40) return 'tricky';
  if (d > 5) return 'inaccuracy';
  if (c.isBest || d <= 0.5) return 'best';
  if (d <= 2) return 'excellent';
  return 'good';
}

const stdDev = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};

/**
 * Lichess-style game accuracy: mean of the volatility-weighted mean and the harmonic mean
 * of per-move accuracies. `whiteWin` holds White's Win% for every position (plies + 1 entries).
 */
export function gameAccuracy(
  whiteWin: number[],
  moves: { accuracy: number; isWhite: boolean; isBook: boolean }[],
): { white: number | null; black: number | null } {
  const size = Math.min(8, Math.max(2, Math.floor(whiteWin.length / 10)));
  const windows: number[][] = [];
  for (let k = 0; k < size - 2; k++) windows.push(whiteWin.slice(0, size));
  for (let k = 0; k + size <= whiteWin.length; k++) windows.push(whiteWin.slice(k, k + size));
  const weights = windows.map((w) => Math.min(12, Math.max(0.5, stdDev(w))));
  const out = (isWhite: boolean) => {
    const xs = moves
      .map((m, k) => ({ ...m, w: weights[k] ?? 1 }))
      .filter((m) => m.isWhite === isWhite && !m.isBook);
    if (!xs.length) return null;
    const weighted = xs.reduce((a, m) => a + m.accuracy * m.w, 0) / xs.reduce((a, m) => a + m.w, 0);
    // shortcut: floor of 5 keeps one catastrophic move from zeroing the harmonic mean; tune vs real data later
    const harmonic = xs.length / xs.reduce((a, m) => a + 1 / Math.max(5, m.accuracy), 0);
    return Math.round(((weighted + harmonic) / 2) * 10) / 10;
  };
  return { white: out(true), black: out(false) };
}

// Accuracy ↔ rating anchor points (piecewise linear), roughly matching Chess.com's game-rating feel.
const CURVE: [number, number][] = [
  [30, 400],
  [50, 700],
  [60, 950],
  [70, 1300],
  [78, 1650],
  [84, 2000],
  [89, 2350],
  [93, 2650],
  [97, 3000],
];

function interp(x: number, pts: [number, number][]) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let k = 1; k < pts.length; k++) {
    const [x0, y0] = pts[k - 1];
    const [x1, y1] = pts[k];
    if (x <= x1) return y0 + ((x - x0) * (y1 - y0)) / (x1 - x0);
  }
  return pts[pts.length - 1][1];
}

export const expectedAccuracy = (rating: number) =>
  interp(
    rating,
    CURVE.map(([a, r]) => [r, a]),
  );

/** Anchored to a rating (opponent's, else own), moved by how far accuracy beats the tier's expectation. */
export function estimateRating(accuracy: number | null, anchor: number | undefined): number {
  if (accuracy === null) return anchor ?? 0;
  const est =
    anchor && anchor > 0 ? anchor + 35 * (accuracy - expectedAccuracy(anchor)) : interp(accuracy, CURVE);
  return Math.round(Math.min(3000, Math.max(400, est)) / 50) * 50;
}

export function phaseBadge(acc: number | null): MoveClassification | null {
  if (acc === null) return null;
  if (acc >= 90) return 'best';
  if (acc >= 80) return 'excellent';
  if (acc >= 65) return 'good';
  if (acc >= 50) return 'inaccuracy';
  if (acc >= 35) return 'mistake';
  return 'blunder';
}
