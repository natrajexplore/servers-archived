// Unit tests for the wording of upstream errors, and for the hook that puts it
// in the errors the everart SDK throws. The upstream is a fake axios adapter.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import EverArt from "everart";
import {
  describeUpstreamError,
  explainUpstreamErrors,
} from "../dist/upstream-error.js";

const axios = createRequire(import.meta.resolve("everart"))("axios");

for (const [status, expected] of [
  [400, /HTTP 400 \(Bad Request\)\. Do not retry with the same arguments\./],
  [401, /HTTP 401 \(Unauthorized\)\. Do not retry until EVERART_API_KEY/],
  [403, /HTTP 403 \(Forbidden\)\. Do not retry until EVERART_API_KEY/],
  [404, /HTTP 404 \(Not Found\)\. Do not retry .* check the model ID/],
  [408, /HTTP 408 \(Request Timeout\)\. .* retry later/],
  [429, /HTTP 429 \(Too Many Requests\)\. Wait a moment, then retry/],
  [500, /HTTP 500 \(Internal Server Error\)\. .* retry later/],
  [599, /HTTP 599 \(Unknown status\)\. .* retry later/],
]) {
  test(`describes an upstream ${status}`, () => {
    assert.match(describeUpstreamError({ status, data: null }), expected);
  });
}

test("keeps JSON details and leaves out an HTML page", () => {
  const json = describeUpstreamError({ status: 400, data: { message: "bad size" } });
  assert.match(json, /Details: \{"message":"bad size"\}$/);
  const html = describeUpstreamError({ status: 502, data: "<html>oops</html>" });
  assert.doesNotMatch(html, /html|Details/);
});

test("the SDK reports upstream errors and still returns successes", async (t) => {
  const originalAdapter = axios.defaults.adapter;
  t.after(() => {
    axios.defaults.adapter = originalAdapter;
    axios.interceptors.response.clear();
  });
  let reply;
  axios.defaults.adapter = async (config) => ({ ...reply, headers: {}, config });
  explainUpstreamErrors();
  const { generations } = new EverArt.default("made-up-test-key").v1;

  reply = { status: 429, data: { message: "Too many requests" } };
  await assert.rejects(generations.create("5000", "p", "txt2img"), /HTTP 429/);
  await assert.rejects(generations.fetch("g1"), /HTTP 429/);

  reply = { status: 200, data: { generations: [{ id: "g1" }] } };
  const [generation] = await generations.create("5000", "p", "txt2img");
  assert.equal(generation.id, "g1");
});
