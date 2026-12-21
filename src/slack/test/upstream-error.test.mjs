// Regression test for ticket slack-upstream_error:
// when the Slack API answers with an HTTP failure, every tool must return an
// MCP result with isError: true that says what happened and whether a retry
// makes sense, instead of passing the failure off as a success.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "status-fetch.mjs");

const INIT_DEADLINE_MS = 10_000;
const ANSWER_DEADLINE_MS = 30_000;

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

// Deliberately loose: the wording is the server's choice, the information is not.
const WHAT_HAPPENED = {
  401: /401|unauthori[sz]ed|authenticat|token|credential/i,
  404: /404|not[ _]found/i,
  429: /429|rate[ _-]?limit|too many requests/i,
  500: /500|internal[ _](server[ _])?error|server error/i,
};
const RETRY_ADVICE = /\bretry|\bretri|\btry(ing)?\b.*\bagain\b/i;

function startServer(status) {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      SLACK_BOT_TOKEN: "xoxb-fake-test-token",
      SLACK_TEAM_ID: "T00000000",
      SLACK_CHANNEL_IDS: "", // use conversations.list whatever the caller's environment
      FAKE_UPSTREAM_STATUS: String(status),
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

function findProblem(status, res) {
  if (res.timedOut) return `no answer within ${ANSWER_DEADLINE_MS / 1000} s`;
  if (res.error) return `JSON-RPC error instead of an isError result: ${JSON.stringify(res.error)}`;
  if (res.result?.isError !== true) return `returned as a success: ${JSON.stringify(res.result)}`;
  const text = (res.result.content ?? []).map((c) => c.text ?? "").join("\n");
  if (!WHAT_HAPPENED[status].test(text)) return `error does not say what happened: ${text}`;
  if (!RETRY_ADVICE.test(text)) return `error does not say whether to retry: ${text}`;
  return undefined;
}

// Concurrent, so that the whole file also stays within one test's time limit.
describe("upstream HTTP failures", { concurrency: true }, () => {
  for (const status of [401, 404, 429, 500]) {
    test(`every tool reports an upstream ${status} as an isError result with retry advice`, { timeout: 50_000 }, async (t) => {
      const server = startServer(status);
      t.after(() => server.stop());

      const init = await withDeadline(
        server.request("initialize", {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "upstream-error-test", version: "0.0.0" },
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
          const problem = findProblem(status, res);
          if (problem) problems.push(`${name}: ${problem}`);
        }),
      );
      assert.equal(problems.length, 0, `tools mishandled an upstream ${status}:\n${problems.join("\n")}`);
    });
  }
});
