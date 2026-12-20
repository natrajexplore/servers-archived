// A fetch that never resolves, but honours init.signal like the real one.
export function hangingFetch(input, init = {}) {
  const url = typeof input === "string" ? input : input?.url ?? String(input);
  process.stderr.write(`[fake-upstream] hang ${url.split("?")[0]}\n`);
  const signal = init?.signal ?? (typeof input === "object" ? input?.signal : undefined);
  return new Promise((_resolve, reject) => {
    const abort = () => {
      const reason = signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
      reject(reason instanceof Error ? reason : new DOMException(String(reason), "AbortError"));
    };
    if (signal) {
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
    }
    // Never resolves otherwise; no timer, so it does not keep the process alive by itself.
  });
}
