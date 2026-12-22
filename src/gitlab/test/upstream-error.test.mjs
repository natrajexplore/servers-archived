// Regression test: an upstream 401, 404, 429 or 500 must come back as an
// isError tool result that says what happened and whether retrying makes
// sense, not as a JSON-RPC protocol error (-32603).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "status-upstream.mjs");

const CALL_TIMEOUT_MS = 10_000;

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

const CASES = [
  { status: 401, what: /401|unauthori[sz]ed|authenticat|token/i },
  { status: 404, what: /404|not found/i },
  { status: 429, what: /429|too many requests|rate.?limit/i },
  { status: 500, what: /500|internal server error|server error/i },
];

const RETRY_HINT = /retr(y|ies|ying|iable)|try again/i;

function startServer(status) {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      GITLAB_PERSONAL_ACCESS_TOKEN: "fake-token-not-real",
      GITLAB_API_URL: "http://gitlab.invalid/api/v4",
      NW_UPSTREAM_STATUS: String(status),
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
  child.stdin.on("error", () => {});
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
  return { send, request, stop, stderr: () => stderr };
}

for (const { status, what } of CASES) {
  test(`upstream ${status} gives an isError result saying what happened and whether to retry`, { timeout: 40_000 }, async () => {
    const server = startServer(status);
    try {
      const init = await server.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "upstream-error-test", version: "0.0.0" },
      }, CALL_TIMEOUT_MS);
      assert.ok(!init.timedOut && init.result, `server did not initialize: ${server.stderr()}`);
      server.send({ method: "notifications/initialized" });

      const failures = [];
      for (const [name, args] of CALLS) {
        const msg = await server.request("tools/call", { name, arguments: args }, CALL_TIMEOUT_MS);
        if (msg.timedOut) {
          failures.push(`${name}: no answer within ${CALL_TIMEOUT_MS} ms`);
          continue;
        }
        if (!msg.result) {
          failures.push(`${name}: expected an isError result, got JSON-RPC error ${JSON.stringify(msg.error)}`);
          continue;
        }
        const text = (msg.result.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
        if (msg.result.isError !== true) {
          failures.push(`${name}: result is not isError: ${JSON.stringify(text.slice(0, 200))}`);
        } else if (!what.test(text)) {
          failures.push(`${name}: isError text does not say the upstream answered ${status}: ${JSON.stringify(text.slice(0, 200))}`);
        } else if (!RETRY_HINT.test(text)) {
          failures.push(`${name}: isError text gives no hint whether a retry makes sense: ${JSON.stringify(text.slice(0, 200))}`);
        }
      }
      assert.deepEqual(failures, [], failures.join("\n"));
    } finally {
      server.stop();
    }
  });
}
