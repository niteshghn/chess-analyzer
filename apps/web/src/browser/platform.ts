/** Browser stand-in for apps/server/platform.ts: SQLite in IndexedDB and Stockfish in a Web Worker. */
import initSqlJs from 'sql.js';
import sqlWasm from 'sql.js/dist/sql-wasm.wasm?url';
import schema from '../../../server/db/schema.sql?raw';
import { BrowserDatabase } from './sqlite';
import engineJs from './stockfish/stockfish-19-lite-single.js?url';
import engineWasm from './stockfish/stockfish-19-lite-single.wasm?url';

// Each tab holds the whole database in memory, so a second tab would overwrite the first one's changes.
await new Promise<void>((resolve, reject) => {
  navigator.locks
    .request('chess-analyzer', { signal: AbortSignal.timeout(3000) }, () => {
      resolve();
      return new Promise(() => {}); // held until the tab closes
    })
    .catch(() =>
      reject(
        new Error('Chess Analyzer is already open in another tab. Close that tab, then reload this one.'),
      ),
    );
});

const idb = await new Promise<IDBDatabase>((resolve, reject) => {
  const open = indexedDB.open('chess-analyzer', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('files');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(new Error('This browser blocks site storage, so games cannot be saved.'));
});
const saved = await new Promise<Uint8Array | undefined>((resolve, reject) => {
  const get = idb.transaction('files').objectStore('files').get('db');
  get.onsuccess = () => resolve(get.result);
  get.onerror = () => reject(get.error);
});

let timer: ReturnType<typeof setTimeout> | undefined;
function save() {
  clearTimeout(timer);
  timer = undefined;
  const tx = idb.transaction('files', 'readwrite');
  tx.objectStore('files').put(db.export(), 'db');
  tx.onabort = () => console.error('Could not save your games', tx.error);
}

const SQL = await initSqlJs({ locateFile: () => sqlWasm });
// shortcut: every save writes the whole file, move to SQLite on OPFS if databases reach ~100 MB
export const db = new BrowserDatabase(new SQL.Database(saved), () => {
  timer ??= setTimeout(save, 300);
});
db.exec(schema);
addEventListener('pagehide', () => timer && save());

export const STOCKFISH = 'Stockfish 19 Lite, running in your browser';
export const ENGINE_ID = 'stockfish-wasm';
// single-threaded engines, leaving half the cores for the rest of the machine
export const ENGINE_DEFAULTS = {
  engines: Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))),
  threadsPerEngine: 1,
};
export const CHESSCOM_HEADERS: Record<string, string> = {}; // browsers set their own User-Agent
export const CHESSCOM_SITE: boolean = false;

export function spawnEngine(onLine: (line: string) => void) {
  const wasm = new URL(engineWasm, location.href).href;
  const worker = new Worker(`${new URL(engineJs, location.href).href}#${encodeURIComponent(wasm)}`);
  worker.onmessage = (e) => onLine(String(e.data).trim());
  worker.onerror = (e) => console.error('Stockfish failed', e.message);
  return { send: (cmd: string) => worker.postMessage(cmd), kill: () => worker.terminate() };
}

const unavailable = async (): Promise<string> => {
  throw new Error('AI coaches need the local version of Chess Analyzer.');
};
export const claudeCli = unavailable;
export const codexCli = unavailable;
export const apiLlm = unavailable;
