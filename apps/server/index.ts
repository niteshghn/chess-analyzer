import { join } from 'node:path';
import { buildBook } from '@ca/core';
import type { ServerWebSocket } from 'bun';
import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import { createBackend } from './app';
import { STOCKFISH } from './platform';
import { chatRoutes } from './routes/chat';

const PORT = Number(process.env.PORT ?? 3001);
const book = buildBook(await Bun.file(join(import.meta.dir, '../../packages/core/data/openings.tsv')).text());

const sockets = new Set<ServerWebSocket<unknown>>();
const { api, queue, liveEval } = createBackend(book, (msg) => {
  const s = JSON.stringify(msg);
  for (const ws of sockets) ws.send(s);
});

const app = new Hono();
app.onError((e, c) => {
  console.error(e);
  return c.json({ error: e.message }, 500);
});
app.route('/api', api);
app.route('/api', chatRoutes());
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
    message: (ws, raw) => liveEval(JSON.parse(String(raw)), (msg) => ws.send(JSON.stringify(msg))),
  },
});

console.log(`♞ chess-analyzer API on http://127.0.0.1:${PORT}  (stockfish: ${STOCKFISH ?? 'NOT FOUND'})`);
