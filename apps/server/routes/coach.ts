import { CLASS_META, MOTIF_LABEL, type PlyAnalysis, type TacticalMotif } from '@ca/core';
import { Hono } from 'hono';
import { apiLlm } from '../coach/api-llm';
import { claudeCli } from '../coach/claude-cli';
import { codexCli } from '../coach/codex-cli';
import {
  getAnalysis,
  getCached,
  getGame,
  getSettings,
  type Settings,
  setCached,
  updateCoachSummary,
  updatePlyLlm,
} from '../db/repo';
import { overview } from './insights';

type Provider = Settings['coachProvider'];

export async function runCoach(provider: Provider, prompt: string): Promise<string> {
  const s = getSettings();
  const model = s.coachModel || undefined;
  if (provider === 'claude') return claudeCli(prompt, model);
  if (provider === 'codex') return codexCli(prompt, model);
  if (provider === 'rule') throw new Error('rule coach has no LLM');
  return apiLlm(prompt, { provider, model, apiKey: s.apiKey || undefined, ollamaUrl: s.ollamaUrl });
}

const fmtEval = (cp?: number, mate?: number) =>
  mate !== undefined
    ? mate === 0
      ? '#'
      : `${mate > 0 ? '' : '-'}M${Math.abs(mate)}`
    : `${(cp ?? 0) >= 0 ? '+' : ''}${((cp ?? 0) / 100).toFixed(2)}`;

export function moveFacts(
  plies: PlyAnalysis[],
  k: number,
  initial: { cp?: number; mate?: number },
  rating: number,
) {
  const p = plies[k];
  const prev = plies[k - 1];
  return {
    fenBefore: p.fenBefore,
    moveNumber: `${Math.ceil(p.ply / 2)}${p.color === 'white' ? '.' : '...'}`,
    side: p.color,
    playedMove: p.san,
    classification: CLASS_META[p.classification].label,
    evalBefore: prev ? fmtEval(prev.evalCp, prev.evalMate) : fmtEval(initial.cp, initial.mate),
    evalAfter: fmtEval(p.evalCp, p.evalMate),
    winChanceLostPct: p.deltaW,
    bestMove: p.bestMoveSan,
    bestLinePV: p.topLines[0]?.pvSan?.slice(0, 6) ?? [],
    refutationPV: p.replyLine?.pvSan?.slice(0, 6) ?? [],
    detectedMotifs: p.motifs,
    timeSpentSec: p.timeSpentSec,
    clockRemainingSec: p.clockSec,
    phase: p.phase,
    playerRating: rating,
  };
}

function rulePatternReport(o: ReturnType<typeof overview>): string {
  const lines: string[] = [
    `Personal training plan (${o.kpis.games} analyzed games, ${o.kpis.avgAccuracy ?? '–'}% average accuracy)`,
  ];
  const m = o.motifs[0];
  if (m)
    lines.push(
      `1. Tactics: "${m.label}" shows up in ${m.count} of your mistakes. Drill those positions in Learn from Mistakes daily.`,
    );
  const leak = o.openings
    .flatMap((x) => x.rows.map((r) => ({ ...r, color: x.color })))
    .sort((a, b) => b.l - b.w - (a.l - a.w))[0];
  if (leak && leak.games > 1)
    lines.push(
      `2. Openings: as ${leak.color} in the ${leak.name} you score ${leak.w}W/${leak.d}D/${leak.l}L. Review its first 10 moves.`,
    );
  if (o.time.blunders)
    lines.push(
      `3. Clock: ${o.time.timeTrouble} of ${o.time.blunders} blunders came in time trouble and ${o.time.impulsive} were played in under 2.5 seconds. Slow down on captures and checks.`,
    );
  if (o.blunderWindow)
    lines.push(
      `4. ${o.blunderWindow.share}% of your blunders happen between moves ${o.blunderWindow.from} and ${o.blunderWindow.to}. Take an extra breath there.`,
    );
  const ph = Object.entries(o.phases)
    .filter(([, v]) => v !== null)
    .sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0))[0];
  if (ph) lines.push(`5. Weakest phase: ${ph[0]} (${ph[1]}% accuracy).`);
  return lines.join('\n');
}

export function coachRoutes() {
  const app = new Hono();

  app.post('/coach/explain', async (c) => {
    const {
      gameId,
      ply,
      provider: req,
    } = await c.req.json<{ gameId: string; ply: number; provider?: Provider }>();
    const provider = req ?? getSettings().coachProvider;
    const a = getAnalysis(gameId);
    const game = getGame(gameId);
    const k = a?.plies.findIndex((p) => p.ply === ply) ?? -1;
    if (!a || !game || k < 0) return c.json({ error: 'not analyzed' }, 404);
    const p = a.plies[k];
    if (provider === 'rule') return c.json({ text: p.ruleExplanation, provider, cached: true });
    const key = `explain:${gameId}:${ply}:${provider}`;
    const hit = getCached(key);
    if (hit) return c.json({ text: hit.text, provider, cached: true });
    const facts = moveFacts(a.plies, k, a.initialEval, game[p.color].rating);
    const prompt = `Explain this chess move to a ${facts.playerRating || 'club'}-rated player like Chess.com Game Review's coach.
Engine-verified facts (JSON) — do not contradict them or invent other moves:
${JSON.stringify(facts, null, 1)}
Write 2–3 short sentences: what the move does, the concrete reason it is ${facts.classification.toLowerCase()} (use the best line and the refutation line), and one practical takeaway. Use SAN. Plain text only.`;
    try {
      const t0 = Date.now();
      const text = await runCoach(provider, prompt);
      setCached(key, provider, text);
      updatePlyLlm(gameId, ply, text);
      return c.json({ text, provider, cached: false, ms: Date.now() - t0 });
    } catch (e) {
      return c.json({ error: (e as Error).message, text: p.ruleExplanation, provider: 'rule' }, 502);
    }
  });

  app.post('/coach/summary', async (c) => {
    const { gameId, provider: req } = await c.req.json<{ gameId: string; provider?: Provider }>();
    const provider = req ?? getSettings().coachProvider;
    const a = getAnalysis(gameId);
    const game = getGame(gameId);
    if (!a || !game) return c.json({ error: 'not analyzed' }, 404);
    if (provider === 'rule') return c.json({ text: a.ruleSummary, provider });
    if (a.coachSummary) return c.json({ text: a.coachSummary, provider, cached: true });
    const key = [...a.plies]
      .sort((x, y) => y.deltaW - x.deltaW)
      .slice(0, 5)
      .sort((x, y) => x.ply - y.ply);
    const facts = {
      white: game.white,
      black: game.black,
      you: game.userColor ?? 'unknown',
      opening: game.openingName,
      accuracy: { white: a.whiteAccuracy, black: a.blackAccuracy },
      estimatedRating: { white: a.whiteEstRating, black: a.blackEstRating },
      keyMoments: key.map((p) => moveFacts(a.plies, a.plies.indexOf(p), a.initialEval, game[p.color].rating)),
    };
    const prompt = `Write a Chess.com-style Game Review takeaway (3–4 sentences, plain text) from these engine-verified facts. Speak to ${game.userColor ?? 'the players'}. Mention the turning point and one thing to practice. Do not invent moves.\n${JSON.stringify(facts, null, 1)}`;
    try {
      const text = await runCoach(provider, prompt);
      updateCoachSummary(gameId, text);
      return c.json({ text, provider });
    } catch (e) {
      return c.json({ error: (e as Error).message, text: a.ruleSummary, provider: 'rule' }, 502);
    }
  });

  app.post('/coach/patterns', async (c) => {
    const { provider: req, since } = await c.req
      .json<{ provider?: Provider; since?: number }>()
      .catch(() => ({}) as { provider?: Provider; since?: number });
    const provider = req ?? getSettings().coachProvider;
    const o = overview(since ?? 0);
    if (!o.kpis.games)
      return c.json({ error: 'Analyze some of your games first (set your username in Settings).' }, 400);
    if (provider === 'rule') return c.json({ text: rulePatternReport(o), provider });
    const facts = {
      kpis: o.kpis,
      openings: o.openings.map((x) => ({ color: x.color, rows: x.rows.slice(0, 5) })),
      motifs: o.motifs
        .slice(0, 8)
        .map((m) => ({ ...m, label: MOTIF_LABEL[m.motif as TacticalMotif] ?? m.label })),
      time: o.time,
      tilt: o.tilt,
      phases: o.phases,
      blunderWindow: o.blunderWindow,
      representativeMistakes: o.worstMistakes.slice(-8),
    };
    const prompt = `You are a chess coach writing a monthly Personal Training Plan from aggregated, engine-verified statistics of a player's games. Give: a 2-sentence diagnosis, then 4–5 numbered, concrete weekly actions (openings to fix, tactic themes to drill, clock habits). Plain text, under 220 words.\n${JSON.stringify(facts, null, 1)}`;
    try {
      const text = await runCoach(provider, prompt);
      return c.json({ text, provider });
    } catch (e) {
      return c.json({ error: (e as Error).message, text: rulePatternReport(o), provider: 'rule' }, 502);
    }
  });

  app.post('/coach/test', async (c) => {
    const { provider: req } = await c.req
      .json<{ provider?: Provider }>()
      .catch(() => ({}) as { provider?: Provider });
    const provider = req ?? getSettings().coachProvider;
    if (provider === 'rule') return c.json({ ok: true, text: 'Rule-based coach is built in.', ms: 0 });
    const t0 = Date.now();
    try {
      const text = await runCoach(provider, 'Reply with exactly: Coach ready ♟');
      return c.json({ ok: true, text, ms: Date.now() - t0 });
    } catch (e) {
      return c.json({ ok: false, error: (e as Error).message, ms: Date.now() - t0 });
    }
  });

  return app;
}
