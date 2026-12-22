// Regression test: every tool must give up on an upstream that never answers
// within 30 s and say so in an isError result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "hang-upstream.mjs");

const HANG_LIMIT_MS = 30_000;
const GRACE_MS = 3_000;

const CALLS = [
  ["create_or_update_file", { project_id: "nightwright", file_path: "nightwright", content: "nightwright", commit_message: "nightwright", branch: "nightwright" }],
  ["search_repositories", { search: "nightwright" }],
  ["create_repository", { name: "nightwright" }],
  ["get_file_contents", { project_id: "nightwright", file_path: "nightwright" }],
  ["push_files", { project_id: "nightwright", branch: "nightwright", files: [], commit_message: "nightwright" }],
  ["create_issue", { project_id: "nightwright", title: "nightwright" }],
  ["create_merge_request", { project_id: "nightwright", title: "nightwright", source_branch: "nightwright", target_branch: "nightwright" }],
  ["fork_repository", { project_id: "nightwright" }],
  ["create_branch", { project_id: "nightwright", branch: "nightwright" }],
];

const TIMEOUT_TEXT = /tim(ed|es|e)[\s_-]?out|did not respond|not respond|no response|unresponsive/i;

function startServer() {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      GITLAB_PERSONAL_ACCESS_TOKEN: "fake-token-not-real",
      GITLAB_API_URL: "http://gitlab.invalid/api/v4",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const pending = new Map();
  let buf = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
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
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (c) => { stderr += c; });
  let nextId = 0;
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const request = (method, params, timeoutMs) => {
    const id = nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ timedOut: true });
      }, timeoutMs);
      pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      send({ id, method, params });
    });
  };
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };
  return { child, send, request, stop, stderr: () => stderr };
}

test("all tools answer a hung upstream with an isError timeout result within 30 s", { timeout: 50_000 }, async () => {
  const server = startServer();
  try {
    const init = await server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "upstream-hang-test", version: "0.0.0" },
    }, 10_000);
    assert.ok(!init.timedOut && init.result, `server did not initialize: ${server.stderr()}`);
    server.send({ method: "notifications/initialized" });

    const outcomes = await Promise.all(CALLS.map(async ([name, args]) => {
      const started = Date.now();
      const msg = await server.request("tools/call", { name, arguments: args }, HANG_LIMIT_MS + GRACE_MS);
      return { name, elapsed: Date.now() - started, msg };
    }));

    const failures = [];
    for (const { name, elapsed, msg } of outcomes) {
      if (msg.timedOut) {
        failures.push(`${name}: no answer within ${HANG_LIMIT_MS / 1000} s of a hung upstream`);
        continue;
      }
      if (elapsed > HANG_LIMIT_MS + GRACE_MS) {
        failures.push(`${name}: answered only after ${elapsed} ms`);
        continue;
      }
      if (!msg.result) {
        failures.push(`${name}: expected an isError result, got JSON-RPC error ${JSON.stringify(msg.error)}`);
        continue;
      }
      const text = (msg.result.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
      if (msg.result.isError !== true) {
        failures.push(`${name}: result is not isError: ${text.slice(0, 200)}`);
      } else if (!TIMEOUT_TEXT.test(text)) {
        failures.push(`${name}: isError text does not say the upstream timed out: ${JSON.stringify(text.slice(0, 200))}`);
      }
    }
    assert.deepEqual(failures, [], failures.join("\n"));
  } finally {
    server.stop();
  }
});
