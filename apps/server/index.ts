import { join } from 'node:path';
import { buildBook, pvToSan } from '@ca/core';
import type { ServerWebSocket } from 'bun';
import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import { getSettings, type Settings, saveSettings } from './db/repo';
import { BatchQueue } from './engine/batch-queue';
import { InteractiveEngine, STOCKFISH } from './engine/uci-pool';
import { analysisRoutes } from './routes/analysis';
import { chatRoutes } from './routes/chat';
import { chesscomRoutes } from './routes/chesscom';
import { coachRoutes } from './routes/coach';
import { drillRoutes } from './routes/drills';
import { insightsRoutes } from './routes/insights';

const PORT = Number(process.env.PORT ?? 3001);
const book = buildBook(await Bun.file(join(import.meta.dir, '../../packages/core/data/openings.tsv')).text());

const sockets = new Set<ServerWebSocket<unknown>>();
const broadcast = (msg: object) => {
  const s = JSON.stringify(msg);
  for (const ws of sockets) ws.send(s);
};
const queue = new BatchQueue(book, broadcast);
let interactive: InteractiveEngine | null = null;
const engine = () => {
  interactive ??= new InteractiveEngine(Math.max(2, getSettings().threadsPerEngine));
  return interactive;
};

const publicSettings = (s: Settings) => ({ ...s, apiKey: s.apiKey ? '••••' + s.apiKey.slice(-4) : '' });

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
    return c.json(publicSettings(saveSettings(patch)));
  })
  .route('/', chesscomRoutes(book))
  .route('/', analysisRoutes(queue))
  .route('/', insightsRoutes())
  .route('/', drillRoutes(engine))
  .route('/', coachRoutes())
  .route('/', chatRoutes());

const app = new Hono();
app.onError((e, c) => {
  console.error(e);
  return c.json({ error: e.message }, 500);
});
app.route('/api', api);
const dist = join(import.meta.dir, '../web/dist');
app.use('/*', serveStatic({ root: dist }));
app.get('*', serveStatic({ path: join(dist, 'index.html') })); // SPA fallback

Bun.serve({
  port: PORT,
  hostname: '127.0.0.1', // local-only: the API can spawn CLIs and stores keys
  idleTimeout: 255,
  fetch(req, server) {
    if (new URL(req.url).pathname === '/ws')
      return server.upgrade(req) ? undefined : new Response('ws expected', { status: 400 });
    return app.fetch(req);
  },
  websocket: {
    open(ws) {
      sockets.add(ws);
      ws.send(JSON.stringify(queue.status()));
    },
    close(ws) {
      sockets.delete(ws);
    },
    async message(ws, raw) {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'live-eval' && typeof msg.fen === 'string') {
        // what-if sandbox: stream MultiPV lines as the search deepens
        const send = (lines: { pv: string[] }[], final = false) =>
          ws.send(
            JSON.stringify({
              type: 'analysis:live-eval',
              id: msg.id,
              fen: msg.fen,
              final,
              lines: lines.map((l) => ({ ...l, pvSan: pvToSan(msg.fen, l.pv, 8) })),
            }),
          );
        try {
          const lines = await engine().search(
            msg.fen,
            { depth: msg.depth ?? 20, multiPv: 3, movetimeMs: 8000, onInfo: (l) => send(l) },
            true,
          );
          if (lines.length) send(lines, true);
        } catch (e) {
          ws.send(JSON.stringify({ type: 'error', error: String(e) }));
        }
      }
    },
  },
});

console.log(`♞ chess-analyzer API on http://127.0.0.1:${PORT}  (stockfish: ${STOCKFISH ?? 'NOT FOUND'})`);
