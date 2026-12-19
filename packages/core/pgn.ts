import type { Position } from 'chessops/chess';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { parseComment, parsePgn, startingPosition } from 'chessops/pgn';
import { makeSan, parseSan } from 'chessops/san';
import type { Move } from 'chessops/types';
import { makeSquare, makeUci, parseUci } from 'chessops/util';
import type { Color, GameRecord, ParsedPly } from './types';

export const posFromFen = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();

/** Board + turn + castling + ep: identifies a position regardless of move counters. */
export const epd = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** Standard UCI (castling as e1g1, the form engines use); chessops encodes castling as king-takes-rook. */
export function stdUci(pos: Position, move: Move): string {
  if ('from' in move) {
    const piece = pos.board.get(move.from);
    const target = pos.board.get(move.to);
    if (piece?.role === 'king' && target?.role === 'rook' && target.color === piece.color)
      return makeSquare(move.from) + makeSquare(move.to > move.from ? move.from + 2 : move.from - 2);
  }
  return makeUci(move);
}

export function uciToSan(fen: string, uci: string): string {
  const pos = posFromFen(fen);
  const move = parseUci(uci);
  return move && pos.isLegal(move) ? makeSan(pos, move) : uci;
}

/** Converts a UCI line to SAN, stopping at the first illegal move. */
export function pvToSan(fen: string, pv: string[], max = 12): string[] {
  const pos = posFromFen(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, max)) {
    const move = parseUci(uci);
    if (!move || !pos.isLegal(move)) break;
    out.push(makeSan(pos, move));
    pos.play(move);
  }
  return out;
}

/** Plays a UCI move and returns the new FEN (or null if illegal). */
export function playUci(fen: string, uci: string): string | null {
  const pos = posFromFen(fen);
  const move = parseUci(uci);
  if (!move || !pos.isLegal(move)) return null;
  pos.play(move);
  return makeFen(pos.toSetup());
}

export function parseTimeControl(tc: string | undefined): { base: number; inc: number } | null {
  if (!tc || tc.includes('/') || tc === '-') return null;
  const [b, i] = tc.split('+').map(Number);
  return Number.isFinite(b) ? { base: b, inc: Number.isFinite(i) ? i : 0 } : null;
}

export function timeClassOf(tc: string | undefined): GameRecord['timeClass'] {
  if (tc?.includes('/')) return 'daily';
  const t = parseTimeControl(tc);
  if (!t) return 'classical';
  const est = t.base + 40 * t.inc;
  return est < 180 ? 'bullet' : est < 600 ? 'blitz' : est < 1800 ? 'rapid' : 'classical';
}

export interface ParsedGame {
  headers: Record<string, string>;
  startFen: string;
  plies: ParsedPly[];
}

export function parseGames(pgnText: string): ParsedGame[] {
  return parsePgn(pgnText)
    .map((game) => {
      const headers = Object.fromEntries(game.headers);
      const posResult = startingPosition(game.headers);
      if (posResult.isErr) return null;
      const pos = posResult.unwrap();
      const startFen = makeFen(pos.toSetup());
      const tc = parseTimeControl(headers.TimeControl);
      const lastClock: Record<Color, number | undefined> = { white: tc?.base, black: tc?.base };
      const plies: ParsedPly[] = [];
      for (const node of game.moves.mainlineNodes()) {
        const move = parseSan(pos, node.data.san);
        if (!move) break; // illegal move: keep what we have
        const color: Color = pos.turn;
        const fenBefore = makeFen(pos.toSetup());
        const san = makeSan(pos, move);
        const uci = stdUci(pos, move);
        pos.play(move);
        let clockSec: number | undefined;
        for (const c of node.data.comments ?? []) {
          const clk = parseComment(c).clock;
          if (clk !== undefined) clockSec = clk;
        }
        let timeSpentSec: number | undefined;
        if (clockSec !== undefined && lastClock[color] !== undefined) {
          timeSpentSec = Math.max(0, Math.round((lastClock[color]! - clockSec + (tc?.inc ?? 0)) * 10) / 10);
        }
        if (clockSec !== undefined) lastClock[color] = clockSec;
        plies.push({
          ply: plies.length + 1,
          color,
          san,
          uci,
          fenBefore,
          fenAfter: makeFen(pos.toSetup()),
          clockSec,
          timeSpentSec,
        });
      }
      return { headers, startFen, plies };
    })
    .filter((g): g is ParsedGame => g !== null && g.plies.length > 0);
}

/** Lichess chess-openings TSV (eco, name, pgn) → set of book positions + names. */
export interface OpeningBook {
  has(fen: string): boolean;
  name(fen: string): { eco: string; name: string } | undefined;
}

export function buildBook(tsv: string): OpeningBook {
  const positions = new Set<string>();
  const names = new Map<string, { eco: string; name: string }>();
  for (const line of tsv.split('\n').slice(1)) {
    const [eco, name, pgn] = line.split('\t');
    if (!pgn) continue;
    const pos = Chess.default();
    for (const tok of pgn.split(/\s+/)) {
      if (!tok || /^\d+\.$/.test(tok)) continue;
      const move = parseSan(pos, tok);
      if (!move) break;
      pos.play(move);
      positions.add(epd(makeFen(pos.toSetup())));
    }
    names.set(epd(makeFen(pos.toSetup())), { eco, name });
  }
  return { has: (fen) => positions.has(epd(fen)), name: (fen) => names.get(epd(fen)) };
}

/** Deepest named opening reached by the game. */
export function detectOpening(book: OpeningBook, plies: ParsedPly[]) {
  let found: { eco: string; name: string } | undefined;
  for (const p of plies.slice(0, 30)) found = book.name(p.fenAfter) ?? found;
  return found;
}
