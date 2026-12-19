import { MOTIF_LABEL, type TacticalMotif } from '@ca/core';
import { Hono } from 'hono';
import { db, listDrills } from '../db/repo';

interface UserGame {
  id: string;
  end_time: number;
  user_color: 'white' | 'black';
  opening_name: string | null;
  eco: string | null;
  my_result: string;
  opp_name: string;
  acc: number;
  est: number;
  time_control: string;
}

const DRAWS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
  'draw',
]);
const outcome = (r: string) => (r === 'win' ? 'W' : DRAWS.has(r) ? 'D' : 'L');
const avg = (xs: number[]) =>
  xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;

export function overview(sinceMs = 0) {
  const games = db
    .query<UserGame, [number]>(
      `SELECT g.id, g.end_time, g.user_color, g.opening_name, g.eco, g.time_control,
        CASE g.user_color WHEN 'white' THEN g.white_result ELSE g.black_result END AS my_result,
        CASE g.user_color WHEN 'white' THEN g.black_name ELSE g.white_name END AS opp_name,
        CASE g.user_color WHEN 'white' THEN a.white_accuracy ELSE a.black_accuracy END AS acc,
        CASE g.user_color WHEN 'white' THEN a.white_est_rating ELSE a.black_est_rating END AS est
       FROM games g JOIN analyses a ON a.game_id = g.id
       WHERE g.user_color IS NOT NULL AND g.end_time >= ? ORDER BY g.end_time`,
    )
    .all(sinceMs);
  const ids = new Set(games.map((g) => g.id));
  const plies = db
    .query<
      {
        game_id: string;
        ply: number;
        san: string;
        classification: string;
        phase: string;
        accuracy: number;
        motifs: string;
        clock_sec: number | null;
        time_spent_sec: number | null;
        fen_before: string;
      },
      []
    >(
      `SELECT game_id, ply, san, classification, phase, accuracy, motifs, clock_sec, time_spent_sec, fen_before FROM plies WHERE is_user = 1`,
    )
    .all()
    .filter((p) => ids.has(p.game_id));
  const bad = plies.filter((p) => ['mistake', 'miss', 'blunder'].includes(p.classification));
  const blunders = plies.filter((p) => p.classification === 'blunder');
  const drills = listDrills({}).stats;

  // Opening leaks, split by colour
  const openings = (['white', 'black'] as const).map((color) => {
    const groups = new Map<string, UserGame[]>();
    for (const g of games.filter((x) => x.user_color === color)) {
      const key = g.opening_name ?? 'Unknown opening';
      groups.set(key, [...(groups.get(key) ?? []), g]);
    }
    const rows = [...groups.entries()].map(([name, gs]) => {
      const gameIds = new Set(gs.map((g) => g.id));
      const early = bad.filter((p) => gameIds.has(p.game_id) && p.phase === 'opening');
      const freq = new Map<string, { n: number; gameId: string; ply: number; san: string }>();
      for (const p of early) {
        const k = `${p.fen_before.split(' ').slice(0, 4).join(' ')}|${p.san}`;
        const f = freq.get(k);
        freq.set(k, { n: (f?.n ?? 0) + 1, gameId: p.game_id, ply: p.ply, san: p.san });
      }
      const top = [...freq.values()].sort((a, b) => b.n - a.n)[0];
      const res = gs.map((g) => outcome(g.my_result));
      return {
        name,
        eco: gs[0].eco,
        games: gs.length,
        w: res.filter((r) => r === 'W').length,
        d: res.filter((r) => r === 'D').length,
        l: res.filter((r) => r === 'L').length,
        avgAccuracy: avg(gs.map((g) => g.acc)),
        earlyMistakes: early.length,
        topMistake: top ? { ...top, moveNo: Math.ceil(top.ply / 2) } : null,
      };
    });
    return { color, rows: rows.sort((a, b) => b.games - a.games || a.w - a.l - (b.w - b.l)) };
  });

  // Motifs on your mistakes / misses / blunders
  const motifCounts = new Map<string, number>();
  for (const p of bad)
    for (const m of p.motifs.split(',').filter(Boolean)) motifCounts.set(m, (motifCounts.get(m) ?? 0) + 1);
  const motifs = [...motifCounts.entries()]
    .map(([motif, count]) => ({ motif, label: MOTIF_LABEL[motif as TacticalMotif] ?? motif, count }))
    .sort((a, b) => b.count - a.count);

  // Time management
  const tagged = (m: string) => blunders.filter((p) => p.motifs.split(',').includes(m)).length;
  const withClock = blunders.filter((p) => p.time_spent_sec !== null);
  const time = {
    blunders: blunders.length,
    timeTrouble: tagged('time_trouble'),
    impulsive: tagged('impulsive'),
    avgSecOnBlunders: avg(withClock.map((p) => p.time_spent_sec!)),
    avgSecOnOthers: avg(
      plies
        .filter((p) => p.time_spent_sec !== null && p.classification !== 'blunder')
        .map((p) => p.time_spent_sec!),
    ),
  };

  // Tilt: accuracy right after 2+ losses in a row vs. overall
  let streak = 0;
  const afterTilt: number[] = [];
  for (const g of games) {
    if (streak >= 2) afterTilt.push(g.acc);
    streak = outcome(g.my_result) === 'L' ? streak + 1 : 0;
  }

  // Phases & move-number histogram
  const phaseAcc = (ph: string) =>
    avg(plies.filter((p) => p.phase === ph && p.classification !== 'book').map((p) => p.accuracy));
  const buckets = Array.from({ length: 12 }, (_, k) => ({ from: k * 5 + 1, to: k * 5 + 5, count: 0 }));
  for (const p of blunders) buckets[Math.min(11, Math.floor((Math.ceil(p.ply / 2) - 1) / 5))].count++;
  buckets[11].to = 999;
  let bestWin = { from: 0, to: 0, share: 0 };
  for (let s = 1; s <= 60; s++) {
    const n = blunders.filter((p) => Math.ceil(p.ply / 2) >= s && Math.ceil(p.ply / 2) <= s + 12).length;
    if (blunders.length && n / blunders.length > bestWin.share)
      bestWin = { from: s, to: s + 12, share: n / blunders.length };
  }

  return {
    kpis: {
      games: games.length,
      avgAccuracy: avg(games.map((g) => g.acc)),
      avgEstRating: avg(games.map((g) => g.est)),
      blundersPerGame: games.length ? Math.round((blunders.length / games.length) * 10) / 10 : 0,
      drillsMastered: drills.mastered,
      drillsTotal: drills.total,
      drillsDue: drills.due,
    },
    trend: games.map((g) => ({
      id: g.id,
      t: g.end_time,
      accuracy: g.acc,
      est: g.est,
      result: outcome(g.my_result),
      opp: g.opp_name,
    })),
    openings,
    motifs,
    time,
    tilt: {
      gamesAfterTwoLosses: afterTilt.length,
      accuracyAfter: avg(afterTilt),
      accuracyOverall: avg(games.map((g) => g.acc)),
    },
    phases: {
      opening: phaseAcc('opening'),
      middlegame: phaseAcc('middlegame'),
      endgame: phaseAcc('endgame'),
    },
    blunderHistogram: buckets,
    blunderWindow: bestWin.share ? { ...bestWin, share: Math.round(bestWin.share * 100) } : null,
    worstMistakes: bad
      .map((p) => ({
        gameId: p.game_id,
        ply: p.ply,
        san: p.san,
        classification: p.classification,
        fen: p.fen_before,
        motifs: p.motifs,
      }))
      .slice(-40),
  };
}

export const insightsRoutes = () =>
  new Hono().get('/insights/overview', (c) => c.json(overview(Number(c.req.query('since')) || 0)));
