import { test } from "node:test";
import assert from "node:assert/strict";
import { firstGenerationId } from "../dist/generation-id.js";

test("firstGenerationId returns the first generation's id", () => {
  assert.equal(firstGenerationId([{ id: "42" }, { id: "43" }]), "42");
});

test("firstGenerationId rejects empty, missing and malformed lists clearly", () => {
  for (const value of [[], undefined, null, {}, [{}], [null]]) {
    assert.throws(() => firstGenerationId(value), /returned no generations/);
  }
});
