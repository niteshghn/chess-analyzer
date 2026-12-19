/** Runs the server's API inside the page. Loaded only when built with VITE_BACKEND=browser. */
import { buildBook } from '@ca/core';
import openings from '../../../../packages/core/data/openings.tsv?raw';
import { createBackend } from '../../../server/app';

let listener: (msg: any) => void = () => {};
// copied like a WebSocket would, so the UI never shares objects with the queue
const emit = (msg: object) => listener(structuredClone(msg));
const { api, queue, liveEval } = createBackend(buildBook(openings), emit);

export const request = async (path: string, init?: RequestInit) => api.request(path, init);
export const send = (msg: object) => void liveEval(msg, emit);
export function connect(fn: (msg: any) => void) {
  listener = fn;
  emit(queue.status());
}
