import {
  buildAnalysis,
  type OpeningBook,
  type PositionEval,
  parseGames,
  parseTimeControl,
  winPct,
} from '@ca/core';
import { getGame, getSettings, saveAnalysis, setStatus } from '../db/repo';
import { ENGINE_ID } from '../platform';
import { EnginePool } from './uci-pool';

let pool: EnginePool | null = null;
let poolKey = '';
export function getPool() {
  const s = getSettings();
  const key = `${s.engines}x${s.threadsPerEngine}`;
  if (!pool) pool = new EnginePool(s.engines, s.threadsPerEngine);
  else if (key !== poolKey && !pool.busy)
    pool.resize(s.engines, s.threadsPerEngine); // never kill a running search
  else return pool;
  poolKey = key;
  return pool;
}

type Broadcast = (msg: object) => void;

/** Two-pass analysis of one game: fast sweep of every position, then MultiPV deepening of critical ones. */
export async function analyzeGame(
  id: string,
  book: OpeningBook,
  onProgress: (done: number, total: number) => void,
) {
  const s = getSettings();
  const game = getGame(id);
  if (!game) throw new Error(`game ${id} not found`);
  const [pg] = parseGames(game.pgn);
  if (!pg) throw new Error('could not parse PGN');
  const p = getPool();
  const fens = [pg.startFen, ...pg.plies.map((x) => x.fenAfter)];
  const isBook = fens.map((f, k) => k > 0 && k <= 24 && book.has(f));
  const evals: PositionEval[] = fens.map(() => ({ lines: [] }));
  let done = 0;
  let total = Math.round(fens.length * 1.4);
  const tick = () => onProgress(++done, total);

  // Pass 1: fast sweep (book positions get a token depth, just enough for the graph)
  await Promise.all(
    fens.map(async (fen, k) => {
      evals[k].lines = await p.search(
        fen,
        isBook[k] ? { depth: 8, multiPv: 1 } : { depth: s.fastDepth, multiPv: 2 },
      );
      tick();
    }),
  );

  // Pass 2: deepen swings ≥ 50cp and "only move" candidates with MultiPV 3
  const whiteCp = (k: number) => {
    const l = evals[k].lines[0];
    if (!l) return null;
    const sign = fens[k].split(' ')[1] === 'w' ? 1 : -1;
    return (
      sign *
      (l.mate !== undefined ? Math.sign(l.mate || -1) * 1000 : Math.max(-1000, Math.min(1000, l.cp ?? 0)))
    );
  };
  const critical = new Set<number>();
  for (let k = 1; k < fens.length; k++) {
    const a = whiteCp(k - 1);
    const b = whiteCp(k);
    // swings between two already-decided evals (both beyond ±6 pawns) barely move Win%: skip
    const decided =
      a !== null && b !== null && Math.min(Math.abs(a), Math.abs(b)) >= 600 && Math.sign(a) === Math.sign(b);
    if (a !== null && b !== null && Math.abs(a - b) >= 50 && !decided) critical.add(k - 1).add(k);
    const l = evals[k].lines;
    if (l.length >= 2 && winPct(l[0]) - winPct(l[1]) >= 10) critical.add(k);
  }
  for (const k of [...critical]) if (isBook[k] || !evals[k].lines.length) critical.delete(k);
  total = fens.length + critical.size;
  onProgress(done, total);
  await Promise.all(
    [...critical].map(async (k) => {
      evals[k].lines = await p.search(fens[k], { depth: s.depth, multiPv: 3, movetimeMs: 2500 });
      tick();
    }),
  );

  const { analysis, drills } = buildAnalysis({
    gameId: id,
    engineId: ENGINE_ID,
    depth: s.depth,
    plies: pg.plies,
    evals,
    book,
    userColor: game.userColor,
    whiteRating: game.white.rating,
    blackRating: game.black.rating,
    result: pg.headers.Result ?? '*',
    baseTimeSec: parseTimeControl(game.timeControl)?.base,
    openingName: game.openingName,
  });
  saveAnalysis(analysis, drills, game.userColor);
  return { analysis, drills };
}

export class BatchQueue {
  private queue: string[] = [];
  private running = false;
  private times: number[] = [];
  paused = false;
  gamesDone = 0;
  gamesTotal = 0;
  current: { gameId: string; done: number; total: number } | null = null;

  constructor(
    private book: OpeningBook,
    private broadcast: Broadcast,
  ) {}

  enqueue(ids: string[]) {
    const fresh = ids.filter((id) => !this.queue.includes(id) && id !== this.current?.gameId);
    if (!this.running && !this.queue.length) this.gamesDone = this.gamesTotal = 0;
    this.queue.push(...fresh);
    this.gamesTotal += fresh.length;
    setStatus(fresh, 'queued');
    this.emit();
    void this.run();
    return fresh.length;
  }

  pause() {
    this.paused = true;
    this.emit();
  }

  resume() {
    this.paused = false;
    this.emit();
    void this.run();
  }

  status() {
    const avg = this.times.length ? this.times.reduce((a, b) => a + b, 0) / this.times.length : 8000;
    const curLeft = this.current ? 1 - this.current.done / Math.max(1, this.current.total) : 0;
    return {
      type: 'analysis:progress',
      paused: this.paused,
      running: this.running,
      gamesDone: this.gamesDone,
      gamesTotal: this.gamesTotal,
      queued: this.queue,
      current: this.current,
      etaSec: Math.round(((this.queue.length + curLeft) * avg) / 1000),
    };
  }

  private emit() {
    this.broadcast(this.status());
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length && !this.paused) {
      const id = this.queue.shift()!;
      const t0 = Date.now();
      this.current = { gameId: id, done: 0, total: 1 };
      setStatus([id], 'analyzing');
      this.emit();
      try {
        await analyzeGame(id, this.book, (done, total) => {
          this.current = { gameId: id, done, total };
          if (done % 5 === 0 || done === total) this.emit();
        });
        this.times.push(Date.now() - t0);
        this.broadcast({ type: 'analysis:done', gameId: id });
      } catch (e) {
        console.error('analysis failed', id, e);
        setStatus([id], 'error');
        this.broadcast({ type: 'analysis:error', gameId: id, error: String(e) });
      }
      this.gamesDone++;
      this.current = null;
    }
    this.running = false;
    this.emit();
  }
}
