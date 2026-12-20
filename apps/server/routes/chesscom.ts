import {
  type Color,
  detectOpening,
  type GameRecord,
  type OpeningBook,
  parseGames,
  timeClassOf,
} from '@ca/core';
import { Hono } from 'hono';
import {
  deleteGame,
  getAnalysis,
  getGame,
  getSettings,
  insertGame,
  listGames,
  saveSettings,
} from '../db/repo';
import { CHESSCOM_HEADERS, CHESSCOM_SITE } from '../platform';

const API = 'https://api.chess.com/pub/player';

async function getJson(url: string) {
  // when Chess.com limits a network it sends a 403 or 429, which browsers report as a failed request
  const res = await fetch(url, { headers: CHESSCOM_HEADERS }).catch(() => null);
  if (!res || res.status === 403 || res.status === 429)
    throw new Error('Chess.com is not answering right now. Try again in a few minutes.');
  if (res.status === 404) throw new Error('Not found on Chess.com');
  if (!res.ok) throw new Error(`Chess.com returned ${res.status}`);
  return res.json() as Promise<any>;
}

const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const resultOf = (r: string | undefined, me: '1-0' | '0-1') =>
  r === me ? 'win' : r === '1/2-1/2' ? 'draw' : r === '*' ? '' : 'lose';

/** Builds a GameRecord from one PGN game. Chess.com metadata (uuid, url, ratings) overrides headers when given. */
export async function recordFromPgn(
  pgn: string,
  book: OpeningBook,
  username: string,
  meta: Partial<GameRecord> = {},
): Promise<GameRecord | null> {
  const [g] = parseGames(pgn);
  if (!g) return null;
  const h = g.headers;
  const opening = detectOpening(book, g.plies);
  const u = username.toLowerCase();
  const userColor: Color | undefined =
    h.White?.toLowerCase() === u ? 'white' : h.Black?.toLowerCase() === u ? 'black' : undefined;
  const date = (h.UTCDate ?? h.Date ?? '').replaceAll('.', '-');
  const endTime =
    meta.endTime ?? (Date.parse(`${date}T${h.EndTime ?? h.UTCTime ?? '12:00:00'}Z`) || Date.now());
  return {
    id: meta.id ?? (await sha256(pgn.trim())).slice(0, 24),
    source: meta.source ?? 'pgn',
    url: meta.url ?? (h.Link?.includes('chess.com') ? h.Link : undefined),
    pgn,
    endTime: endTime > 1e12 ? endTime : endTime * 1000,
    timeControl: h.TimeControl ?? '-',
    timeClass: meta.timeClass ?? timeClassOf(h.TimeControl),
    rated: meta.rated ?? true,
    white: {
      username: h.White ?? 'White',
      rating: Number(h.WhiteElo) || 0,
      result: resultOf(h.Result, '1-0'),
    },
    black: {
      username: h.Black ?? 'Black',
      rating: Number(h.BlackElo) || 0,
      result: resultOf(h.Result, '0-1'),
    },
    ...meta,
    userColor,
    eco: opening?.eco ?? h.ECO,
    openingName:
      opening?.name ??
      h.ECOUrl?.split('/openings/')[1]
        ?.replaceAll('-', ' ')
        .replace(/\s\d.*$/, '') ??
      h.Opening,
    analysisStatus: 'none',
  };
}

async function fromChesscomFeed(g: any, book: OpeningBook, username: string): Promise<GameRecord | null> {
  if (g.rules !== 'chess' || !g.pgn) return null;
  const rec = await recordFromPgn(g.pgn, book, username, {
    id: g.uuid,
    source: 'chesscom',
    url: g.url,
    endTime: g.end_time * 1000,
    timeClass: g.time_class,
    rated: g.rated,
  });
  if (rec) {
    rec.white = { username: g.white.username, rating: g.white.rating, result: g.white.result };
    rec.black = { username: g.black.username, rating: g.black.rating, result: g.black.result };
  }
  return rec;
}

const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
const outcomeFor = (r: GameRecord) => {
  const mine = r.userColor ? r[r.userColor].result : '';
  return mine === 'win' ? 'win' : DRAWS.has(mine) ? 'draw' : 'loss';
};

export function chesscomRoutes(book: OpeningBook) {
  const app = new Hono();

  app.post('/chesscom/sync', async (c) => {
    const body = await c.req.json<{
      username: string;
      months?: number;
      timeClasses?: string[];
      rated?: 'rated' | 'unrated' | 'all';
      color?: 'white' | 'black' | 'both';
      result?: 'win' | 'loss' | 'draw' | 'all';
      maxGames?: number;
      sinceDays?: number;
    }>();
    const username = body.username?.trim().toLowerCase();
    if (!username || !/^[a-z0-9_-]{2,40}$/.test(username))
      return c.json({ error: 'Enter a valid Chess.com username' }, 400);
    if (!getSettings().username) saveSettings({ username });
    try {
      const { archives } = await getJson(`${API}/${username}/games/archives`);
      const months: string[] = (archives as string[])
        .slice(-Math.max(1, Math.min(24, body.months ?? 1)))
        .reverse();
      let inserted = 0;
      let skipped = 0;
      let matched = 0;
      for (const url of months) {
        const { games } = await getJson(url); // sequential on purpose: be polite to the API
        for (const g of [...games].reverse()) {
          const rec = await fromChesscomFeed(g, book, username);
          if (!rec) continue;
          if (body.sinceDays && rec.endTime < Date.now() - body.sinceDays * 86_400_000) continue;
          if (body.timeClasses?.length && !body.timeClasses.includes(rec.timeClass)) continue;
          if (body.rated === 'rated' && !rec.rated) continue;
          if (body.rated === 'unrated' && rec.rated) continue;
          if (body.color && body.color !== 'both' && rec.userColor !== body.color) continue;
          if (body.result && body.result !== 'all' && outcomeFor(rec) !== body.result) continue;
          matched++;
          if (insertGame(rec)) inserted++;
          else skipped++;
          if (body.maxGames && matched >= body.maxGames) break;
        }
        if (body.maxGames && matched >= body.maxGames) break;
      }
      return c.json({ inserted, skipped, months: months.length });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
  });

  app.get('/chesscom/ratings', async (c) => {
    const username = getSettings().username.trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,40}$/.test(username))
      return c.json({ error: 'Set your Chess.com username first' }, 400);
    try {
      const [s, site] = await Promise.all([
        getJson(`${API}/${username}/stats`),
        // the public API has only the best puzzle rating; the stats page also has the current one
        CHESSCOM_SITE
          ? getJson(`https://www.chess.com/callback/member/stats/${username}`).catch(() => null)
          : null,
      ]);
      const puzzles = site?.stats?.find((x: any) => x.key === 'tactics')?.stats;
      return c.json({
        username,
        games: ['rapid', 'blitz', 'bullet', 'daily']
          .filter((k) => s[`chess_${k}`]?.last)
          .map((k) => {
            const { last, best, record } = s[`chess_${k}`];
            return { type: k, rating: last.rating, best: best?.rating, ...record };
          }),
        puzzles: {
          rating: puzzles?.rating,
          best: puzzles?.highest_rating ?? s.tactics?.highest?.rating,
          attempts: puzzles?.attempt_count,
          solved: puzzles?.passed_count,
        },
        rush: s.puzzle_rush?.best?.score,
      });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
  });

  // Single game URL: the public callback gives us players + date, then we find it in the monthly archive.
  app.post('/chesscom/game', async (c) => {
    const { url } = await c.req.json<{ url: string }>();
    const m = url?.match(/chess\.com\/(?:game\/)?(live|daily)\/(?:game\/)?(\d+)/);
    if (!m) return c.json({ error: 'Paste a chess.com/game/live/… or /daily/… URL' }, 400);
    try {
      const cb = await getJson(`https://www.chess.com/callback/${m[1]}/game/${m[2]}`);
      const h = cb.game.pgnHeaders;
      const [y, mo] = String(h.Date).split('.');
      const { games } = await getJson(`${API}/${String(h.White).toLowerCase()}/games/${y}/${mo}`);
      const g = games.find((x: any) => x.url.endsWith(`/${m[2]}`));
      if (!g) return c.json({ error: 'Game not found in the archive yet' }, 404);
      const rec = await fromChesscomFeed(g, book, getSettings().username);
      if (!rec) return c.json({ error: 'Unsupported game (variant?)' }, 400);
      insertGame(rec);
      return c.json({ id: getGame(rec.id) ? rec.id : null, inserted: true });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
  });

  app.post('/games/import-pgn', async (c) => {
    const { pgn } = await c.req.json<{ pgn: string }>();
    if (!pgn?.trim() || pgn.length > 5_000_000) return c.json({ error: 'Paste one or more PGN games' }, 400);
    const chunks = pgn.replace(/\r/g, '').split(/\n\s*\n(?=\[Event )/);
    const username = getSettings().username;
    const ids: string[] = [];
    let skipped = 0;
    for (const chunk of chunks) {
      const rec = await recordFromPgn(chunk, book, username);
      if (!rec) continue;
      if (insertGame(rec)) ids.push(rec.id);
      else skipped++;
    }
    if (!ids.length && !skipped) return c.json({ error: 'No valid games found in that PGN' }, 400);
    return c.json({ inserted: ids.length, skipped, ids });
  });

  app.get('/games', (c) => {
    const q = c.req.query();
    return c.json(
      listGames({
        timeClass: q.timeClass || undefined,
        since: q.since ? Number(q.since) : undefined,
        limit: Math.min(500, Number(q.limit) || 100),
        offset: Number(q.offset) || 0,
      }),
    );
  });

  app.get('/games/:id', (c) => {
    const game = getGame(c.req.param('id'));
    if (!game) return c.json({ error: 'not found' }, 404);
    return c.json({ game, analysis: getAnalysis(game.id) });
  });

  app.delete('/games/:id', (c) => {
    deleteGame(c.req.param('id'));
    return c.json({ ok: true });
  });

  return app;
}
