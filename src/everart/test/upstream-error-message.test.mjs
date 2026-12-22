import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  describeUpstreamError,
  keepUpstreamStatus,
} from "../dist/upstream-error.js";

const require = createRequire(import.meta.url);

test("keepUpstreamStatus makes the SDK's errors keep their status", () => {
  keepUpstreamStatus();
  const { EverArtError } = require("everart/dist/util.js");
  const error = new EverArtError(429, "Failed", { message: "slow down" });
  assert.equal(error.status, 429);
  assert.ok(error instanceof Error);
  assert.match(error.message, /slow down/);
});

test("keepUpstreamStatus wraps a given error class", () => {
  class Base extends Error {}
  const util = { EverArtError: Base };
  keepUpstreamStatus(util);
  const error = new util.EverArtError(500, "boom");
  assert.equal(error.status, 500);
  assert.ok(error instanceof Base);
});

const withStatus = (status) =>
  Object.assign(new Error(`Failed: {"code":${status}}`), { status });

test("describeUpstreamError names the status and the retry advice", () => {
  const cases = [
    [401, /401.*will not help/],
    [403, /403.*will not help/],
    [404, /404.*will not help/],
    [429, /429.*retry/],
    [500, /500.*retry in a moment/],
    [503, /503.*retry in a moment/],
    [400, /400.*will not help/],
  ];
  for (const [status, pattern] of cases) {
    const text = describeUpstreamError(withStatus(status));
    assert.match(text, pattern);
    assert.match(text, new RegExp(`Details: Failed: \\{"code":${status}\\}`));
  }
});

test("describeUpstreamError keeps other errors as they are", () => {
  assert.equal(describeUpstreamError(new Error("No image URL")), "No image URL");
  assert.equal(describeUpstreamError("oops"), "Unknown error");
  assert.equal(describeUpstreamError(null), "Unknown error");
});
