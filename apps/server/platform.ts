/**
 * Everything that only works on a real machine: SQLite file, Stockfish process, AI CLIs.
 * With VITE_BACKEND=browser, Vite swaps this file for apps/web/src/browser/platform.ts. Keep the exports in step.
 */
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export { apiLlm } from './coach/api-llm';
export { claudeCli } from './coach/claude-cli';
export { codexCli } from './coach/codex-cli';

const DB_PATH = process.env.DB_PATH ?? join(import.meta.dir, '../../data/chess-analyzer.db');
mkdirSync(dirname(DB_PATH), { recursive: true });
export const db = new Database(DB_PATH, { create: true, strict: true });
db.exec(await Bun.file(join(import.meta.dir, 'db/schema.sql')).text());

export const STOCKFISH = process.env.STOCKFISH_PATH ?? Bun.which('stockfish');
export const ENGINE_ID = 'stockfish-native';
export const ENGINE_DEFAULTS = { engines: 4, threadsPerEngine: 2 };
export const CHESSCOM_HEADERS: Record<string, string> = {
  'User-Agent': 'chess-analyzer/0.1 (local, single-user app)',
};

/** Can we read www.chess.com pages? They have more than the public API, but block reads from other websites. */
export const CHESSCOM_SITE: boolean = true;

/** Starts one UCI engine and reports its output line by line. */
export function spawnEngine(onLine: (line: string) => void) {
  if (!STOCKFISH)
    throw new Error('Stockfish not found. Install it with `brew install stockfish` or set STOCKFISH_PATH.');
  const proc = Bun.spawn([STOCKFISH], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
  void (async () => {
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of proc.stdout) {
      buf += decoder.decode(chunk, { stream: true });
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        onLine(buf.slice(0, nl).trim());
        buf = buf.slice(nl + 1);
        nl = buf.indexOf('\n');
      }
    }
  })();
  return {
    send(cmd: string) {
      proc.stdin.write(`${cmd}\n`);
      proc.stdin.flush();
    },
    kill: () => proc.kill(),
  };
}
