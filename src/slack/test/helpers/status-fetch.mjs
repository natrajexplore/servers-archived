// Loaded with `node --import` into the server process: replaces fetch with an
// upstream that answers every request with the HTTP status named in
// FAKE_UPSTREAM_STATUS and a Slack-style error body. Honours init.signal.
const status = Number(process.env.FAKE_UPSTREAM_STATUS || "500");
const errors = { 401: "unauthorized", 404: "not_found", 429: "rate_limited", 500: "internal_error" };
const statusText = { 401: "Unauthorized", 404: "Not Found", 429: "Too Many Requests", 500: "Internal Server Error" };
const body = JSON.stringify({ ok: false, error: errors[status] ?? "error" });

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
      const headers = new Headers({ "content-type": "application/json" });
      if (status === 429) headers.set("retry-after", "30");
      resolve({
        ok: false,
        status,
        statusText: statusText[status] ?? "Error",
        headers,
        text: async () => body,
        json: async () => JSON.parse(body),
      });
    }, 0);
  });
