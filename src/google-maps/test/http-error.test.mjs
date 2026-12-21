// How fetchJson explains an HTTP error status; nothing touches the network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchJson } from "../dist/upstream.js";
import { missingFrom } from "./helpers/error-text.mjs";

const URL_UNDER_TEST = new URL("https://maps.googleapis.com/maps/api/geocode/json?key=made-up-key");

async function errorTextFor(t, status, body) {
  t.mock.method(globalThis, "fetch", async () => new Response(body, { status }));
  const error = await fetchJson(URL_UNDER_TEST).then(() => assert.fail("did not reject"), (e) => e);
  return error.message;
}

const CASES = [
  { status: 400, retryable: false, says: /same request/ },
  { status: 401, retryable: false, says: /API key/ },
  { status: 403, retryable: false, says: /API key/ },
  { status: 404, retryable: false, says: /same request/ },
  { status: 408, retryable: true, says: /temporary/ },
  { status: 429, retryable: true, says: /Rate limit/ },
  { status: 500, retryable: true, says: /temporary/ },
  { status: 503, retryable: true, says: /temporary/ },
];

for (const { status, retryable, says } of CASES) {
  test(`explains HTTP ${status}`, async (t) => {
    const text = await errorTextFor(t, status, "<!DOCTYPE html><title>Error</title>");
    assert.deepEqual(missingFrom(text, { status, retryable }), []);
    assert.match(text, says);
    assert.doesNotMatch(text, /DOCTYPE|made-up-key|Reason given/);
  });
}

const REASONS = [
  ["error_message", { status: "REQUEST_DENIED", error_message: "Key expired." }, /Key expired\.$/],
  ["status", { status: "REQUEST_DENIED" }, /REQUEST_DENIED$/],
];

for (const [field, body, expected] of REASONS) {
  test(`keeps the API's own ${field}`, async (t) => {
    assert.match(await errorTextFor(t, 403, JSON.stringify(body)), expected);
  });
}

test("copes with a JSON body that is not an object", async (t) => {
  assert.match(await errorTextFor(t, 500, "null"), /HTTP 500/);
});
