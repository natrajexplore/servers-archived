// Covers dist/tool-result.js and the reply counting in dist/upstream.js
// in-process, and the tool handlers through a server that exits by itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { z } from "zod";
// Redirects `node-fetch` to globalThis.fetch, replaced below per test.
import "./helpers/odd-data-upstream.mjs";

const { OUTPUT_LIMIT_CHARS, limitOutput, parseArgs, upstreamDataError } = await import("../dist/tool-result.js");
const { fetch, withUpstreamDeadline, upstreamReplyChars } = await import("../dist/upstream.js");

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "odd-data-upstream.mjs");

const Schema = z.object({ name: z.string() });
const textResult = (text) => ({ content: [{ type: "text", text }, { type: "image" }] });

function replyWith(body, status = 200) {
  globalThis.fetch = (_input, init = {}) => {
    assert.ok(init.signal === undefined || init.signal instanceof AbortSignal);
    return Promise.resolve(new Response(body, { status, statusText: "S" }));
  };
}

test("parseArgs returns valid arguments and rejects invalid ones", () => {
  assert.deepEqual(parseArgs(Schema, { name: "a" }), { name: "a" });
  assert.throws(() => parseArgs(Schema, {}), /Invalid arguments: name: Required/);
});

test("upstreamDataError is an isError result that does not blame the arguments", () => {
  const result = upstreamDataError(Schema.safeParse({}).error);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /unexpected data: name: Required/);
  assert.doesNotMatch(result.content[0].text, /invalid arguments/i);
});

test("limitOutput keeps short text from a short reply unchanged", () => {
  const short = textResult("hi");
  assert.deepEqual(limitOutput(short, 10), short);
  assert.deepEqual(limitOutput(short), short);
});

test("limitOutput cuts long text with a label", () => {
  const text = limitOutput(textResult("x".repeat(OUTPUT_LIMIT_CHARS + 5)), 0).content[0].text;
  assert.ok(text.length < OUTPUT_LIMIT_CHARS + 200);
  assert.match(text, /truncated: 5 more characters omitted/);
});

test("limitOutput labels short text drawn from a very large reply", () => {
  const text = limitOutput(textResult("{}"), OUTPUT_LIMIT_CHARS + 1).content[0].text;
  assert.match(text, /^\{\}\n\[GitLab sent \d+ characters; output is limited/);
});

test("fetch counts reply characters within a call and keeps status and body", async () => {
  replyWith('{"a":1}');
  const seen = await withUpstreamDeadline(async () => {
    const first = await fetch("http://gitlab.invalid/api/v4/x");
    await fetch("http://gitlab.invalid/api/v4/y");
    return { ok: first.ok, json: await first.json(), chars: upstreamReplyChars() };
  }, 1_000);
  assert.deepEqual(seen, { ok: true, json: { a: 1 }, chars: 14 });
  assert.equal(upstreamReplyChars(), 0);
});

test("fetch outside a call and with an empty reply still answers", async () => {
  replyWith(null, 204);
  const response = await fetch("http://gitlab.invalid/api/v4/x");
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
});

const CALLS = [
  ["create_or_update_file", { project_id: "p", file_path: "f", content: "c", commit_message: "m", branch: "b" }],
  ["search_repositories", { search: "s" }],
  ["create_repository", { name: "n" }],
  ["get_file_contents", { project_id: "p", file_path: "f" }],
  ["push_files", { project_id: "p", branch: "b", files: [], commit_message: "m" }],
  ["create_issue", { project_id: "p", title: "t" }],
  ["create_merge_request", { project_id: "p", title: "t", source_branch: "a", target_branch: "b" }],
  ["fork_repository", { project_id: "p" }],
  ["create_branch", { project_id: "p", branch: "b" }],
  ["create_branch", { project_id: 1 }],
];

test("a server fed missing fields answers every tool, then exits on stdin close", { timeout: 30_000 }, async () => {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: {
      ...process.env,
      GITLAB_PERSONAL_ACCESS_TOKEN: "fake-token-not-real",
      GITLAB_API_URL: "http://gitlab.invalid/api/v4",
      NW_ODD_DATA_MODE: "missing",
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
  CALLS.forEach(([name, args], i) => send({ id: i + 1, method: "tools/call", params: { name, arguments: args } }));
  const lines = () => out.split("\n").filter((l) => l.trim());
  while (lines().length <= CALLS.length) await new Promise((r) => setTimeout(r, 50));
  child.stdin.end();
  await exited;
  const replies = new Map(lines().map((l) => JSON.parse(l)).map((m) => [m.id, m]));
  for (let id = 1; id < CALLS.length; id++) {
    assert.equal(replies.get(id).result.isError, true, `${CALLS[id - 1][0]}: ${JSON.stringify(replies.get(id))}`);
  }
  assert.match(replies.get(CALLS.length).error.message, /Invalid arguments/);
});
