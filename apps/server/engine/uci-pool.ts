import type { EngineLine } from '@ca/core';

export const STOCKFISH = process.env.STOCKFISH_PATH ?? Bun.which('stockfish');

export interface SearchOpts {
  depth: number;
  multiPv: number;
  movetimeMs?: number;
  onInfo?: (lines: EngineLine[]) => void;
}

/** One `stockfish` process speaking UCI over stdio. */
export class UciEngine {
  private proc: ReturnType<typeof Bun.spawn> & { stdin: import('bun').FileSink };
  private waiters: { match: (l: string) => boolean; resolve: (l: string) => void }[] = [];
  private onLine?: (line: string) => void;
  private ready: Promise<void>;
  busy = false;
  name = 'Stockfish';

  constructor(threads: number, hashMb = 64) {
    if (!STOCKFISH)
      throw new Error('Stockfish not found. Install it with `brew install stockfish` or set STOCKFISH_PATH.');
    this.proc = Bun.spawn([STOCKFISH], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' }) as never;
    this.readLoop();
    this.ready = (async () => {
      // register the waiter before sending: all handshake lines can arrive in one chunk
      const uciok = this.until((l) => l === 'uciok');
      this.onLine = (l) => {
        if (l.startsWith('id name')) this.name = l.slice(8).trim();
      };
      this.send('uci');
      await uciok;
      this.onLine = undefined;
      this.send(`setoption name Threads value ${threads}`);
      this.send(`setoption name Hash value ${hashMb}`);
      this.send('isready');
      await this.until((l) => l === 'readyok');
    })();
  }

  private async readLoop() {
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of this.proc.stdout as ReadableStream<Uint8Array>) {
      buf += decoder.decode(chunk, { stream: true });
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        this.onLine?.(line);
        const w = this.waiters.findIndex((x) => x.match(line));
        if (w >= 0) this.waiters.splice(w, 1)[0].resolve(line);
        nl = buf.indexOf('\n');
      }
    }
  }

  private send(cmd: string) {
    this.proc.stdin.write(`${cmd}\n`);
    this.proc.stdin.flush();
  }

  private until(match: (l: string) => boolean) {
    return new Promise<string>((resolve) => this.waiters.push({ match, resolve }));
  }

  async search(fen: string, o: SearchOpts): Promise<EngineLine[]> {
    await this.ready;
    this.busy = true;
    const lines = new Map<number, EngineLine>();
    let lastEmit = 0;
    this.onLine = (l) => {
      if (!l.startsWith('info') || !l.includes(' pv ') || l.includes('bound')) return;
      const t = l.split(' ');
      const at = (k: string) => t[t.indexOf(k) + 1];
      const idx = Number(at('multipv') ?? 1);
      const score = t.indexOf('score');
      const line: EngineLine = { depth: Number(at('depth')), pv: t.slice(t.indexOf('pv') + 1) };
      if (t[score + 1] === 'cp') line.cp = Number(t[score + 2]);
      else line.mate = Number(t[score + 2]);
      lines.set(idx, line);
      if (o.onInfo && idx === lines.size && Date.now() - lastEmit > 150) {
        lastEmit = Date.now();
        o.onInfo([...lines.values()]);
      }
    };
    this.send(`setoption name MultiPV value ${o.multiPv}`);
    this.send(`position fen ${fen}`);
    this.send(`go depth ${o.depth}${o.movetimeMs ? ` movetime ${o.movetimeMs}` : ''}`);
    const best = await this.until((l) => l.startsWith('bestmove'));
    this.onLine = undefined;
    this.busy = false;
    if (best.includes('(none)')) return []; // checkmate / stalemate
    const out = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
    o.onInfo?.(out);
    return out;
  }

  stop() {
    if (this.busy) this.send('stop');
  }

  kill() {
    this.proc.kill();
  }
}

/** Fixed-size pool; callers queue for the next idle engine. */
export class EnginePool {
  private engines: UciEngine[] = [];
  private idle: UciEngine[] = [];
  private waiting: ((e: UciEngine) => void)[] = [];

  constructor(size: number, threads: number) {
    this.resize(size, threads);
  }

  resize(size: number, threads: number) {
    for (const e of this.engines) e.kill();
    this.engines = Array.from({ length: size }, () => new UciEngine(threads));
    this.idle = [...this.engines];
  }

  get busy() {
    return this.idle.length < this.engines.length;
  }

  async search(fen: string, o: SearchOpts): Promise<EngineLine[]> {
    const e = this.idle.pop() ?? (await new Promise<UciEngine>((r) => this.waiting.push(r)));
    try {
      return await e.search(fen, o);
    } finally {
      const next = this.waiting.shift();
      if (next) next(e);
      else this.idle.push(e);
    }
  }
}

/**
 * Single interactive engine for the what-if sandbox and drill checks.
 * A new live request stops the running one, so the board never waits on stale searches.
 */
export class InteractiveEngine {
  private engine: UciEngine;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(threads: number) {
    this.engine = new UciEngine(threads, 128);
  }

  get name() {
    return this.engine.name;
  }

  private gen = 0;

  search(fen: string, o: SearchOpts, preempt = false): Promise<EngineLine[]> {
    const mine = preempt ? ++this.gen : 0;
    if (preempt) this.engine.stop();
    // superseded live requests are dropped without searching
    const run = this.chain.then(() => (preempt && mine !== this.gen ? [] : this.engine.search(fen, o)));
    this.chain = run.catch(() => {});
    return run;
  }
}
