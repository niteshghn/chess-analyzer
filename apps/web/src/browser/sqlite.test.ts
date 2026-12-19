import { expect, test } from 'bun:test';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import { BrowserDatabase } from './sqlite';

test('behaves like bun:sqlite for what the server uses', async () => {
  const SQL = await initSqlJs();
  let writes = 0;
  const db = new BrowserDatabase(new SQL.Database(), () => writes++);
  db.exec(await Bun.file(join(import.meta.dir, '../../../server/db/schema.sql')).text());
  const add = (id: string, url: string | null) =>
    db
      .query(
        'INSERT OR IGNORE INTO games (id, source, url, pgn, end_time, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, 'pgn', url, '*', 1, 1).changes;

  expect(add('a', 'u')).toBe(1);
  expect(add('b', 'u')).toBe(0); // duplicate url is ignored and reported as such
  expect(writes).toBe(2);
  expect(db.query('SELECT id FROM games WHERE id = ?').get('nope')).toBeNull();
  db.run('UPDATE games SET eco = ?1, opening_name = ?1 WHERE id = ?2', ['C50', 'a']);
  expect(db.query('SELECT eco, opening_name FROM games').all()).toEqual([
    { eco: 'C50', opening_name: 'C50' },
  ]);

  expect(() =>
    db.transaction(() => {
      add('c', null);
      throw new Error('boom');
    })(),
  ).toThrow('boom');
  expect(db.query('SELECT id FROM games').all()).toEqual([{ id: 'a' }]);

  // deleting a game must still cascade after a save, and the saved file must reopen
  db.run(`INSERT INTO analyses (game_id, engine_id, depth, analyzed_at, json) VALUES ('a', 'x', 1, 1, '{}')`);
  const saved = new BrowserDatabase(new SQL.Database(db.export()));
  expect(saved.query('SELECT game_id FROM analyses').all()).toEqual([{ game_id: 'a' }]);
  db.run('DELETE FROM games WHERE id = ?', ['a']);
  expect(db.query('SELECT * FROM analyses').all()).toEqual([]);
});
