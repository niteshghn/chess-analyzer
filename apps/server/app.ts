import { type OpeningBook, pvToSan } from '@ca/core';
import { Hono } from 'hono';
import { getSettings, type Settings, saveSettings } from './db/repo';
import { BatchQueue } from './engine/batch-queue';
import { InteractiveEngine } from './engine/uci-pool';
import { STOCKFISH } from './platform';
import { analysisRoutes } from './routes/analysis';
import { chesscomRoutes } from './routes/chesscom';
import { coachRoutes } from './routes/coach';
import { drillRoutes } from './routes/drills';
import { insightsRoutes } from './routes/insights';
import { puzzleRoutes } from './routes/puzzles';

const publicSettings = (s: Settings) => ({ ...s, apiKey: s.apiKey ? '••••' + s.apiKey.slice(-4) : '' });

/** The API shared by the Bun server (index.ts) and the in-browser build (apps/web/src/browser/backend.ts). */
export function createBackend(book: OpeningBook, broadcast: (msg: object) => void) {
  const queue = new BatchQueue(book, broadcast);
  let interactive: InteractiveEngine | null = null;
  const engine = () => {
    interactive ??= new InteractiveEngine(Math.max(2, getSettings().threadsPerEngine));
    return interactive;
  };

  const api = new Hono()
    .get('/health', (c) => c.json({ ok: true, stockfish: STOCKFISH ?? null }))
    .get('/settings', (c) => c.json(publicSettings(getSettings())))
    .put('/settings', async (c) => {
      const patch = await c.req.json<Partial<Settings>>();
      if (patch.apiKey?.startsWith('••••')) delete patch.apiKey; // masked value echoed back
      for (const k of ['depth', 'fastDepth', 'engines', 'threadsPerEngine'] as const)
        if (patch[k] !== undefined)
          patch[k] = Math.max(
            1,
            Math.min(k === 'depth' ? 30 : k === 'fastDepth' ? 20 : 16, Number(patch[k]) || 1),
          );
      if (patch.puzzleRating !== undefined)
        patch.puzzleRating = Number(patch.puzzleRating) // 0 = not chosen yet
          ? Math.max(100, Math.min(4000, Math.round(Number(patch.puzzleRating))))
          : 0;
      return c.json(publicSettings(saveSettings(patch)));
    })
    .route('/', chesscomRoutes(book))
    .route('/', analysisRoutes(queue))
    .route('/', insightsRoutes())
    .route('/', drillRoutes(engine))
    .route('/', puzzleRoutes())
    .route('/', coachRoutes());
  api.onError((e, c) => {
    console.error(e);
    return c.json({ error: e.message }, 500);
  });

  /** what-if sandbox: streams MultiPV lines as the search deepens */
  async function liveEval(msg: any, reply: (msg: object) => void) {
    if (msg.type !== 'live-eval' || typeof msg.fen !== 'string') return;
    const send = (lines: { pv: string[] }[], final = false) =>
      reply({
        type: 'analysis:live-eval',
        id: msg.id,
        fen: msg.fen,
        final,
        lines: lines.map((l) => ({ ...l, pvSan: pvToSan(msg.fen, l.pv, 8) })),
      });
    try {
      const lines = await engine().search(
        msg.fen,
        { depth: msg.depth ?? 20, multiPv: 3, movetimeMs: 8000, onInfo: (l) => send(l) },
        true,
      );
      if (lines.length) send(lines, true);
    } catch (e) {
      reply({ type: 'error', error: String(e) });
    }
  }

  return { api, queue, liveEval };
}
