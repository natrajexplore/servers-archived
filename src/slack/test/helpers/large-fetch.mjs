// Loaded with `node --import` into the server process: replaces fetch with an
// upstream that answers every request with a very large (~2.8M chars) JSON
// body. Honours init.signal like the real fetch.
const items = [];
for (let i = 1; i <= 20000; i++) {
  items.push({ id: String(i), name: `item ${i}`, note: "x".repeat(100) });
}
const body = JSON.stringify(items);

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
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => body,
        json: async () => JSON.parse(body),
      });
    }, 0);
  });
