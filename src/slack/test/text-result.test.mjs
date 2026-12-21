// How Slack's answer is limited and labelled in a tool result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { textResult } from "../dist/text-result.js";

const MAX_JSON_CHARS = 49_000;
const textOf = (response) => textResult(response).content[0].text;

test("passes a small answer on unchanged", () => {
  const response = { ok: true, channels: [] };
  assert.deepEqual(textResult(response), {
    content: [{ type: "text", text: JSON.stringify(response) }],
  });
});

test("cuts only answers over the limit", () => {
  const longest = "x".repeat(MAX_JSON_CHARS - 2); // the quotes count too
  assert.equal(textOf(longest), JSON.stringify(longest));

  const [kept, label] = textOf(`${longest}x`).split("\n");
  assert.equal(kept, `"${longest}x`);
  assert.match(label, /^\[Truncated: showing the first 49000 of 49001 characters/);
});

test("does not cut an emoji in half", () => {
  const text = textOf(`${"x".repeat(MAX_JSON_CHARS - 2)}\u{1F600}`);
  assert.doesNotMatch(text, /\p{Surrogate}/u);
  assert.match(text, /showing the first 48999 of 49002 characters/);
});
