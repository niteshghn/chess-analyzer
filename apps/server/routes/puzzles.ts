import { Hono } from 'hono';
import { addPuzzleAttempt, donePuzzles, getSettings, puzzleStats } from '../db/repo';

export function puzzleRoutes() {
  const app = new Hono();

  app.get('/puzzles', (c) => c.json({ ...puzzleStats(), done: donePuzzles() }));

  app.post('/puzzles/attempt', async (c) => {
    const { id, rating, solved } = await c.req.json<{ id: string; rating: number; solved: boolean }>();
    if (!/^\w{5}$/.test(id) || !Number.isInteger(rating) || typeof solved !== 'boolean')
      return c.json({ error: 'bad attempt' }, 400);
    if (!getSettings().puzzleRating) return c.json({ error: 'Choose a starting rating first' }, 400);
    return c.json(addPuzzleAttempt(id, rating, solved));
  });

  return app;
}
