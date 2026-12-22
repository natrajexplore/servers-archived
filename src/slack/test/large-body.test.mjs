// Regression test (slack-odd_data): very large upstream bodies must not be
// passed through whole. Tool output must stay within 50000 characters and
// say that it was truncated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const fakeFetch = pathToFileURL(path.join(here, "helpers", "large-fetch.mjs")).href;

const OUTPUT_LIMIT = 50_000;

const CALLS = [
  ["slack_list_channels", {}],
  ["slack_post_message", { channel_id: "C1", text: "hi" }],
  ["slack_reply_to_thread", { channel_id: "C1", thread_ts: "1.2", text: "hi" }],
  ["slack_add_reaction", { channel_id: "C1", timestamp: "1.2", reaction: "x" }],
  ["slack_get_channel_history", { channel_id: "C1" }],
  ["slack_get_thread_replies", { channel_id: "C1", thread_ts: "1.2" }],
  ["slack_get_users", {}],
  ["slack_get_user_profile", { user_id: "U1" }],
];

function runServer() {
  const env = { ...process.env, SLACK_BOT_TOKEN: "xoxb-fake", SLACK_TEAM_ID: "T0" };
  const child = spawn(process.execPath, ["--import", fakeFetch, serverPath], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const byId = new Map();
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined) byId.set(msg.id, msg);
      } catch {}
    }
  });
  child.stderr.resume();
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  send({ id: 0, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  send({ method: "notifications/initialized" });
  CALLS.forEach(([name, args], i) => send({ id: i + 1, method: "tools/call", params: { name, arguments: args } }));

  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(check);
      clearTimeout(deadline);
      child.kill("SIGKILL");
      resolve(byId);
    };
    const check = setInterval(() => {
      if (CALLS.every((_, i) => byId.has(i + 1))) finish();
    }, 20);
    const deadline = setTimeout(finish, 40_000);
    child.on("exit", finish);
  });
}

test("very large upstream bodies are limited and labelled", { timeout: 50_000 }, async () => {
  const byId = await runServer();
  const problems = [];
  CALLS.forEach(([name], i) => {
    const msg = byId.get(i + 1);
    if (!msg) return problems.push(`${name}: no response`);
    const text = (msg.result?.content ?? []).map((c) => c.text ?? "").join("");
    if (text.length > OUTPUT_LIMIT) {
      problems.push(`${name} returned ${text.length} characters, over the ${OUTPUT_LIMIT} limit`);
    } else if (msg.result && msg.result.isError !== true && !/truncat|omitted|more items|too large|limit/i.test(text)) {
      problems.push(`${name}: large output not labelled as truncated`);
    }
  });
  assert.deepEqual(problems, []);
});
