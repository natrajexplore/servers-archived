import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchJson, upstreamStatusMessage } from "../dist/upstream.js";

test("upstreamStatusMessage gives retry advice by status", () => {
  assert.match(upstreamStatusMessage(401), /401.*will not help/);
  assert.match(upstreamStatusMessage(404), /404.*will not help/);
  assert.match(upstreamStatusMessage(429), /429.*may succeed/);
  assert.match(upstreamStatusMessage(503), /503.*may succeed/);
});

test("fetchJson rejects an upstream error status", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({ ok: false }) });
  try {
    await assert.rejects(
      fetchJson("https://slack.com/api/x", {}, new AbortController().signal),
      /HTTP 404; a retry will not help/,
    );
  } finally {
    globalThis.fetch = original;
  }
});
