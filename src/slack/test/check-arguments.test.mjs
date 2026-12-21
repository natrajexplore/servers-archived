// How arguments are checked against a tool's input schema.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { assertValidArguments } from "../dist/check-arguments.js";

const historyTool = {
  name: "history",
  inputSchema: {
    type: "object",
    properties: { channel_id: { type: "string" }, limit: { type: "number" } },
    required: ["channel_id"],
  },
};
const listTool = {
  name: "list",
  inputSchema: { type: "object", properties: { limit: { type: "number" } } },
};

const REJECTED = [
  { name: "a missing argument", args: {}, message: "Missing required argument: channel_id" },
  { name: "an empty required argument", args: { channel_id: "" }, message: "Missing required argument: channel_id" },
  { name: "a wrong-typed argument", args: { channel_id: "C1", limit: "5" }, message: "Invalid argument: limit must be a number" },
  { name: "null", args: { channel_id: null }, message: "Invalid argument: channel_id must be a string" },
  { name: "an array", args: { channel_id: ["C1"] }, message: "Invalid argument: channel_id must be a string" },
  { name: "a name inherited from Object", args: { channel_id: "C1", toString: "x" }, message: "Unknown argument: toString" },
  {
    name: "a misspelt argument",
    args: { channel: "C1" },
    message: "Missing required argument: channel_id; Unknown argument: channel",
  },
];

for (const { name, args, message } of REJECTED) {
  test(`rejects ${name}`, () => {
    assert.throws(() => assertValidArguments(historyTool, args), { message });
  });
}

test("accepts valid arguments, with or without the optional ones", () => {
  assert.doesNotThrow(() => assertValidArguments(historyTool, { channel_id: "C1" }));
  assert.doesNotThrow(() => assertValidArguments(historyTool, { channel_id: "C1", limit: 5 }));
  assert.doesNotThrow(() => assertValidArguments(listTool, {}));
});

const SERVER_CASES = [
  { params: { name: "slack_get_user_profile" }, message: "Missing required argument: user_id" },
  { params: { name: "slack_list_channels" }, message: "No arguments provided" },
  { params: { name: "no_such_tool", arguments: {} }, message: "Unknown tool: no_such_tool" },
];

for (const { params, message } of SERVER_CASES) {
  test(`the server answers ${JSON.stringify(params)} with an error`, { timeout: 20_000 }, async (t) => {
    const helper = new URL("./helpers/ok-fetch.mjs", import.meta.url).href;
    const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
    const child = spawn(process.execPath, ["--import", helper, serverPath], {
      env: { ...process.env, SLACK_BOT_TOKEN: "xoxb-fake-test-token", SLACK_TEAM_ID: "T00000000" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    t.after(() => child.kill());
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));

    // Closing stdin lets the server answer and then exit by itself, so its coverage is kept.
    child.stdin.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) + "\n");
    await once(child, "close");

    const { result } = JSON.parse(stdout);
    assert.equal(result.isError, true);
    assert.deepEqual(JSON.parse(result.content[0].text), { error: message });
  });
}
