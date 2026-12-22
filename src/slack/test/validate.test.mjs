import { test } from "node:test";
import assert from "node:assert/strict";
import { validateArgs, validateToolArgs } from "../dist/validate.js";

const schema = {
  type: "object",
  properties: { id: { type: "string" }, limit: { type: "number" }, any: {} },
  required: ["id"],
};

test("validateArgs accepts well-formed arguments", () => {
  validateArgs(schema, { id: "C1", limit: 5, any: [1] });
  validateArgs({}, {});
});

test("validateArgs names missing, unknown and wrong-typed fields", () => {
  assert.throws(() => validateArgs(schema, {}), /Missing required argument: id/);
  assert.throws(() => validateArgs(schema, { id: "C1", extra: 1 }), /Unknown argument: extra/);
  assert.throws(() => validateArgs(schema, { id: 1 }), /Argument id must be of type string/);
  assert.throws(() => validateArgs(schema, { id: "C1", limit: "5" }), /Argument limit must be of type number/);
  assert.throws(() => validateArgs(schema, { id: "C1", limit: NaN }), /limit/);
});

test("validateToolArgs validates known tools and skips unknown ones", () => {
  const tools = [{ name: "t", inputSchema: schema }];
  assert.throws(() => validateToolArgs(tools, "t", {}), /id/);
  validateToolArgs(tools, "other", { whatever: 1 });
});
