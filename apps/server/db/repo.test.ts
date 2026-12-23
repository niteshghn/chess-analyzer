import { expect, test } from 'bun:test';

process.env.DB_PATH = ':memory:';
const { db } = await import('../platform');
const { saveSettings } = await import('./repo');

test('changing the username to someone in no game does not fail', () => {
  db.run(
    `INSERT INTO games (id, source, pgn, end_time, created_at, white_name, black_name) VALUES ('g', 'pgn', '*', 1, 1, 'Alice', 'Bob')`,
  );
  db.run(
    `INSERT INTO plies (game_id, ply, color, is_user, san, classification, delta_w, accuracy, phase, fen_before) VALUES ('g', 1, 'white', 1, 'e4', 'best', 0, 100, 'opening', '')`,
  );
  saveSettings({ username: 'alice' });
  expect(db.query('SELECT is_user FROM plies').get()).toEqual({ is_user: 1 });
  saveSettings({ username: 'Carol' });
  expect(db.query('SELECT is_user FROM plies').get()).toEqual({ is_user: 0 });
});
