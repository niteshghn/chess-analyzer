import { posFromFen, pvToSan, schedule, winPct } from '@ca/core';
import { makeFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import { Hono } from 'hono';
import { getDrill, listDrills, saveDrillSchedule } from '../db/repo';
import type { InteractiveEngine } from '../engine/uci-pool';

export function drillRoutes(engine: () => InteractiveEngine) {
  const app = new Hono();

  app.get('/drills', (c) => {
    const q = c.req.query();
    return c.json(
      listDrills({
        gameId: q.gameId || undefined,
        severity: q.severity ? q.severity.split(',') : undefined,
        motif: q.motif || undefined,
        opening: q.opening || undefined,
        phase: q.phase || undefined,
        status: q.status || undefined,
      }),
    );
  });

  app.get('/drills/:id', (c) => {
    const d = getDrill(c.req.param('id'));
    return d ? c.json(d) : c.json({ error: 'not found' }, 404);
  });

  app.post('/drills/:id/attempt', async (c) => {
    const d = getDrill(c.req.param('id'));
    if (!d) return c.json({ error: 'not found' }, 404);
    const { result } = await c.req.json<{ result: 'solved' | 'hinted' | 'failed' }>();
    if (!['solved', 'hinted', 'failed'].includes(result)) return c.json({ error: 'bad result' }, 400);
    saveDrillSchedule(d.id, schedule(d, result));
    return c.json(getDrill(d.id));
  });

  /**
   * Smart multi-solution check: is `uci` within 3% Win of the engine's best here?
   * Also returns the engine's reply so multi-move drills can continue.
   */
  app.post('/drills/check-move', async (c) => {
    const { fen, uci } = await c.req.json<{ fen: string; uci: string }>();
    let pos: ReturnType<typeof posFromFen>;
    try {
      pos = posFromFen(fen);
    } catch {
      return c.json({ error: 'bad fen' }, 400);
    }
    const move = parseUci(uci);
    if (!move || !pos.isLegal(move)) return c.json({ error: 'illegal move' }, 400);
    const e = engine();
    const before = await e.search(fen, { depth: 16, multiPv: 1, movetimeMs: 1500 });
    pos.play(move);
    const fenAfter = makeFen(pos.toSetup());
    const after = pos.isEnd() ? [] : await e.search(fenAfter, { depth: 16, multiPv: 1, movetimeMs: 1500 });
    const bestWin = winPct(before[0]);
    const moveWin = pos.isCheckmate() ? 100 : pos.isStalemate() ? 50 : 100 - winPct(after[0]);
    const deltaW = Math.max(0, bestWin - moveWin);
    const reply = after[0]?.pv[0];
    return c.json({
      ok: deltaW <= 3,
      deltaW: Math.round(deltaW * 10) / 10,
      bestUci: before[0]?.pv[0],
      bestSan: before[0] ? pvToSan(fen, before[0].pv, 1)[0] : undefined,
      replyUci: reply,
      replySan: reply ? pvToSan(fenAfter, [reply], 1)[0] : undefined,
      fenAfter,
      mate: pos.isCheckmate(),
    });
  });

  return app;
}
