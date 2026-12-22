import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "hang-fetch.mjs");

const HANG_LIMIT_MS = 30_000;
const GRACE_MS = 5_000;

const CALLS = [
  ["slack_list_channels", {}],
  ["slack_post_message", { channel_id: "C1", text: "hi" }],
  ["slack_reply_to_thread", { channel_id: "C1", thread_ts: "1234567890.123456", text: "hi" }],
  ["slack_add_reaction", { channel_id: "C1", timestamp: "1234567890.123456", reaction: "thumbsup" }],
  ["slack_get_channel_history", { channel_id: "C1" }],
  ["slack_get_thread_replies", { channel_id: "C1", thread_ts: "1234567890.123456" }],
  ["slack_get_users", {}],
  ["slack_get_user_profile", { user_id: "U1" }],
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
  let nextId = 0;
  const request = (method, params, timeoutMs) =>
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

async function callWithHungUpstream(name, args) {
  const server = startServer();
  try {
    const init = await server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "upstream-hang-test", version: "0.0.0" },
    }, 10_000);
    assert.ok(!init.timedOut && init.result, `${name}: server did not initialize`);
    server.notify("notifications/initialized");
    const started = Date.now();
    const res = await server.request("tools/call", { name, arguments: args }, HANG_LIMIT_MS + GRACE_MS);
    return { name, res, elapsed: Date.now() - started };
  } finally {
    server.stop();
  }
}

test("every tool gives up on a hung upstream within 30 s with an isError timeout result", { timeout: 55_000 }, async () => {
  const outcomes = await Promise.all(CALLS.map(([n, a]) => callWithHungUpstream(n, a)));
  const problems = [];
  for (const { name, res, elapsed } of outcomes) {
    if (res.timedOut) {
      problems.push(`${name}: no answer within ${HANG_LIMIT_MS + GRACE_MS} ms of a hung upstream`);
      continue;
    }
    if (elapsed > HANG_LIMIT_MS + GRACE_MS) {
      problems.push(`${name}: answered only after ${elapsed} ms`);
      continue;
    }
    const result = res.result;
    const text = (result?.content ?? []).map((c) => c.text ?? "").join("\n");
    if (!result || result.isError !== true) {
      problems.push(`${name}: expected an isError result, got ${JSON.stringify(res).slice(0, 300)}`);
    } else if (!/time[sd]?\s*out|timeout|did not respond|not respond|no response|unresponsive/i.test(text)) {
      problems.push(`${name}: isError text does not say the upstream timed out: ${JSON.stringify(text.slice(0, 300))}`);
    }
  }
  assert.deepEqual(problems, []);
});
