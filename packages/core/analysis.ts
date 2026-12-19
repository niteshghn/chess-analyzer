import { parseUci } from 'chessops/util';
import { classify, estimateRating, gameAccuracy, moveAccuracy, phaseBadge, winPct } from './classifier';
import { detectMotifs, isSacrifice, nonPawnMaterial } from './motifs';
import { type OpeningBook, posFromFen, pvToSan, uciToSan } from './pgn';
import { explainMove, hintFor, summarizeGame } from './rule-coach';
import {
  type Color,
  type EngineLine,
  emptyCounts,
  type GameAnalysis,
  type MistakeDrill,
  type ParsedPly,
  type Phase,
  type PhaseBreakdown,
  type PlyAnalysis,
} from './types';

export interface PositionEval {
  lines: EngineLine[]; // side-to-move perspective; empty for terminal positions
}

export interface BuildInput {
  gameId: string;
  engineId: string;
  depth: number;
  plies: ParsedPly[];
  evals: PositionEval[]; // plies.length + 1 entries: start position, then after each ply
  book: OpeningBook | null;
  userColor?: Color;
  whiteRating?: number;
  blackRating?: number;
  result: string;
  baseTimeSec?: number;
  openingName?: string;
  now?: number;
}

const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
const DRILLABLE = new Set(['mistake', 'miss', 'blunder']);
const TACTICAL = ['missed_fork', 'missed_pin', 'missed_skewer', 'missed_discovered_attack', 'missed_capture'];

function withSan(fen: string, line: EngineLine | undefined): EngineLine | undefined {
  return line && { ...line, pvSan: pvToSan(fen, line.pv, 10) };
}

const toSquare = (uci: string) => {
  const m = parseUci(uci);
  return m && 'from' in m ? m.to : -1;
};

export function buildAnalysis(input: BuildInput): { analysis: GameAnalysis; drills: MistakeDrill[] } {
  const { plies, evals, book } = input;
  const now = input.now ?? Date.now();

  // Phases: opening = book + 5 moves (clamped), endgame = both sides under 13 points of non-pawn material.
  const bookFlags = plies.map((p) => !!book?.has(p.fenAfter) && p.ply <= 24);
  const lastBook = bookFlags.lastIndexOf(true) + 1;
  const openingEnd = Math.min(30, Math.max(20, lastBook + 10));
  let inEndgame = false;
  const phases: Phase[] = plies.map((p) => {
    const m = nonPawnMaterial(p.fenBefore);
    if (m.white < 13 && m.black < 13) inEndgame = true;
    return inEndgame ? 'endgame' : p.ply <= openingEnd ? 'opening' : 'middlegame';
  });

  const out: PlyAnalysis[] = [];
  for (const [k, p] of plies.entries()) {
    const lb = evals[k]?.lines ?? [];
    const la = evals[k + 1]?.lines ?? [];
    const after = posFromFen(p.fenAfter);
    const winBefore = winPct(lb[0]);
    let winAfter = after.isCheckmate() ? 100 : after.isStalemate() ? 50 : 100 - winPct(la[0]);
    const playedIdx = lb.findIndex((l) => l.pv[0] === p.uci);
    if (playedIdx > 0) winAfter = winPct(lb[playedIdx]); // same search as the best line: no depth mismatch
    const isBest = playedIdx === 0 || after.isCheckmate();
    const deltaW = isBest ? 0 : Math.max(0, winBefore - winAfter);
    const prev = out[k - 1];
    const prevCapture = prev && posFromFen(prev.fenBefore).board.has(toSquare(prev.uci));
    const isRecapture = !!prevCapture && toSquare(prev.uci) === toSquare(p.uci);
    const opponentErred =
      !!prev && prev.deltaW >= 10 && winBefore >= 60 && winBefore - (100 - prev.winPctBefore) >= 15;
    const reply = la[0];
    const classification = classify({
      deltaW,
      winBefore,
      winAfter,
      isBest,
      isBook: bookFlags[k],
      gap12: lb.length >= 2 ? winPct(lb[0]) - winPct(lb[1]) : undefined,
      opponentGap: la.length >= 2 ? winPct(la[0]) - winPct(la[1]) : undefined,
      hadForcedMate: (lb[0]?.mate ?? 0) > 0,
      allowsForcedMate: (reply?.mate ?? 0) > 0,
      isSacrifice:
        deltaW <= 2 &&
        (winBefore < 85 || (lb[0]?.mate ?? 0) > 0) &&
        isSacrifice(p.fenBefore, p.fenAfter, p.color, p.uci, reply),
      isRecapture,
      deliversMate: after.isCheckmate(),
      opponentErred,
    });
    const bestUci = lb[0]?.pv[0] ?? p.uci;
    const bestSan = uciToSan(p.fenBefore, bestUci);
    const topLines = lb.map((l) => withSan(p.fenBefore, l)!);
    const replyLine = withSan(p.fenAfter, reply);
    const md = BAD.has(classification)
      ? detectMotifs({
          fenBefore: p.fenBefore,
          fenAfter: p.fenAfter,
          color: p.color,
          playedUci: p.uci,
          topLines: lb,
          replyLine: reply,
          winPctBefore: winBefore,
          winPctAfter: winAfter,
          phase: phases[k],
          clockSec: p.clockSec,
          timeSpentSec: p.timeSpentSec,
          baseTimeSec: input.baseTimeSec,
        })
      : { motifs: [], details: {} };
    const whiteToMoveAfter = p.color === 'black';
    const evalSign = whiteToMoveAfter ? 1 : -1;
    out.push({
      ...p,
      evalCp: reply?.cp !== undefined ? reply.cp * evalSign : undefined,
      evalMate: after.isCheckmate() ? 0 : reply?.mate !== undefined ? reply.mate * evalSign : undefined,
      winPctBefore: winBefore,
      winPctAfter: winAfter,
      whiteWinPct: p.color === 'white' ? winAfter : 100 - winAfter,
      deltaW: Math.round(deltaW * 10) / 10,
      accuracy: classification === 'book' ? 100 : Math.round(moveAccuracy(deltaW) * 10) / 10,
      classification,
      phase: phases[k],
      bestMoveUci: bestUci,
      bestMoveSan: bestSan,
      topLines,
      replyLine,
      motifs: md.motifs,
      ruleExplanation: explainMove({
        san: p.san,
        classification,
        motifs: md.motifs,
        details: md.details,
        bestSan,
        replySan: replyLine?.pvSan?.[0],
        bestLineSan: topLines[0]?.pvSan ?? [],
      }),
    });
  }

  const whiteWin = [winPct(evals[0]?.lines[0]), ...out.map((p) => p.whiteWinPct)];
  const acc = gameAccuracy(
    whiteWin,
    out.map((p) => ({
      accuracy: p.accuracy,
      isWhite: p.color === 'white',
      isBook: p.classification === 'book',
    })),
  );
  const counts = { white: emptyCounts(), black: emptyCounts() };
  for (const p of out) counts[p.color][p.classification]++;
  const phaseStats = (color: Color): PhaseBreakdown => {
    const stat = (ph: Phase) => {
      const xs = out.filter((p) => p.color === color && p.phase === ph && p.classification !== 'book');
      const a = xs.length ? Math.round((xs.reduce((s, p) => s + p.accuracy, 0) / xs.length) * 10) / 10 : null;
      return { accuracy: a, classification: phaseBadge(a), moves: xs.length };
    };
    return { opening: stat('opening'), middlegame: stat('middlegame'), endgame: stat('endgame') };
  };
  const first = evals[0]?.lines[0];
  const analysis: GameAnalysis = {
    gameId: input.gameId,
    engineId: input.engineId,
    depth: input.depth,
    analyzedAt: now,
    whiteAccuracy: acc.white ?? 100,
    blackAccuracy: acc.black ?? 100,
    whiteEstRating: estimateRating(acc.white, input.blackRating),
    blackEstRating: estimateRating(acc.black, input.whiteRating),
    phaseStats: { white: phaseStats('white'), black: phaseStats('black') },
    counts,
    ruleSummary: '',
    initialEval: { cp: first?.cp, mate: first?.mate },
    plies: out,
  };
  analysis.ruleSummary = summarizeGame(analysis, input.result);

  const drills: MistakeDrill[] = out
    .map((p, k): MistakeDrill | null => {
      if (!DRILLABLE.has(p.classification) || (input.userColor && p.color !== input.userColor)) return null;
      const prev = out[k - 1];
      const best = p.topLines[0];
      if (!best) return null;
      const bestWin = winPct(best);
      const accepted = p.topLines
        .filter((l) => winPct(l) >= bestWin - 3 && l.pv[0] !== p.uci)
        .map((l) => l.pv[0]);
      const len =
        best.mate !== undefined && best.mate > 0
          ? Math.min(2 * best.mate - 1, 7)
          : p.motifs.some((m) => TACTICAL.includes(m))
            ? 3
            : 1;
      return {
        id: `${input.gameId}:${p.ply}`,
        gameId: input.gameId,
        ply: p.ply,
        fenBeforeOpponentMove: prev?.fenBefore ?? null,
        opponentMoveUci: prev?.uci ?? null,
        fenToSolve: p.fenBefore,
        userColor: p.color,
        playedMoveUci: p.uci,
        playedMoveSan: p.san,
        classification: p.classification as MistakeDrill['classification'],
        bestMoveUci: p.bestMoveUci,
        bestMoveSan: p.bestMoveSan,
        acceptedMovesUci: [...new Set([p.bestMoveUci, ...accepted])],
        solutionLineUci: best.pv.slice(0, len),
        refutationLineUci: p.replyLine?.pv.slice(0, 4) ?? [],
        motifs: p.motifs,
        hint: hintFor(p.motifs),
        explanation: p.ruleExplanation,
        openingName: input.openingName,
        phase: p.phase,
        moveNumber: Math.ceil(p.ply / 2),
        easeFactor: 2.5,
        intervalDays: 0,
        repetitions: 0,
        nextReviewAt: now,
        attempts: 0,
      };
    })
    .filter((d): d is MistakeDrill => d !== null);

  return { analysis, drills };
}
