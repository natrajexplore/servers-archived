// Preloaded into the server process with `node --import`.
// Replaces globalThis.fetch with an upstream that accepts every request, and
// writes one "[ok-fetch]" line to stderr per request so a test can count them.
// Honours init.signal like the real fetch does. Nothing reaches the network.
globalThis.fetch = async function okFetch(input, init = {}) {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();
  const url = input instanceof Request ? input.url : String(input);
  process.stderr.write(`\n[ok-fetch] ${init?.method ?? "GET"} ${url} ${init?.body ?? ""}\n`);
  const body = { ok: true, channels: [], messages: [], members: [], profile: {} };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};
