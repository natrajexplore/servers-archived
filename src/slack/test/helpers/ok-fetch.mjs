// Loaded with `node --import` into the server process: replaces fetch with an
// upstream that answers every request with {"ok":true}. Honours init.signal
// like the real fetch. Never touches the network.
const body = JSON.stringify({ ok: true });
globalThis.fetch = (input, init = {}) =>
  new Promise((resolve, reject) => {
    const signal = init?.signal ?? (input && typeof input === "object" ? input.signal : undefined);
    const abortError = () =>
      signal.reason instanceof Error
        ? signal.reason
        : new DOMException("The operation was aborted.", "AbortError");
    if (signal?.aborted) return reject(abortError());
    signal?.addEventListener("abort", () => reject(abortError()), { once: true });
    setTimeout(() => {
      if (signal?.aborted) return;
      resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => body,
        json: async () => JSON.parse(body),
      });
    }, 0);
  });
