// Loaded with `node --import` into the server process: a fake GitLab API that
// answers every request with the HTTP error status in FAKE_UPSTREAM_STATUS.
import { register } from 'node:module';
import { STATUS_CODES } from 'node:http';

const status = Number(process.env.FAKE_UPSTREAM_STATUS);
const statusText = STATUS_CODES[status];

export default async function failingFetch(input, init = {}) {
  const signal = init?.signal ?? (input && typeof input === 'object' ? input.signal : undefined);
  // The answer comes at once, so only an already aborted signal can matter.
  signal?.throwIfAborted();
  return new globalThis.Response(JSON.stringify({ message: `${status} ${statusText}` }), {
    status,
    statusText,
    headers: { 'content-type': 'application/json' },
  });
}

export const Headers = globalThis.Headers;
export const Request = globalThis.Request;
export const Response = globalThis.Response;
export const FormData = globalThis.FormData;
export class AbortError extends Error {
  constructor(message) { super(message); this.name = 'AbortError'; this.type = 'aborted'; }
}
export class FetchError extends Error {
  constructor(message, type) { super(message); this.name = 'FetchError'; this.type = type; }
}

register('./status-hooks.mjs', import.meta.url);
globalThis.fetch = failingFetch;
