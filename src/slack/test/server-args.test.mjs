import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "ok-fetch.mjs");

// Sends all messages, closes stdin and lets the server exit by itself.
function runSession(messages) {
  const env = { ...process.env, SLACK_BOT_TOKEN: "xoxb-fake-test-token", SLACK_TEAM_ID: "T0FAKE" };
  delete env.SLACK_CHANNEL_IDS;
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { out += chunk; });
  const replies = new Map();
  const expected = messages.filter((m) => m.id !== undefined).length;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("server did not exit")); }, 20_000);
    child.stdout.on("data", () => {
      for (const line of out.split("\n")) {
        try { const msg = JSON.parse(line); replies.set(msg.id, msg); } catch {}
      }
      if (replies.size >= expected) child.stdin.end();
    });
    child.on("exit", () => { clearTimeout(timer); resolve(replies); });
    for (const m of messages) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  });
}

test("server lists tools and rejects bad arguments, then exits cleanly", { timeout: 30_000 }, async () => {
  const replies = await runSession([
    { id: 0, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } },
    { method: "notifications/initialized" },
    { id: 1, method: "tools/list", params: {} },
    { id: 2, method: "tools/call", params: { name: "slack_get_users", arguments: { limit: "x" } } },
    { id: 3, method: "tools/call", params: { name: "slack_get_users", arguments: { limit: 5 } } },
  ]);
  assert.equal(replies.get(1).result.tools.length, 8);
  assert.equal(replies.get(2).result.isError, true);
  assert.match(replies.get(2).result.content[0].text, /limit/);
  assert.equal(replies.get(3).result.isError, undefined);
});
