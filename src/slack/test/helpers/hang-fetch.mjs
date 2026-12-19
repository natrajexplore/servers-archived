// Preloaded into the server process with `node --import`.
// Replaces globalThis.fetch with an upstream that never answers,
// but honours init.signal like the real fetch does.
globalThis.fetch = function hangingFetch(input, init = {}) {
  const url = typeof input === "string" ? input : input?.url ?? String(input);
  process.stderr.write(`[hang-fetch] ${init.method ?? "GET"} ${url}\n`);
  return new Promise((_resolve, reject) => {
    const signal = init?.signal ?? (typeof input === "object" ? input?.signal : undefined);
    if (!signal) return; // never settles
    const abort = () => {
      const reason = signal.reason ?? new DOMException("This operation was aborted", "AbortError");
      reject(reason);
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
};
