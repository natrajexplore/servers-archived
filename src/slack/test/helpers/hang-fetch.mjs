// Loaded with `node --import` into the server process: replaces fetch with an
// upstream that never answers, but honours init.signal like the real fetch.
globalThis.fetch = (input, init = {}) =>
  new Promise((_resolve, reject) => {
    const signal = init?.signal ?? (input && typeof input === "object" ? input.signal : undefined);
    if (!signal) return; // never settles
    const abort = () => {
      const reason = signal.reason;
      reject(
        reason instanceof Error
          ? reason
          : new DOMException("The operation was aborted.", "AbortError"),
      );
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
