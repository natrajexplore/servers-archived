// fetchJson against a simulated upstream; nothing touches the network.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fetchJson } from "../dist/upstream.js";

const URL_UNDER_TEST = new URL("https://maps.googleapis.com/maps/api/geocode/json");

const simulateUpstream = (t, answer) => t.mock.method(globalThis, "fetch", answer);

const rejectOnAbort = (signal, reject) =>
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });

// AbortSignal.timeout() does not keep the process alive; the server's stdin does.
let keepAlive;
before(() => (keepAlive = setInterval(() => {}, 1_000)));
after(() => clearInterval(keepAlive));

test("returns the parsed body", async (t) => {
  simulateUpstream(t, async () => new Response('{"status":"OK"}'));
  assert.deepEqual(await fetchJson(URL_UNDER_TEST), { status: "OK" });
});

test("reports a timeout when no response arrives", { timeout: 5_000 }, async (t) => {
  simulateUpstream(t, (_url, { signal }) =>
    new Promise((_resolve, reject) => rejectOnAbort(signal, reject)));
  await assert.rejects(fetchJson(URL_UNDER_TEST, 100), /timed out/);
});

test("reports a timeout when the body stalls", { timeout: 5_000 }, async (t) => {
  simulateUpstream(t, async (_url, { signal }) =>
    new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"stat'));
        rejectOnAbort(signal, (reason) => controller.error(reason));
      },
    })));
  await assert.rejects(fetchJson(URL_UNDER_TEST, 100), /timed out/);
});

test("passes other errors through unchanged", async (t) => {
  const failure = new TypeError("fetch failed");
  simulateUpstream(t, async () => { throw failure; });
  await assert.rejects(fetchJson(URL_UNDER_TEST), (error) => error === failure);
});
