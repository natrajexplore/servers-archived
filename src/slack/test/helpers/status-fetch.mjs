// Preloaded into the server process with `node --import`.
// Replaces globalThis.fetch with an upstream that answers every request with
// the HTTP status in FAKE_UPSTREAM_STATUS, honouring init.signal like the
// real fetch does. Nothing reaches the network.
const status = Number(process.env.FAKE_UPSTREAM_STATUS);
const ERRORS = {
  401: "unauthorized",
  404: "not_found",
  429: "rate_limited",
  500: "internal_error",
};
if (!(status in ERRORS)) {
  throw new Error(`status-fetch: unsupported FAKE_UPSTREAM_STATUS ${process.env.FAKE_UPSTREAM_STATUS}`);
}

globalThis.fetch = async function statusFetch(input, init = {}) {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();
  const headers = { "content-type": "application/json" };
  if (status === 429) headers["retry-after"] = "1";
  return new Response(JSON.stringify({ ok: false, error: ERRORS[status] }), { status, headers });
};
