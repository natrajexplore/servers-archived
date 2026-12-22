// Regression test for gitlab-bad_args: a tool call carrying an argument the
// tool's input schema does not declare (the schemas say
// additionalProperties: false) must be refused with an error that names the
// unknown argument, before anything is sent upstream, and the server must
// still answer the next request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "counting-upstream.mjs");

const UNKNOWN = "nw_unknown_argument";
const s = "nightwright";

// Valid arguments for each tool, taken from the probe's recording.
const VALID_ARGS = {
  create_or_update_file: { project_id: s, file_path: s, content: s, commit_message: s, branch: s },
  search_repositories: { search: s },
  create_repository: { name: s },
  get_file_contents: { project_id: s, file_path: s },
  push_files: { project_id: s, branch: s, files: [], commit_message: s },
  create_issue: { project_id: s, title: s },
  create_merge_request: { project_id: s, title: s, source_branch: s, target_branch: s },
  fork_repository: { project_id: s },
  create_branch: { project_id: s, branch: s },
};

function startServer() {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      GITLAB_PERSONAL_ACCESS_TOKEN: "fake-token-not-real",
      GITLAB_API_URL: "http://gitlab.invalid/api/v4",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  const waiters = new Map();
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    out += chunk;
    let nl;
    while ((nl = out.indexOf("\n")) >= 0) {
      const line = out.slice(0, nl).trim();
      out = out.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      const w = waiters.get(msg.id);
      if (w) { waiters.delete(msg.id); w(msg); }
    }
  });
  child.stderr.on("data", (chunk) => { err += chunk; });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  let nextId = 0;
  const request = (method, params, timeoutMs = 10_000) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(id);
        reject(new Error(`no reply to ${method} within ${timeoutMs} ms`));
      }, timeoutMs);
      waiters.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  };
  const notify = (method, params) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) }) + "\n");
  const upstreamCalls = () => (err.match(/^NW_UPSTREAM_CALL /gm) || []).length;
  const stop = async () => {
    try { child.stdin.end(); } catch {}
    const timer = setTimeout(() => child.kill("SIGKILL"), 3_000);
    await exited;
    clearTimeout(timer);
  };
  return { child, request, notify, upstreamCalls, stop };
}

test("unknown arguments are refused with an error naming them, before any upstream call", { timeout: 50_000 }, async () => {
  const server = startServer();
  const failures = [];
  try {
    const init = await server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "unknown-args-test", version: "0" },
    });
    assert.ok(init.result, "server did not initialize");
    server.notify("notifications/initialized");

    for (const [tool, valid] of Object.entries(VALID_ARGS)) {
      const before = server.upstreamCalls();
      const reply = await server.request("tools/call", {
        name: tool,
        arguments: { ...valid, [UNKNOWN]: s },
      });
      const calls = server.upstreamCalls() - before;
      let text;
      let refused;
      if (reply.error) {
        refused = true;
        text = String(reply.error.message);
      } else {
        refused = reply.result?.isError === true;
        text = (reply.result?.content || []).map((c) => c.text || "").join("\n");
      }
      if (!refused || !text.includes(UNKNOWN)) {
        failures.push(`${tool}: unknown argument '${UNKNOWN}' was not refused by name ` +
          `(${refused ? "error" : "success"}: ${JSON.stringify(text.slice(0, 120))})`);
      } else if (calls > 0) {
        failures.push(`${tool}: made ${calls} upstream call(s) before refusing '${UNKNOWN}'`);
      }

      // The server must still be alive for the next call.
      const live = await server.request("tools/list", {});
      assert.ok(Array.isArray(live.result?.tools), `server stopped answering after ${tool}`);
    }
  } finally {
    await server.stop();
  }
  assert.deepEqual(failures, []);
});
