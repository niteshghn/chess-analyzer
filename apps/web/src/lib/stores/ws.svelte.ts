export interface Progress {
  paused: boolean;
  running: boolean;
  gamesDone: number;
  gamesTotal: number;
  queued: string[];
  current: { gameId: string; done: number; total: number } | null;
  etaSec: number;
}

export const live = $state({ progress: null as Progress | null, connected: false });
const listeners = new Set<(m: any) => void>();
let ws: WebSocket | null = null;

function receive(m: any) {
  if (m.type === 'analysis:progress') live.progress = m;
  for (const fn of listeners) fn(m);
}

function connect() {
  if (__BROWSER_BACKEND__) {
    import('../../browser/backend').then(
      (b) => {
        b.connect(receive);
        live.connected = true;
      },
      () => {}, // App.svelte shows why the backend did not start
    );
    return;
  }
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => (live.connected = true);
  ws.onclose = () => {
    live.connected = false;
    setTimeout(connect, 1000);
  };
  ws.onmessage = (e) => receive(JSON.parse(e.data));
}
connect();

export function onWs(fn: (m: any) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function sendWs(msg: object) {
  if (__BROWSER_BACKEND__) return void import('../../browser/backend').then((b) => b.send(msg));
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
