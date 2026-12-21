// checkArguments against a schema shaped like those of the tools.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkArguments } from "../dist/arguments.js";

const POINT = {
  type: "object",
  properties: { latitude: { type: "number" }, longitude: { type: "number" } },
  required: ["latitude", "longitude"],
};
const SCHEMA = {
  type: "object",
  properties: {
    query: { type: "string" },
    center: POINT,
    points: { type: "array", items: POINT },
    mode: { type: "string", enum: ["driving", "walking"] },
  },
  required: ["query"],
};

const ACCEPTED = [
  { query: "coffee" },
  { query: "", points: [] },
  { query: "coffee", center: { latitude: 0, longitude: 0 }, mode: "walking" },
  { query: "coffee", points: [{ latitude: 1, longitude: -1 }] },
];

const REJECTED = [
  [{}, "Missing required argument 'query'"],
  [{ query: null }, "Invalid argument 'query': expected string, got null"],
  [{ query: ["coffee"] }, "Invalid argument 'query': expected string, got array"],
  [{ query: "a", extra: 1 }, "Unknown argument 'extra'"],
  [{ query: "a", constructor: 1 }, "Unknown argument 'constructor'"],
  [{ query: "a", mode: "flying" }, "Invalid argument 'mode': expected one of driving, walking"],
  [{ query: "a", center: [] }, "Invalid argument 'center': expected object, got array"],
  [{ query: "a", center: {} }, "Missing required argument 'center.latitude'"],
  [
    { query: "a", points: [{ latitude: 1, longitude: 1 }, { latitude: 1, longitude: "1" }] },
    "Invalid argument 'points[1].longitude': expected number, got string",
  ],
];

for (const args of ACCEPTED) {
  test(`accepts ${JSON.stringify(args)}`, () => checkArguments(args, SCHEMA));
}

for (const [args, message] of REJECTED) {
  test(`rejects ${JSON.stringify(args)}`, () => {
    assert.throws(() => checkArguments(args, SCHEMA), { message });
  });
}

test("rejects every argument of a schema without properties", () => {
  assert.throws(() => checkArguments({ a: 1 }, { type: "object" }), /'a'/);
});
