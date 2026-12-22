import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { UPSTREAM_TIMEOUT_MS, errorResult, fetchJson } from "../dist/upstream.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");

test("fetchJson passes the signal and parses the body", async () => {
  const original = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, init };
    return { json: async () => ({ ok: true }) };
  };
  try {
    const signal = new AbortController().signal;
    const data = await fetchJson("https://slack.com/api/x", { method: "POST" }, signal);
    assert.deepEqual(data, { ok: true });
    assert.equal(seen.init.signal, signal);
    assert.equal(seen.init.method, "POST");
  } finally {
    globalThis.fetch = original;
  }
});

test("errorResult says a timed-out upstream did not respond", () => {
  const res = errorResult(new DOMException("aborted", "TimeoutError"));
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /did not respond/);
  assert.match(res.content[0].text, new RegExp(`${UPSTREAM_TIMEOUT_MS / 1000} s`));
});

test("errorResult keeps other error messages", () => {
  assert.match(errorResult(new Error("boom")).content[0].text, /boom/);
  assert.match(errorResult("plain").content[0].text, /plain/);
  assert.equal(errorResult("plain").isError, true);
});

const FAKE_FETCH =
  "data:text/javascript," +
  encodeURIComponent(
    "globalThis.fetch = async () => ({ json: async () => ({ ok: true, channel: { id: 'C1' } }) });",
  );

const CALLS = [
  ["slack_list_channels", {}],
  ["slack_post_message", { channel_id: "C1", text: "hi" }],
  ["slack_reply_to_thread", { channel_id: "C1", thread_ts: "1.2", text: "hi" }],
  ["slack_add_reaction", { channel_id: "C1", timestamp: "1.2", reaction: "x" }],
  ["slack_get_channel_history", { channel_id: "C1" }],
  ["slack_get_thread_replies", { channel_id: "C1", thread_ts: "1.2" }],
  ["slack_get_users", {}],
  ["slack_get_user_profile", { user_id: "U1" }],
  ["slack_post_message", {}],
];

function runServer(extraEnv) {
  const env = { ...process.env, SLACK_BOT_TOKEN: "xoxb-fake", SLACK_TEAM_ID: "T0", ...extraEnv };
  const child = spawn(process.execPath, ["--import", FAKE_FETCH, serverPath], { env });
  const lines = [];
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      lines.push(JSON.parse(buf.slice(0, idx)));
      buf = buf.slice(idx + 1);
    }
  });
  child.stderr.resume();
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  send({ id: 0, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  send({ method: "notifications/initialized" });
  CALLS.forEach(([name, args], i) => send({ id: i + 1, method: "tools/call", params: { name, arguments: args } }));
  const done = new Promise((resolve) => {
    const check = setInterval(() => {
      if (lines.length > CALLS.length) {
        clearInterval(check);
        child.stdin.end();
      }
    }, 20);
    child.on("exit", () => { clearInterval(check); resolve(lines); });
  });
  return done;
}

for (const [label, extraEnv] of [["default", {}], ["predefined channels", { SLACK_CHANNEL_IDS: "C1, C2" }]]) {
  test(`every tool answers through the upstream helper (${label})`, { timeout: 20_000 }, async () => {
    const lines = await runServer(extraEnv);
    const byId = new Map(lines.map((m) => [m.id, m]));
    for (let i = 1; i < CALLS.length; i++) {
      assert.notEqual(byId.get(i).result.isError, true, CALLS[i - 1][0]);
    }
    assert.equal(byId.get(CALLS.length).result.isError, true);
  });
}
