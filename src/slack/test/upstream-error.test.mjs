// Regression test for slack-upstream_error: an upstream 401/404/429/500 must
// come back as an isError result that says what happened and whether a retry
// makes sense, not as a successful result carrying {"ok":false,...}.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperUrl = pathToFileURL(path.join(here, "helpers", "status-fetch.mjs")).href;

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

function runServer(status) {
  const env = {
    ...process.env,
    SLACK_BOT_TOKEN: "xoxb-fake-token",
    SLACK_TEAM_ID: "T00000000",
    FAKE_UPSTREAM_STATUS: String(status),
  };
  const child = spawn(process.execPath, ["--import", helperUrl, serverPath], {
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
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined) byId.set(msg.id, msg);
      } catch {}
    }
  });
  child.stderr.resume();
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  send({
    id: 0,
    method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } },
  });
  send({ method: "notifications/initialized" });
  CALLS.forEach(([name, args], i) =>
    send({ id: i + 1, method: "tools/call", params: { name, arguments: args } }),
  );

  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(check);
      clearTimeout(deadline);
      try { child.stdin.end(); } catch {}
      child.kill("SIGKILL");
      resolve(byId);
    };
    const check = setInterval(() => {
      if (byId.size > CALLS.length) finish();
    }, 20);
    const deadline = setTimeout(finish, 15_000);
    child.on("exit", finish);
  });
}

const CASES = [
  { status: 401, retry: false },
  { status: 404, retry: false },
  { status: 429, retry: true },
  { status: 500, retry: true },
];

for (const { status, retry } of CASES) {
  test(`upstream ${status} is an isError result with retry guidance`, { timeout: 30_000 }, async () => {
    const byId = await runServer(status);
    CALLS.forEach(([name], i) => {
      const msg = byId.get(i + 1);
      assert.ok(msg, `${name}: no response`);
      assert.ok(msg.result, `${name}: expected a tool result, got ${JSON.stringify(msg)}`);
      const text = (msg.result.content ?? []).map((c) => c.text ?? "").join("\n");
      assert.equal(
        msg.result.isError,
        true,
        `${name} with upstream ${status} must be isError, got success: ${text}`,
      );
      assert.match(text, new RegExp(String(status)), `${name}: should name the upstream status ${status}: ${text}`);
      assert.match(text, /retry|retri/i, `${name}: should say whether a retry makes sense: ${text}`);
      if (!retry) {
        assert.match(
          text,
          /(not|n't|no)\b[^.]{0,40}retr|retr[^.]{0,40}\b(not|won't|will not|no)\b/i,
          `${name}: upstream ${status} should say a retry will not help: ${text}`,
        );
      }
    });
  });
}
