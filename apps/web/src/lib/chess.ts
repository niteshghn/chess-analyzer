import { CLASS_META, type MoveClassification, posFromFen, stdUci, winPctFromCp } from '@ca/core';
import type { DrawShape } from 'chessground/draw';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseSquare } from 'chessops/util';

/** Board move (orig → dest) to standard UCI + SAN + resulting FEN. Promotions auto-queen. */
export function boardMove(fen: string, orig: string, dest: string) {
  const pos = posFromFen(fen);
  const from = parseSquare(orig)!;
  const to = parseSquare(dest)!;
  const piece = pos.board.get(from);
  const promo = piece?.role === 'pawn' && (dest[1] === '8' || dest[1] === '1');
  // shortcut: always promote to a queen; add a picker if underpromotion drills matter
  const move = { from, to, promotion: promo ? ('queen' as const) : undefined };
  const uci = stdUci(pos, move);
  const san = makeSan(pos, move);
  pos.play(move);
  return { uci, san, fenAfter: makeFen(pos.toSetup()), mate: pos.isCheckmate() };
}

export const evalText = (cp?: number, mate?: number) =>
  mate !== undefined
    ? mate === 0
      ? '#'
      : `${mate > 0 ? '' : '-'}M${Math.abs(mate)}`
    : `${(cp ?? 0) > 0 ? '+' : ''}${((cp ?? 0) / 100).toFixed(2)}`;

/** White's win % for an eval in White's perspective. */
export const whiteWin = (cp?: number, mate?: number) =>
  mate !== undefined ? (mate > 0 ? 100 : mate < 0 ? 0 : 50) : winPctFromCp(cp ?? 0);

export function badgeSvg(c: MoveClassification) {
  const m = CLASS_META[c];
  const sym = c === 'book' ? '' : m.symbol;
  const book =
    c === 'book'
      ? '<path d="M66 12h12a4 4 0 0 1 4 4v14a4 4 0 0 0-4-4H66zM90 12H78a4 4 0 0 0-4 4v14a4 4 0 0 1 4-4h12z" fill="#fff"/>'
      : '';
  const size = sym.length > 1 ? 20 : 24;
  return `<g filter="drop-shadow(0 1px 1px rgba(0,0,0,.5))"><circle cx="78" cy="22" r="19" fill="${m.color}" stroke="#fff" stroke-width="2.5"/>${book}<text x="78" y="${22 + size * 0.36}" text-anchor="middle" font-size="${size}" font-weight="800" font-family="system-ui,sans-serif" fill="#fff">${sym}</text></g>`;
}

export const uciSquares = (uci: string) => [uci.slice(0, 2), uci.slice(2, 4)] as [string, string];

export function arrow(uci: string, brush: string): DrawShape {
  const [orig, dest] = uciSquares(uci);
  return { orig, dest, brush } as DrawShape;
}
