import { Hono } from 'hono';
import type { BatchQueue } from '../engine/batch-queue';

export const analysisRoutes = (queue: BatchQueue) =>
  new Hono()
    .post('/analysis/batch', async (c) => {
      const { gameIds } = await c.req.json<{ gameIds: string[] }>();
      if (!Array.isArray(gameIds) || !gameIds.length) return c.json({ error: 'gameIds required' }, 400);
      return c.json({ queued: queue.enqueue(gameIds.slice(0, 500)) });
    })
    .post('/analysis/pause', (c) => {
      queue.pause();
      return c.json(queue.status());
    })
    .post('/analysis/resume', (c) => {
      queue.resume();
      return c.json(queue.status());
    })
    .get('/analysis/status', (c) => c.json(queue.status()));
