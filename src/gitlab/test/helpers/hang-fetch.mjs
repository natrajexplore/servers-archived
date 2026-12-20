// A fetch that simulates an upstream that accepts the request and never answers.
// It honours init.signal the way the real fetch does: aborting rejects with an AbortError.
export function hangingFetch(input, init = {}) {
  const signal = init?.signal ?? (input && typeof input === 'object' ? input.signal : undefined);
  return new Promise((_resolve, reject) => {
    const abort = () => {
      const reason = signal?.reason;
      const err = reason instanceof Error ? reason : new DOMException('The operation was aborted.', 'AbortError');
      reject(err);
    };
    if (signal) {
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
    }
    // Otherwise: never settle.
  });
}

export default hangingFetch;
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
