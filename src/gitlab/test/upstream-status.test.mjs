// Covers the upstream status handling in dist/tool-result.js in-process, and
// the tool handler through a server that exits by itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { checkResponse, upstreamStatusError, UpstreamStatusError } = await import("../dist/tool-result.js");

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "status-upstream.mjs");

const reply = (status, statusText, retryAfter) =>
  new Response(null, { status, statusText, headers: retryAfter ? { "Retry-After": retryAfter } : {} });

const textFor = (status, statusText, retryAfter) => {
  try {
    checkResponse(reply(status, statusText, retryAfter));
  } catch (error) {
    assert.ok(error instanceof UpstreamStatusError);
    const result = upstreamStatusError(error);
    assert.equal(result.isError, true);
    return result.content[0].text;
  }
  return null;
};

test("checkResponse lets a success status through", () => {
  assert.equal(textFor(200, "OK"), null);
});

test("client errors say that retrying will not help", () => {
  assert.equal(textFor(404, "Not Found"), "GitLab API error: 404 Not Found. Retrying will not help until the request or credentials change.");
  assert.match(textFor(401, ""), /^GitLab API error: 401\. Retrying will not help/);
});

test("rate limits, timeouts and server errors say a retry may succeed", () => {
  assert.match(textFor(429, "Too Many Requests", "30"), /429 Too Many Requests\. Retry after 30 s\.$/);
  assert.match(textFor(408, "Request Timeout"), /Retrying later may succeed\.$/);
  assert.match(textFor(503, "Service Unavailable"), /Retrying later may succeed\.$/);
});

test("a server answers an upstream 429 with an isError result, then exits on stdin close", { timeout: 30_000 }, async () => {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      GITLAB_PERSONAL_ACCESS_TOKEN: "fake-token-not-real",
      GITLAB_API_URL: "http://gitlab.invalid/api/v4",
      NW_UPSTREAM_STATUS: "429",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (c) => { out += c; });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  send({ id: 0, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  send({ method: "notifications/initialized" });
  send({ id: 1, method: "tools/call", params: { name: "fork_repository", arguments: { project_id: "p" } } });
  const lines = () => out.split("\n").filter((l) => l.trim());
  while (lines().length < 2) await new Promise((r) => setTimeout(r, 50));
  child.stdin.end();
  await exited;
  const reply1 = lines().map((l) => JSON.parse(l)).find((m) => m.id === 1);
  assert.equal(reply1.result.isError, true);
  assert.match(reply1.result.content[0].text, /429 Too Many Requests\. Retry after 30 s\./);
});
