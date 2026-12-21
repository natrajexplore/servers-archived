// Regression test for ticket slack-upstream_hang:
// when the Slack API never answers, every tool must give up within 30 s
// and report the failure as an MCP result with isError: true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "hang-fetch.mjs");

const ANSWER_DEADLINE_MS = 40_000; // healthy: <= 30 s plus some slack

const CALLS = [
  ["slack_list_channels", {}],
  ["slack_post_message", { channel_id: "C123", text: "hi" }],
  ["slack_reply_to_thread", { channel_id: "C123", thread_ts: "1234567890.123456", text: "hi" }],
  ["slack_add_reaction", { channel_id: "C123", timestamp: "1234567890.123456", reaction: "thumbsup" }],
  ["slack_get_channel_history", { channel_id: "C123" }],
  ["slack_get_thread_replies", { channel_id: "C123", thread_ts: "1234567890.123456" }],
  ["slack_get_users", {}],
  ["slack_get_user_profile", { user_id: "U123" }],
];

function startServer() {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      SLACK_BOT_TOKEN: "xoxb-fake-test-token",
      SLACK_TEAM_ID: "T00000000",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const pending = new Map();
  let buf = "";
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
  const request = (method, params) => {
    const id = nextId++;
    const p = new Promise((resolve) => pending.set(id, resolve));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return p;
  };
  const notify = (method, params) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };
  return { child, request, notify, stop, stderr: () => stderr };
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

test("every tool returns an isError result within 30 s when the Slack API hangs", { timeout: 55_000 }, async (t) => {
  const server = startServer();
  t.after(() => server.stop());

  const init = await withDeadline(
    server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "upstream-hang-test", version: "0.0.0" },
    }),
    10_000,
  );
  assert.ok(!init.timedOut && init.result, `server did not initialize; stderr:\n${server.stderr()}`);
  server.notify("notifications/initialized");

  // Fire all calls at once so the whole test fits within one deadline.
  const started = Date.now();
  const outcomes = await Promise.all(
    CALLS.map(async ([name, args]) => {
      const res = await withDeadline(
        server.request("tools/call", { name, arguments: args }),
        ANSWER_DEADLINE_MS,
      );
      return { name, res, elapsed: Date.now() - started };
    }),
  );

  const problems = [];
  for (const { name, res, elapsed } of outcomes) {
    if (res.timedOut) {
      problems.push(`${name}: no answer within ${ANSWER_DEADLINE_MS / 1000} s of a hung upstream`);
    } else if (res.error) {
      problems.push(`${name}: JSON-RPC error instead of an isError result: ${JSON.stringify(res.error)}`);
    } else if (res.result?.isError !== true) {
      problems.push(`${name}: answered after ${elapsed} ms without isError: ${JSON.stringify(res.result)}`);
    }
  }
  assert.deepEqual(problems, [], `tools mishandled a hung upstream:\n${problems.join("\n")}`);
});
