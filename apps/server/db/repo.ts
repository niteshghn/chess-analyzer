import {
  type Color,
  drillStatus,
  type GameAnalysis,
  type GameRecord,
  isDue,
  type MistakeDrill,
  nextPuzzleRating,
} from '@ca/core';
import { db, ENGINE_DEFAULTS } from '../platform';

export { db };

// the in-memory queue does not survive a restart
db.run(`UPDATE games SET analysis_status = 'none' WHERE analysis_status IN ('queued', 'analyzing')`);

// ---------- settings ----------
export interface Settings {
  username: string;
  depth: number;
  fastDepth: number;
  engines: number;
  threadsPerEngine: number;
  coachProvider: 'rule' | 'claude' | 'codex' | 'anthropic' | 'openai' | 'gemini' | 'ollama';
  coachModel: string;
  apiKey: string;
  ollamaUrl: string;
  sound: boolean;
  /** current puzzle rating, 0 until the user picks a starting point */
  puzzleRating: number;
}

const DEFAULTS: Settings = {
  username: '',
  depth: 16,
  fastDepth: 11,
  ...ENGINE_DEFAULTS,
  coachProvider: 'rule',
  coachModel: '',
  apiKey: '',
  ollamaUrl: 'http://localhost:11434',
  sound: true,
  puzzleRating: 0,
};

export function getSettings(): Settings {
  const rows = db.query<{ key: string; value: string }, []>('SELECT key, value FROM settings').all();
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)])) };
}

export function saveSettings(patch: Partial<Settings>) {
  const allowed = Object.keys(DEFAULTS);
  const stmt = db.query(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  db.transaction(() => {
    for (const [k, v] of Object.entries(patch)) if (allowed.includes(k)) stmt.run(k, JSON.stringify(v));
  })();
  if (patch.username !== undefined) relinkUser(patch.username);
  return getSettings();
}

/** Re-derives which side "you" played in every game after the username changes. */
function relinkUser(username: string) {
  const u = username.toLowerCase();
  db.transaction(() => {
    db.run(
      `UPDATE games SET user_color = CASE WHEN lower(white_name) = ?1 THEN 'white' WHEN lower(black_name) = ?1 THEN 'black' END`,
      [u],
    );
    // IS, not =: gives 0 instead of NULL when neither player is you
    db.run(
      `UPDATE plies SET is_user = (SELECT plies.color IS g.user_color FROM games g WHERE g.id = plies.game_id)`,
    );
  })();
}

// ---------- games ----------
interface GameRow {
  id: string;
  source: 'chesscom' | 'pgn';
  url: string | null;
  pgn: string;
  end_time: number;
  time_control: string;
  time_class: GameRecord['timeClass'];
  rated: number;
  white_name: string;
  white_rating: number;
  white_result: string;
  black_name: string;
  black_rating: number;
  black_result: string;
  user_color: Color | null;
  eco: string | null;
  opening_name: string | null;
  analysis_status: GameRecord['analysisStatus'];
  white_accuracy?: number | null;
  black_accuracy?: number | null;
  brilliant?: number;
  great?: number;
  blunder?: number;
  mistake?: number;
  miss?: number;
}

const toRecord = (r: GameRow): GameRecord => ({
  id: r.id,
  source: r.source,
  url: r.url ?? undefined,
  pgn: r.pgn,
  endTime: r.end_time,
  timeControl: r.time_control,
  timeClass: r.time_class,
  rated: !!r.rated,
  white: { username: r.white_name, rating: r.white_rating, result: r.white_result },
  black: { username: r.black_name, rating: r.black_rating, result: r.black_result },
  userColor: r.user_color ?? undefined,
  eco: r.eco ?? undefined,
  openingName: r.opening_name ?? undefined,
  analysisStatus: r.analysis_status,
  whiteAccuracy: r.white_accuracy ?? undefined,
  blackAccuracy: r.black_accuracy ?? undefined,
  badgeCounts:
    r.brilliant === undefined
      ? undefined
      : {
          brilliant: r.brilliant ?? 0,
          great: r.great ?? 0,
          blunder: r.blunder ?? 0,
          mistake: r.mistake ?? 0,
          miss: r.miss ?? 0,
        },
});

/** Inserts a game; returns false when it already exists (dedupe by id or Chess.com URL). */
export function insertGame(g: GameRecord): boolean {
  const res = db
    .query(
      `INSERT OR IGNORE INTO games (id, source, url, pgn, end_time, time_control, time_class, rated,
        white_name, white_rating, white_result, black_name, black_rating, black_result, user_color, eco, opening_name,
        analysis_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', ?)`,
    )
    .run(
      g.id,
      g.source,
      g.url ?? null,
      g.pgn,
      g.endTime,
      g.timeControl,
      g.timeClass,
      g.rated ? 1 : 0,
      g.white.username,
      g.white.rating,
      g.white.result,
      g.black.username,
      g.black.rating,
      g.black.result,
      g.userColor ?? null,
      g.eco ?? null,
      g.openingName ?? null,
      Date.now(),
    );
  return res.changes > 0;
}

const LIST_SQL = `
  SELECT g.*, a.white_accuracy, a.black_accuracy,
    (SELECT count(*) FROM plies p WHERE p.game_id = g.id AND p.classification = 'brilliant' AND (g.user_color IS NULL OR p.color = g.user_color)) AS brilliant,
    (SELECT count(*) FROM plies p WHERE p.game_id = g.id AND p.classification = 'great' AND (g.user_color IS NULL OR p.color = g.user_color)) AS great,
    (SELECT count(*) FROM plies p WHERE p.game_id = g.id AND p.classification = 'blunder' AND (g.user_color IS NULL OR p.color = g.user_color)) AS blunder,
    (SELECT count(*) FROM plies p WHERE p.game_id = g.id AND p.classification = 'mistake' AND (g.user_color IS NULL OR p.color = g.user_color)) AS mistake,
    (SELECT count(*) FROM plies p WHERE p.game_id = g.id AND p.classification = 'miss' AND (g.user_color IS NULL OR p.color = g.user_color)) AS miss
  FROM games g LEFT JOIN analyses a ON a.game_id = g.id`;

export function listGames(f: { timeClass?: string; since?: number; limit?: number; offset?: number }) {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.timeClass) {
    where.push('g.time_class = ?');
    args.push(f.timeClass);
  }
  if (f.since) {
    where.push('g.end_time >= ?');
    args.push(f.since);
  }
  const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = db
    .query<{ n: number }, (string | number)[]>(`SELECT count(*) AS n FROM games g${w}`)
    .get(...args)!.n;
  const rows = db
    .query<GameRow, (string | number)[]>(`${LIST_SQL}${w} ORDER BY g.end_time DESC LIMIT ? OFFSET ?`)
    .all(...args, f.limit ?? 100, f.offset ?? 0);
  return { total, games: rows.map(toRecord) };
}

export function getGame(id: string): GameRecord | null {
  const r = db.query<GameRow, [string]>(`${LIST_SQL} WHERE g.id = ?`).get(id);
  return r ? toRecord(r) : null;
}

export const setStatus = (ids: string[], status: GameRecord['analysisStatus']) =>
  db.transaction(() => {
    for (const id of ids) db.run('UPDATE games SET analysis_status = ? WHERE id = ?', [status, id]);
  })();

export const deleteGame = (id: string) => db.run('DELETE FROM games WHERE id = ?', [id]);

export function getAnalysis(gameId: string): GameAnalysis | null {
  const r = db.query<{ json: string }, [string]>('SELECT json FROM analyses WHERE game_id = ?').get(gameId);
  return r ? JSON.parse(r.json) : null;
}

export function saveAnalysis(a: GameAnalysis, drills: MistakeDrill[], userColor?: Color) {
  db.transaction(() => {
    db.run(
      `INSERT OR REPLACE INTO analyses (game_id, engine_id, depth, analyzed_at, white_accuracy, black_accuracy,
        white_est_rating, black_est_rating, json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.gameId,
        a.engineId,
        a.depth,
        a.analyzedAt,
        a.whiteAccuracy,
        a.blackAccuracy,
        a.whiteEstRating,
        a.blackEstRating,
        JSON.stringify(a),
      ],
    );
    db.run('DELETE FROM plies WHERE game_id = ?', [a.gameId]);
    const ins = db.query(
      `INSERT INTO plies (game_id, ply, color, is_user, san, classification, delta_w, accuracy, phase, clock_sec, time_spent_sec, motifs, fen_before)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const p of a.plies)
      ins.run(
        a.gameId,
        p.ply,
        p.color,
        p.color === userColor ? 1 : 0,
        p.san,
        p.classification,
        p.deltaW,
        p.accuracy,
        p.phase,
        p.clockSec ?? null,
        p.timeSpentSec ?? null,
        p.motifs.join(','),
        p.fenBefore,
      );
    const insDrill = db.query(
      `INSERT INTO drills (id, game_id, fen_key, classification, json, ease_factor, interval_days, repetitions, next_review_at, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0) ON CONFLICT DO NOTHING`,
    );
    for (const d of drills)
      insDrill.run(
        d.id,
        d.gameId,
        d.fenToSolve.split(' ').slice(0, 4).join(' '),
        d.classification,
        JSON.stringify(d),
        d.easeFactor,
        d.intervalDays,
        d.repetitions,
        d.nextReviewAt,
      );
    db.run(`UPDATE games SET analysis_status = 'done' WHERE id = ?`, [a.gameId]);
  })();
}

export function updatePlyLlm(gameId: string, ply: number, text: string) {
  const a = getAnalysis(gameId);
  if (!a) return;
  const p = a.plies.find((x) => x.ply === ply);
  if (p) p.llmExplanation = text;
  db.run('UPDATE analyses SET json = ? WHERE game_id = ?', [JSON.stringify(a), gameId]);
}

export function updateCoachSummary(gameId: string, text: string) {
  const a = getAnalysis(gameId);
  if (!a) return;
  a.coachSummary = text;
  db.run('UPDATE analyses SET json = ? WHERE game_id = ?', [JSON.stringify(a), gameId]);
}

// ---------- drills ----------
interface DrillRow {
  json: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  next_review_at: number;
  attempts: number;
  last_result: MistakeDrill['lastResult'] | null;
  game_json: string;
}

export type DrillWithContext = MistakeDrill & {
  status: ReturnType<typeof drillStatus>;
  game: Pick<GameRecord, 'white' | 'black' | 'timeControl' | 'timeClass' | 'endTime' | 'url'>;
};

function toDrill(r: DrillRow): DrillWithContext {
  const d: MistakeDrill = {
    ...JSON.parse(r.json),
    easeFactor: r.ease_factor,
    intervalDays: r.interval_days,
    repetitions: r.repetitions,
    nextReviewAt: r.next_review_at,
    attempts: r.attempts,
    lastResult: r.last_result ?? undefined,
  };
  const g = JSON.parse(r.game_json);
  return { ...d, status: drillStatus(d), game: g };
}

const DRILL_SQL = `SELECT d.*, json_object(
    'white', json_object('username', g.white_name, 'rating', g.white_rating, 'result', g.white_result),
    'black', json_object('username', g.black_name, 'rating', g.black_rating, 'result', g.black_result),
    'timeControl', g.time_control, 'timeClass', g.time_class, 'endTime', g.end_time, 'url', g.url) AS game_json
  FROM drills d JOIN games g ON g.id = d.game_id
  WHERE (g.user_color IS NULL OR json_extract(d.json, '$.userColor') = g.user_color)`;

export function listDrills(f: {
  gameId?: string;
  severity?: string[];
  motif?: string;
  opening?: string;
  phase?: string;
  status?: string;
}) {
  const where: string[] = [];
  const args: string[] = [];
  if (f.gameId) {
    where.push('d.game_id = ?');
    args.push(f.gameId);
  }
  if (f.severity?.length) {
    where.push(`d.classification IN (${f.severity.map(() => '?').join(',')})`);
    args.push(...f.severity);
  }
  if (f.opening) {
    where.push(`json_extract(d.json, '$.openingName') LIKE ?`);
    args.push(`%${f.opening}%`);
  }
  if (f.phase) {
    where.push(`json_extract(d.json, '$.phase') = ?`);
    args.push(f.phase);
  }
  if (f.motif) {
    where.push(`EXISTS (SELECT 1 FROM json_each(d.json, '$.motifs') WHERE value = ?)`);
    args.push(f.motif);
  }
  const rows = db
    .query<DrillRow, string[]>(
      `${DRILL_SQL}${where.length ? ` AND ${where.join(' AND ')}` : ''} ORDER BY d.next_review_at, g.end_time DESC`,
    )
    .all(...args)
    .map(toDrill);
  const now = Date.now();
  const filtered = !f.status
    ? rows
    : f.status === 'due'
      ? rows.filter((d) => isDue(d, now))
      : rows.filter((d) => d.status === f.status);
  return {
    drills: filtered,
    stats: {
      total: rows.length,
      due: rows.filter((d) => isDue(d, now)).length,
      mastered: rows.filter((d) => d.status === 'mastered').length,
      struggling: rows.filter((d) => d.status === 'struggling').length,
      new: rows.filter((d) => d.status === 'new').length,
    },
  };
}

export function getDrill(id: string): DrillWithContext | null {
  const r = db.query<DrillRow, [string]>(`${DRILL_SQL} AND d.id = ?`).get(id);
  return r ? toDrill(r) : null;
}

export function saveDrillSchedule(
  id: string,
  s: Pick<
    MistakeDrill,
    'easeFactor' | 'intervalDays' | 'repetitions' | 'nextReviewAt' | 'attempts' | 'lastResult'
  >,
) {
  db.run(
    'UPDATE drills SET ease_factor = ?, interval_days = ?, repetitions = ?, next_review_at = ?, attempts = ?, last_result = ? WHERE id = ?',
    [s.easeFactor, s.intervalDays, s.repetitions, s.nextReviewAt, s.attempts, s.lastResult ?? null, id],
  );
}

// ---------- puzzles ----------
export const puzzleStats = () =>
  db
    .query<{ attempts: number; solved: number; streak: number }, []>(
      `SELECT COUNT(*) AS attempts, COALESCE(SUM(solved), 0) AS solved,
        COALESCE(SUM(id > (SELECT COALESCE(MAX(id), 0) FROM puzzle_attempts WHERE solved = 0)), 0) AS streak
      FROM puzzle_attempts`,
    )
    .get()!;

export const donePuzzles = () =>
  db
    .query<{ puzzle_id: string }, []>('SELECT DISTINCT puzzle_id FROM puzzle_attempts')
    .all()
    .map((r) => r.puzzle_id);

export function addPuzzleAttempt(puzzleId: string, puzzleRating: number, solved: boolean) {
  const before = getSettings().puzzleRating;
  const rating = nextPuzzleRating(before, puzzleRating, solved, puzzleStats().attempts);
  db.run(
    'INSERT INTO puzzle_attempts (puzzle_id, puzzle_rating, solved, rating_after, created_at) VALUES (?, ?, ?, ?, ?)',
    [puzzleId, puzzleRating, Number(solved), rating, Date.now()],
  );
  saveSettings({ puzzleRating: rating });
  return { rating, delta: rating - before, ...puzzleStats() };
}

// ---------- coach cache ----------
export const getCached = (key: string) =>
  db
    .query<{ text: string; provider: string }, [string]>(
      'SELECT text, provider FROM coach_cache WHERE key = ?',
    )
    .get(key);
export const setCached = (key: string, provider: string, text: string) =>
  db.run('INSERT OR REPLACE INTO coach_cache (key, provider, text, created_at) VALUES (?, ?, ?, ?)', [
    key,
    provider,
    text,
    Date.now(),
  ]);
