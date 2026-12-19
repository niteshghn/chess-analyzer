import { attacks, between, ray } from 'chessops/attacks';
import type { Board } from 'chessops/board';
import type { Position } from 'chessops/chess';
import type { Role } from 'chessops/types';
import { makeSquare, opposite, parseUci } from 'chessops/util';
import { posFromFen } from './pgn';
import type { Color, EngineLine, Phase, TacticalMotif } from './types';

export const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 };

export function material(board: Board, color: Color, nonPawnOnly = false): number {
  let sum = 0;
  for (const sq of board[color]) {
    const role = board.getRole(sq)!;
    if (role !== 'king' && !(nonPawnOnly && role === 'pawn')) sum += VALUE[role];
  }
  return sum;
}

const diff = (pos: Position, color: Color) =>
  material(pos.board, color) - material(pos.board, opposite(color));

/** Plays up to n plies of a UCI line, returning the reached position. */
function playLine(fen: string, pv: string[], n: number): Position {
  const pos = posFromFen(fen);
  for (const uci of pv.slice(0, n)) {
    const m = parseUci(uci);
    if (!m || !pos.isLegal(m)) break;
    pos.play(m);
  }
  return pos;
}

const attackersOf = (pos: Position, sq: number, by: Color) => pos.kingAttackers(sq, by, pos.board.occupied);

/** Enemy pieces attacked by the piece on `sq` that it would profit from attacking. */
function valuableTargets(pos: Position, sq: number): number[] {
  const piece = pos.board.get(sq);
  if (!piece) return [];
  const enemy = opposite(piece.color);
  const targets: number[] = [];
  for (const t of attacks(piece, sq, pos.board.occupied).intersect(pos.board[enemy])) {
    const role = pos.board.getRole(t)!;
    const undefended = attackersOf(pos, t, enemy).isEmpty();
    if (role === 'king' || VALUE[role] > VALUE[piece.role] || (undefended && VALUE[role] >= 3))
      targets.push(t);
  }
  return targets;
}

function pinOrSkewer(pos: Position, sq: number): { kind: 'pin' | 'skewer'; front: Role; back: Role } | null {
  const piece = pos.board.get(sq);
  if (!piece || !['bishop', 'rook', 'queen'].includes(piece.role)) return null;
  const enemy = opposite(piece.color);
  for (const front of attacks(piece, sq, pos.board.occupied).intersect(pos.board[enemy])) {
    const occ = pos.board.occupied.without(front);
    for (const back of attacks(piece, sq, occ).intersect(ray(sq, front)).intersect(pos.board[enemy])) {
      if (!between(sq, back).has(front)) continue;
      const f = pos.board.getRole(front)!;
      const b = pos.board.getRole(back)!;
      if ((b === 'king' || VALUE[b] > VALUE[f]) && VALUE[f] >= 3 && VALUE[f] < VALUE[piece.role] + 1)
        return { kind: 'pin', front: f, back: b };
      if ((f === 'king' || VALUE[f] > VALUE[b]) && VALUE[b] >= 3)
        return { kind: 'skewer', front: f, back: b };
    }
  }
  return null;
}

/** Slider attacks newly revealed by moving a piece off `from`. */
function discovered(before: Position, after: Position, movedTo: number, color: Color): Role | null {
  const enemy = opposite(color);
  for (const s of after.board.sliders().intersect(after.board[color]).without(movedTo)) {
    const p = after.board.get(s)!;
    const was = attacks(p, s, before.board.occupied);
    for (const t of attacks(p, s, after.board.occupied).diff(was).intersect(after.board[enemy])) {
      const role = after.board.getRole(t)!;
      if (role === 'king' || VALUE[role] >= 3) return role;
    }
  }
  return null;
}

function trappedPiece(pos: Position, color: Color): { role: Role; square: string } | null {
  const enemy = opposite(color);
  for (const sq of pos.board[color].diff(pos.board.pawn).diff(pos.board.king)) {
    const role = pos.board.getRole(sq)!;
    const attackers = attackersOf(pos, sq, enemy);
    if (attackers.isEmpty()) continue;
    const cheapest = Math.min(...[...attackers].map((a) => VALUE[pos.board.getRole(a)!]));
    if (cheapest >= VALUE[role] && !attackersOf(pos, sq, color).isEmpty()) continue;
    // any safe escape or profitable capture?
    const ctx = pos.ctx();
    let safe = false;
    for (const to of pos.dests(sq, ctx)) {
      const captured = pos.board.getRole(to);
      if ((captured && VALUE[captured] >= VALUE[role]) || attackersOf(pos, to, enemy).isEmpty()) {
        safe = true;
        break;
      }
    }
    if (!safe) return { role, square: makeSquare(sq) };
  }
  return null;
}

export interface MotifDetails {
  lostPiece?: { role: Role; square: string };
  forkTargets?: Role[];
  pinned?: { front: Role; back: Role };
  mateIn?: number;
  trapped?: { role: Role; square: string };
  discoveredTarget?: Role;
  materialLoss?: number;
}

export interface MotifInput {
  fenBefore: string;
  fenAfter: string;
  color: Color;
  playedUci: string;
  topLines: EngineLine[]; // at fenBefore, mover perspective
  replyLine?: EngineLine; // at fenAfter, opponent perspective
  winPctBefore: number;
  winPctAfter: number;
  phase: Phase;
  clockSec?: number;
  timeSpentSec?: number;
  baseTimeSec?: number;
}

/** Deterministic tactical tagger for a (bad) move. Grounded only in board state + engine lines. */
export function detectMotifs(i: MotifInput): { motifs: TacticalMotif[]; details: MotifDetails } {
  const motifs = new Set<TacticalMotif>();
  const details: MotifDetails = {};
  const before = posFromFen(i.fenBefore);
  const best = i.topLines[0];
  const bestUci = best?.pv[0];
  const reply = i.replyLine;

  // --- what the played move allowed ---
  if (reply?.mate !== undefined && reply.mate > 0) {
    motifs.add('allowed_mate');
    details.mateIn = reply.mate;
    const end = playLine(i.fenAfter, reply.pv, reply.mate * 2);
    const king = end.board.kingOf(i.color);
    if (end.isCheckmate() && king !== undefined) {
      const backRank = i.color === 'white' ? 0 : 7;
      const checkers = attackersOf(end, king, opposite(i.color));
      if (
        Math.floor(king / 8) === backRank &&
        [...checkers].some(
          (c) => ['rook', 'queen'].includes(end.board.getRole(c)!) && Math.floor(c / 8) === backRank,
        )
      )
        motifs.add('back_rank');
    }
  } else if (reply?.pv.length) {
    const startDiff = diff(before, i.color);
    const endPos = playLine(i.fenAfter, reply.pv, reply.pv.length >= 4 ? 4 : 2);
    const loss = startDiff - diff(endPos, i.color);
    const after = posFromFen(i.fenAfter);
    const r1 = parseUci(reply.pv[0]);
    if (loss >= 2 && r1 && 'from' in r1) {
      details.materialLoss = loss;
      const victim = after.board.get(r1.to);
      if (victim && victim.color === i.color) {
        details.lostPiece = { role: victim.role, square: makeSquare(r1.to) };
        const defended = !attackersOf(after, r1.to, i.color).isEmpty();
        const attackerRole = after.board.getRole(r1.from)!;
        motifs.add(
          !defended || VALUE[attackerRole] < VALUE[victim.role] ? 'hanging_piece' : 'material_blunder',
        );
      } else {
        const afterReply = playLine(i.fenAfter, reply.pv, 1);
        const forkT = valuableTargets(afterReply, r1.to);
        if (forkT.length >= 2) {
          motifs.add('allowed_fork');
          details.forkTargets = forkT.map((t) => afterReply.board.getRole(t)!);
        } else {
          const trapped = trappedPiece(afterReply, i.color);
          if (trapped) {
            motifs.add('trapped_piece');
            details.trapped = trapped;
          } else motifs.add(afterReply.isCheck() ? 'king_safety' : 'material_blunder');
        }
      }
    } else if (r1 && i.winPctBefore - i.winPctAfter >= 10 && playLine(i.fenAfter, reply.pv, 1).isCheck())
      motifs.add('king_safety');
  }

  // --- what the best move would have achieved ---
  if (bestUci && bestUci !== i.playedUci) {
    const bm = parseUci(bestUci);
    if (best.mate !== undefined && best.mate > 0) {
      motifs.add('missed_mate');
      details.mateIn ??= best.mate;
    } else if (bm && 'from' in bm) {
      const afterBest = playLine(i.fenBefore, [bestUci], 1);
      const gain =
        diff(playLine(i.fenBefore, best.pv, best.pv.length >= 3 ? 3 : 1), i.color) - diff(before, i.color);
      const forkT = valuableTargets(afterBest, bm.to);
      const ps = pinOrSkewer(afterBest, bm.to);
      const disc = discovered(before, afterBest, bm.to, i.color);
      if (forkT.length >= 2) {
        motifs.add('missed_fork');
        details.forkTargets ??= forkT.map((t) => afterBest.board.getRole(t)!);
      } else if (ps) {
        motifs.add(ps.kind === 'pin' ? 'missed_pin' : 'missed_skewer');
        details.pinned = { front: ps.front, back: ps.back };
      } else if (disc && gain >= 2) {
        motifs.add('missed_discovered_attack');
        details.discoveredTarget = disc;
      } else if (gain >= 2 && before.board.has(bm.to)) motifs.add('missed_capture');
    }
  }

  if (i.phase === 'endgame' && i.winPctBefore >= 75 && i.winPctAfter < 60) motifs.add('endgame_conversion');
  const base = i.baseTimeSec ?? 0;
  if (i.clockSec !== undefined && (i.clockSec < 30 || (base > 0 && i.clockSec < 0.15 * base)))
    motifs.add('time_trouble');
  else if (
    i.timeSpentSec !== undefined &&
    i.timeSpentSec < 2.5 &&
    i.clockSec !== undefined &&
    i.clockSec >= 60 &&
    i.clockSec >= 0.25 * base
  )
    motifs.add('impulsive');
  return { motifs: [...motifs], details };
}

/**
 * A real sacrifice: the engine's reply wins ≥2 points back, or the moved piece is left en prise
 * (undefended, or attacked by a cheaper piece) for ≥2 points more than it captured.
 */
export function isSacrifice(
  fenBefore: string,
  fenAfter: string,
  color: Color,
  playedUci: string,
  reply?: EngineLine,
): boolean {
  const before = posFromFen(fenBefore);
  const after = posFromFen(fenAfter);
  const m = parseUci(playedUci);
  if (m && 'from' in m) {
    const moved = after.board.get(m.to);
    if (moved && moved.color === color && moved.role !== 'king' && moved.role !== 'pawn') {
      const captured = before.board.getRole(m.to);
      const attackers = attackersOf(after, m.to, opposite(color));
      if (!attackers.isEmpty() && VALUE[moved.role] - (captured ? VALUE[captured] : 0) >= 2) {
        const cheapest = Math.min(...[...attackers].map((a) => VALUE[after.board.getRole(a)!]));
        if (attackersOf(after, m.to, color).isEmpty() || cheapest < VALUE[moved.role]) return true;
      }
    }
  }
  if (!reply?.pv.length) return false;
  const r1 = parseUci(reply.pv[0]);
  if (!r1 || !('from' in r1) || after.board.get(r1.to)?.color !== color) return false;
  return diff(before, color) - diff(playLine(fenAfter, reply.pv, 2), color) >= 2;
}

/** Non-pawn material per side, used for phase detection. */
export function nonPawnMaterial(fen: string): { white: number; black: number } {
  const b = posFromFen(fen).board;
  return { white: material(b, 'white', true), black: material(b, 'black', true) };
}
