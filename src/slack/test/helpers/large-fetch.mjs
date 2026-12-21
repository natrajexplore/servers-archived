// Preloaded into the server process with `node --import`.
// Replaces globalThis.fetch with an upstream that answers every request with
// HTTP 200 and a JSON list of about 2.9 million characters. Honours
// init.signal like the real fetch does. Nothing reaches the network.
const items = Array.from({ length: 20_000 }, (_, i) => ({
  id: String(i + 1),
  name: `item ${i + 1}`,
  note: "x".repeat(100),
}));
const body = JSON.stringify(items);

globalThis.fetch = async function largeFetch(input, init = {}) {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};
