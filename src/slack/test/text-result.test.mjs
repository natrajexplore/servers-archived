import { test } from "node:test";
import assert from "node:assert/strict";
import { OUTPUT_LIMIT_CHARS, textResult } from "../dist/upstream.js";

test("textResult passes small responses through unchanged", () => {
  assert.deepEqual(textResult({ ok: true }), {
    content: [{ type: "text", text: '{"ok":true}' }],
  });
  assert.equal(textResult(undefined).content[0].text, "null");
});

test("textResult truncates and labels large responses", () => {
  const big = { data: "x".repeat(OUTPUT_LIMIT_CHARS * 2) };
  const text = textResult(big).content[0].text;
  assert.ok(text.length < 50_000);
  assert.match(text, /truncated/);
  assert.ok(text.startsWith('{"data":"xxx'));
});
