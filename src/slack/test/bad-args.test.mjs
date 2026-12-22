import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "ok-fetch.mjs");

const CALL_TIMEOUT_MS = 10_000;

// [variant, tool, args, field the error must name]
const CASES = [
  ["wrong_type", "slack_list_channels", { limit: "not-a-number" }, "limit"],
  ["unknown", "slack_list_channels", { nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
  ["missing", "slack_post_message", { text: "nightwright" }, "channel_id"],
  ["wrong_type", "slack_post_message", { channel_id: 12345, text: "nightwright" }, "channel_id"],
  ["unknown", "slack_post_message", { channel_id: "nightwright", text: "nightwright", nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
  ["missing", "slack_reply_to_thread", { thread_ts: "nightwright", text: "nightwright" }, "channel_id"],
  ["wrong_type", "slack_reply_to_thread", { channel_id: 12345, thread_ts: "nightwright", text: "nightwright" }, "channel_id"],
  ["unknown", "slack_reply_to_thread", { channel_id: "nightwright", thread_ts: "nightwright", text: "nightwright", nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
  ["missing", "slack_add_reaction", { timestamp: "nightwright", reaction: "nightwright" }, "channel_id"],
  ["wrong_type", "slack_add_reaction", { channel_id: 12345, timestamp: "nightwright", reaction: "nightwright" }, "channel_id"],
  ["unknown", "slack_add_reaction", { channel_id: "nightwright", timestamp: "nightwright", reaction: "nightwright", nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
  ["missing", "slack_get_channel_history", {}, "channel_id"],
  ["wrong_type", "slack_get_channel_history", { channel_id: 12345 }, "channel_id"],
  ["unknown", "slack_get_channel_history", { channel_id: "nightwright", nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
  ["missing", "slack_get_thread_replies", { thread_ts: "nightwright" }, "channel_id"],
  ["wrong_type", "slack_get_thread_replies", { channel_id: 12345, thread_ts: "nightwright" }, "channel_id"],
  ["unknown", "slack_get_thread_replies", { channel_id: "nightwright", thread_ts: "nightwright", nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
  ["wrong_type", "slack_get_users", { cursor: 12345 }, "cursor"],
  ["unknown", "slack_get_users", { nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
  ["missing", "slack_get_user_profile", {}, "user_id"],
  ["wrong_type", "slack_get_user_profile", { user_id: 12345 }, "user_id"],
  ["unknown", "slack_get_user_profile", { user_id: "nightwright", nw_unknown_argument: "nightwright" }, "nw_unknown_argument"],
];

function startServer() {
  const env = { ...process.env, SLACK_BOT_TOKEN: "xoxb-fake-test-token", SLACK_TEAM_ID: "T0FAKE" };
  delete env.SLACK_CHANNEL_IDS;
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const pending = new Map();
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  let nextId = 0;
  const request = (method, params, timeoutMs = CALL_TIMEOUT_MS) =>
    new Promise((resolve) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ timedOut: true });
      }, timeoutMs);
      pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const notify = (method, params) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  const stop = () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); };
  return { child, request, notify, stop };
}

test("missing, wrong-typed and unknown arguments get an isError result naming the field, and the server stays alive", { timeout: 50_000 }, async () => {
  const server = startServer();
  try {
    const init = await server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "bad-args-test", version: "0.0.0" },
    });
    assert.ok(!init.timedOut && init.result, "server did not initialize");
    server.notify("notifications/initialized");

    const problems = [];
    for (const [variant, name, args, field] of CASES) {
      const label = `${name} (${variant} '${field}')`;
      const res = await server.request("tools/call", { name, arguments: args });
      if (res.timedOut) {
        problems.push(`${label}: no answer within ${CALL_TIMEOUT_MS} ms`);
      } else if (res.error) {
        // A JSON-RPC error is acceptable as long as it names the field.
        if (!String(res.error.message ?? "").includes(field) && !JSON.stringify(res.error.data ?? "").includes(field)) {
          problems.push(`${label}: protocol error does not name the field: ${JSON.stringify(res.error).slice(0, 300)}`);
        }
      } else {
        const result = res.result;
        const text = (result?.content ?? []).map((c) => c.text ?? "").join("\n");
        if (!result || result.isError !== true) {
          problems.push(`${label}: expected an isError result, got success: ${JSON.stringify(text.slice(0, 200))}`);
        } else if (!text.includes(field)) {
          problems.push(`${label}: error does not name the field: ${JSON.stringify(text.slice(0, 200))}`);
        }
      }
      const alive = await server.request("tools/list", {});
      if (alive.timedOut || !Array.isArray(alive.result?.tools)) {
        problems.push(`${label}: server not alive afterwards (tools/list failed)`);
        break;
      }
    }
    assert.deepEqual(problems, []);
  } finally {
    server.stop();
  }
});
