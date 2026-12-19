import { CLASS_META, MOTIF_LABEL, parseGames, type TacticalMotif } from '@ca/core';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { claudeCliStream } from '../coach/claude-cli';
import { db, getAnalysis, getGame, getSettings, listGames, type Settings } from '../db/repo';
import { moveFacts, runCoach } from './coach';
import { overview } from './insights';

type Provider = Settings['coachProvider'];
interface Msg {
  role: 'user' | 'assistant';
  content: string;
}

const date = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Everything the coach may cite: aggregate insights, recent games, and (optionally) one game in depth. */
export function chatContext(gameId?: string) {
  const s = getSettings();
  const o = overview(0);
  const record = db
    .query<{ time_class: string; games: number; wins: number; losses: number }, []>(
      `SELECT time_class, count(*) AS games,
        sum(CASE WHEN (user_color='white' AND white_result='win') OR (user_color='black' AND black_result='win') THEN 1 ELSE 0 END) AS wins,
        sum(CASE WHEN (user_color='white' AND black_result='win') OR (user_color='black' AND white_result='win') THEN 1 ELSE 0 END) AS losses
       FROM games WHERE user_color IS NOT NULL GROUP BY time_class`,
    )
    .all();
  const recent = listGames({ limit: 25 }).games.map((g) => {
    const me = g.userColor ?? 'white';
    const opp = me === 'white' ? 'black' : 'white';
    return {
      id: g.id,
      date: date(g.endTime),
      timeControl: g.timeControl,
      youPlayed: g.userColor ?? 'unknown',
      opponent: `${g[opp].username} (${g[opp].rating})`,
      result: g[me].result,
      opening: g.openingName,
      yourAccuracy: g.userColor ? g[`${me}Accuracy`] : undefined,
      analyzed: g.analysisStatus === 'done',
    };
  });
  const ctx: Record<string, unknown> = {
    player: s.username || 'the user',
    recordByTimeClass: record,
    analyzedStats: {
      kpis: o.kpis,
      phaseAccuracy: o.phases,
      clock: o.time,
      tilt: o.tilt,
      blunderWindow: o.blunderWindow,
      topMotifsInMistakes: o.motifs
        .slice(0, 8)
        .map((m) => ({ motif: MOTIF_LABEL[m.motif as TacticalMotif] ?? m.label, count: m.count })),
      openings: o.openings.map((x) => ({ asColor: x.color, rows: x.rows.slice(0, 6) })),
    },
    recentGames: recent,
  };
  const game = gameId ? getGame(gameId) : null;
  if (game) {
    const a = getAnalysis(game.id);
    ctx.focusGame = {
      id: game.id,
      date: date(game.endTime),
      white: game.white,
      black: game.black,
      youPlayed: game.userColor,
      opening: game.openingName,
      moves: (a?.plies ?? parseGames(game.pgn)[0]?.plies ?? []).map((p) => p.san).join(' '),
      ...(a && {
        accuracy: { white: a.whiteAccuracy, black: a.blackAccuracy },
        estimatedRating: { white: a.whiteEstRating, black: a.blackEstRating },
        keyMoments: [...a.plies]
          .sort((x, y) => y.deltaW - x.deltaW)
          .slice(0, 6)
          .sort((x, y) => x.ply - y.ply)
          .map((p) => moveFacts(a.plies, a.plies.indexOf(p), a.initialEval, game[p.color].rating)),
        yourMistakes: a.plies
          .filter(
            (p) =>
              p.color === game.userColor &&
              ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(p.classification),
          )
          .map(
            (p) =>
              `${Math.ceil(p.ply / 2)}${p.color === 'white' ? '.' : '...'}${p.san} (${CLASS_META[p.classification].label}, best ${p.bestMoveSan})`,
          ),
      }),
    };
  }
  return ctx;
}

export function chatPrompt(messages: Msg[], gameId?: string) {
  const history = messages
    .slice(0, -1)
    .map((m) => `${m.role === 'user' ? 'Player' : 'Coach'}: ${m.content}`)
    .join('\n\n');
  return `You are a friendly, direct chess coach chatting with a player about their own games.
Below is engine-verified data (Stockfish 19) from their imported Chess.com games. Ground every claim in it: cite concrete games (opponent and date), moves in SAN, and numbers. Never invent moves, games or evaluations; if the data does not cover the question, say so and say what to analyze next.
When it helps, end with 1–3 concrete things the player should practise. Keep replies under 220 words unless asked for more. Use short paragraphs or numbered lists; **bold** is fine; no tables, no headings.

DATA (JSON):
${JSON.stringify(chatContext(gameId))}
${history ? `\nCONVERSATION SO FAR:\n${history}\n` : ''}
Player: ${messages.at(-1)!.content}
Coach:`;
}

export function chatRoutes() {
  return new Hono().post('/chat', async (c) => {
    const body = await c.req
      .json<{ messages?: Msg[]; gameId?: string; provider?: Provider }>()
      .catch(() => ({}) as never);
    const messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
    if (messages.at(-1)?.role !== 'user') return c.json({ error: 'last message must be from the user' }, 400);
    const s = getSettings();
    const provider: Provider = body.provider ?? (s.coachProvider === 'rule' ? 'claude' : s.coachProvider);
    if (provider === 'rule')
      return c.json({ error: 'Chat needs an AI provider (Claude Code, Codex or an API).' }, 400);
    const prompt = chatPrompt(messages, typeof body.gameId === 'string' ? body.gameId : undefined);

    return streamSSE(c, async (stream) => {
      const ac = new AbortController();
      stream.onAbort(() => ac.abort());
      await stream.writeSSE({ event: 'start', data: JSON.stringify({ provider }) });
      try {
        if (provider === 'claude')
          await claudeCliStream(
            prompt,
            s.coachModel || undefined,
            (text) => stream.writeSSE({ event: 'delta', data: JSON.stringify({ text }) }),
            ac.signal,
          );
        // shortcut: other providers answer in one chunk; stream them too if chat with them gets used a lot
        else
          await stream.writeSSE({
            event: 'delta',
            data: JSON.stringify({ text: await runCoach(provider, prompt) }),
          });
        await stream.writeSSE({ event: 'done', data: '{}' });
      } catch (e) {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: (e as Error).message }) });
      }
    });
  });
}
