// Regression test for ticket slack-odd_data:
// when the Slack API answers with a very large body, every tool must limit its
// output and say that it did, instead of passing the whole body on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "large-fetch.mjs");

const INIT_DEADLINE_MS = 10_000;
const ANSWER_DEADLINE_MS = 30_000;
const OUTPUT_LIMIT_CHARS = 50_000;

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

// Deliberately loose: the wording is the server's choice. None of these words
// occur in the fake upstream's body.
const TRUNCATION_LABEL = /truncat|omitted|shortened|abbreviated|cut (off|short)|too (large|long|big)|limited to|(first|showing) [\d,._ ]+/i;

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
  let stderr = "";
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

function findProblem(res) {
  if (res.timedOut) return `no answer within ${ANSWER_DEADLINE_MS / 1000} s`;
  if (res.error) return `JSON-RPC error: ${JSON.stringify(res.error).slice(0, 300)}`;
  const text = (res.result?.content ?? []).map((c) => c.text ?? "").join("\n");
  // The upstream accepted the request, so a failure would mislead, above all for writes.
  if (res.result?.isError) return `a successful request was reported as an error: ${text.slice(0, 300)}`;
  const problems = [];
  if (text.length > OUTPUT_LIMIT_CHARS) {
    problems.push(`returned ${text.length} characters, over the ${OUTPUT_LIMIT_CHARS} limit`);
  }
  if (!TRUNCATION_LABEL.test(text)) problems.push("does not say that the output was truncated");
  if (!text.includes("item 1")) problems.push("kept none of the upstream data");
  return problems.join("; ");
}

test("every tool limits and labels a very large upstream body", { timeout: 50_000 }, async (t) => {
  const server = startServer();
  t.after(() => server.stop());

  const init = await withDeadline(
    server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "odd-data-test", version: "0.0.0" },
    }),
    INIT_DEADLINE_MS,
  );
  assert.ok(init.result, `server did not initialize; stderr:\n${server.stderr()}`);
  server.notify("notifications/initialized");

  const problems = [];
  await Promise.all(
    CALLS.map(async ([name, args]) => {
      const res = await withDeadline(
        server.request("tools/call", { name, arguments: args }),
        ANSWER_DEADLINE_MS,
      );
      const problem = findProblem(res);
      if (problem) problems.push(`${name}: ${problem}`);
    }),
  );
  assert.equal(problems.length, 0, `tools mishandled a very large upstream body:\n${problems.join("\n")}`);
});
