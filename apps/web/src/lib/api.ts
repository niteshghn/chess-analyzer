const call = (path: string, init: RequestInit): Promise<Response> =>
  __BROWSER_BACKEND__
    ? import('../browser/backend').then((b) => b.request(path, init))
    : fetch(`/api${path}`, init);

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await call(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  // coach routes answer 502 with a rule-based fallback `text`; let callers show both
  if (!res.ok && !('text' in j)) throw new Error(j.error ?? res.statusText);
  return j as T;
}

export const api = {
  get: <T = any>(p: string) => req<T>('GET', p),
  post: <T = any>(p: string, b: unknown = {}) => req<T>('POST', p, b),
  put: <T = any>(p: string, b: unknown) => req<T>('PUT', p, b),
  del: <T = any>(p: string) => req<T>('DELETE', p),
};
