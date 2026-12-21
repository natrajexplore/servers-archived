// Regression test for ticket slack-bad_args:
// every tool must answer missing, wrong-typed and unknown arguments with an
// error that names the field, without calling Slack, and stay alive for the
// next call. Valid arguments must keep working.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "ok-fetch.mjs");

const INIT_DEADLINE_MS = 15_000;
const ANSWER_DEADLINE_MS = 5_000;
const UNKNOWN_FIELD = "nw_unknown_argument";

// `valid` sets every argument the tool declares; `required` names the mandatory ones.
const TOOLS = [
  { name: "slack_list_channels", valid: { limit: 5, cursor: "abc" }, required: [] },
  { name: "slack_post_message", valid: { channel_id: "C123", text: "hi" }, required: ["channel_id", "text"] },
  {
    name: "slack_reply_to_thread",
    valid: { channel_id: "C123", thread_ts: "1234567890.123456", text: "hi" },
    required: ["channel_id", "thread_ts", "text"],
  },
  {
    name: "slack_add_reaction",
    valid: { channel_id: "C123", timestamp: "1234567890.123456", reaction: "thumbsup" },
    required: ["channel_id", "timestamp", "reaction"],
  },
  { name: "slack_get_channel_history", valid: { channel_id: "C123", limit: 5 }, required: ["channel_id"] },
  {
    name: "slack_get_thread_replies",
    valid: { channel_id: "C123", thread_ts: "1234567890.123456" },
    required: ["channel_id", "thread_ts"],
  },
  { name: "slack_get_users", valid: { cursor: "abc", limit: 5 }, required: [] },
  { name: "slack_get_user_profile", valid: { user_id: "U123" }, required: ["user_id"] },
];

function badCalls({ valid, required }) {
  const calls = [];
  for (const field of required) {
    const args = { ...valid };
    delete args[field];
    calls.push({ variant: "missing", field, args });
  }
  for (const field of Object.keys(valid)) {
    const wrong = typeof valid[field] === "number" ? "not-a-number" : 12345;
    calls.push({ variant: "wrong-typed", field, args: { ...valid, [field]: wrong } });
  }
  calls.push({ variant: "unknown", field: UNKNOWN_FIELD, args: { ...valid, [UNKNOWN_FIELD]: "nightwright" } });
  return calls;
}

function startServer() {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      SLACK_BOT_TOKEN: "xoxb-fake-test-token",
      SLACK_TEAM_ID: "T00000000",
      SLACK_CHANNEL_IDS: "", // use conversations.list whatever the caller's environment
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  // "close" comes after the output streams have been read to the end.
  const closed = new Promise((resolve) => child.once("close", resolve));
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d) => (stderr += d));
  child.stdin.on("error", () => {}); // a dead server shows up as a missed deadline
  const pending = new Map();
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let nextId = 0;
  const request = (method, params, deadlineMs = ANSWER_DEADLINE_MS) => {
    const id = nextId++;
    const p = new Promise((resolve) => pending.set(id, resolve));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return withDeadline(p, deadlineMs);
  };
  const notify = (method, params) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    return closed;
  };
  return { request, notify, stop, stderr: () => stderr };
}

function withDeadline(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// An isError result and a JSON-RPC error are both clear errors to a client.
function findProblem(field, res) {
  if (res.timedOut) return `no answer within ${ANSWER_DEADLINE_MS / 1000} s`;
  let text;
  if (res.error) {
    text = `${res.error.message} ${JSON.stringify(res.error.data ?? "")}`;
  } else if (res.result?.isError === true) {
    text = (res.result.content ?? []).map((c) => c.text ?? "").join("\n");
  } else {
    return `returned as a success: ${JSON.stringify(res.result)}`;
  }
  if (!new RegExp(`\\b${field}\\b`).test(text)) return `error does not name the field: ${text}`;
  return undefined;
}

describe("bad arguments", { concurrency: true }, () => {
  for (const tool of TOOLS) {
    test(`${tool.name} rejects missing, wrong-typed and unknown arguments`, { timeout: 50_000 }, async (t) => {
      const server = startServer();
      t.after(() => server.stop());

      const init = await server.request(
        "initialize",
        {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "bad-args-test", version: "0.0.0" },
        },
        INIT_DEADLINE_MS,
      );
      assert.ok(init.result, `server did not initialize; stderr:\n${server.stderr()}`);
      server.notify("notifications/initialized");

      const problems = [];
      for (const { variant, field, args } of badCalls(tool)) {
        const res = await server.request("tools/call", { name: tool.name, arguments: args });
        const problem = findProblem(field, res);
        if (problem) problems.push(`${variant} argument '${field}': ${problem}`);

        const alive = await server.request("tools/list", {});
        if (!alive.result) {
          problems.push(`server did not answer the call after ${variant} argument '${field}'`);
          break;
        }
      }

      // Valid arguments still get through, so refusing everything is no fix.
      const good = await server.request("tools/call", { name: tool.name, arguments: tool.valid });
      if (!good.result || good.result.isError) {
        problems.push(`valid arguments were not accepted: ${JSON.stringify(good)}`);
      }

      await server.stop();
      const upstream = server.stderr().split("\n").filter((l) => l.startsWith("[ok-fetch] "));
      if (upstream.length !== 1) {
        problems.push(
          `expected 1 upstream request (the valid call), saw ${upstream.length}:\n  ${upstream.join("\n  ")}`,
        );
      }
      assert.equal(problems.length, 0, `${tool.name} mishandled bad arguments:\n${problems.join("\n")}`);
    });
  }
});
