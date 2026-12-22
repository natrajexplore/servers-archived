// Regression test (ticket gitlab-odd_data): odd upstream data must get a
// sensible answer.
// - Upstream replies with missing fields must come back as a tool result
//   (isError allowed), not as a -32603 protocol error mislabelled
//   "Invalid arguments".
// - Very large upstream replies must be limited and labelled as such.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "odd-data-upstream.mjs");

const CALL_TIMEOUT_MS = 15_000;
const OUTPUT_LIMIT_CHARS = 50_000;
const LABEL_TEXT = /truncat|omitted|too large|too long|limit|cut|shortened|more (characters|chars|items|bytes)/i;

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

function startServer(mode) {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      GITLAB_PERSONAL_ACCESS_TOKEN: "fake-token-not-real",
      GITLAB_API_URL: "http://gitlab.invalid/api/v4",
      NW_ODD_DATA_MODE: mode,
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

async function withServer(mode, fn) {
  const server = startServer(mode);
  try {
    const init = await server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "odd-data-test", version: "0.0.0" },
    }, 10_000);
    assert.ok(!init.timedOut && init.result, `server did not initialize: ${server.stderr()}`);
    server.send({ method: "notifications/initialized" });
    return await fn(server);
  } finally {
    server.stop();
  }
}

const textOf = (result) => (result.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

test("missing upstream fields give a tool result, not a -32603 'Invalid arguments' protocol error", { timeout: 40_000 }, async () => {
  await withServer("missing", async (server) => {
    const failures = [];
    for (const [name, args] of CALLS) {
      const msg = await server.request("tools/call", { name, arguments: args }, CALL_TIMEOUT_MS);
      if (msg.timedOut) { failures.push(`${name}: no answer within ${CALL_TIMEOUT_MS} ms`); continue; }
      if (msg.error) {
        failures.push(`${name}: JSON-RPC error ${msg.error.code}: ${String(msg.error.message).slice(0, 160)}`);
        continue;
      }
      const text = textOf(msg.result);
      if (/invalid arguments/i.test(text)) {
        failures.push(`${name}: upstream data problem mislabelled as invalid arguments: ${text.slice(0, 160)}`);
      }
    }
    assert.deepEqual(failures, [], failures.join("\n"));
  });
});

test("very large upstream bodies are limited and labelled", { timeout: 50_000 }, async () => {
  await withServer("large", async (server) => {
    const failures = [];
    for (const name of ["search_repositories", "create_repository", "fork_repository"]) {
      const args = CALLS.find(([n]) => n === name)[1];
      const msg = await server.request("tools/call", { name, arguments: args }, CALL_TIMEOUT_MS);
      if (msg.timedOut) { failures.push(`${name}: no answer within ${CALL_TIMEOUT_MS} ms`); continue; }
      if (msg.error) {
        failures.push(`${name}: JSON-RPC error ${msg.error.code}: ${String(msg.error.message).slice(0, 160)}`);
        continue;
      }
      const text = textOf(msg.result);
      if (text.length > OUTPUT_LIMIT_CHARS) {
        failures.push(`${name}: returned ${text.length} chars, over the ${OUTPUT_LIMIT_CHARS} limit`);
      } else if (!LABEL_TEXT.test(text)) {
        failures.push(`${name}: large reply was cut without saying so`);
      }
    }
    assert.deepEqual(failures, [], failures.join("\n"));
  });
});
