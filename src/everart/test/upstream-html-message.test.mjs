import { test } from "node:test";
import assert from "node:assert/strict";
import { describeUpstreamError } from "../dist/upstream-error.js";

test("describeUpstreamError hides an HTML gateway page", () => {
  const html =
    'Failed to create generations: "<!DOCTYPE html>\\n<html><body><h1>502 Bad Gateway</h1></body></html>"';
  const text = describeUpstreamError(Object.assign(new Error(html), { status: 502 }));
  assert.doesNotMatch(text, /<!DOCTYPE|<html|<h1/i);
  assert.match(text, /HTTP 502/);
  assert.match(text, /upstream gateway returned an HTML error page/);
});
