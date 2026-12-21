// The retry advice given for each kind of HTTP failure from the Slack API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { assertUpstreamOk } from "../dist/upstream-error.js";

const CASES = [
  { name: "401", status: 401, expected: /HTTP 401.*Do not retry.*token/ },
  { name: "404", status: 404, expected: /HTTP 404.*Do not retry/ },
  { name: "429 with Retry-After", status: 429, headers: { "retry-after": "7" }, expected: /HTTP 429.*retry after 7 seconds/ },
  { name: "429 without Retry-After", status: 429, expected: /HTTP 429.*retry after a short wait/ },
  { name: "500 on a read", status: 500, expected: /HTTP 500.*retry later/ },
  { name: "503 on a write", status: 503, isWrite: true, expected: /HTTP 503.*check before you retry/ },
];

for (const { name, status, headers, isWrite = false, expected } of CASES) {
  test(`explains an upstream ${name}`, () => {
    const response = new Response("{}", { status, headers });
    assert.throws(() => assertUpstreamOk(response, isWrite), { message: expected });
  });
}

test("accepts a successful response", () => {
  assert.doesNotThrow(() => assertUpstreamOk(new Response("{}"), true));
});

test("the server still passes a successful answer through", { timeout: 20_000 }, async (t) => {
  const fakeFetch = `globalThis.fetch = async (url, init) => {
    init.signal.throwIfAborted();
    return new Response('{"ok":true,"ts":"1.2"}');
  };`;
  const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const child = spawn(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(fakeFetch)}`, serverPath],
    {
      env: { ...process.env, SLACK_BOT_TOKEN: "xoxb-fake-test-token", SLACK_TEAM_ID: "T00000000" },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  t.after(() => child.kill());
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));

  const params = { name: "slack_post_message", arguments: { channel_id: "C123", text: "hi" } };
  // Closing stdin lets the server answer and then exit by itself, so its coverage is kept.
  child.stdin.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) + "\n");
  await once(child, "close");

  const { result } = JSON.parse(stdout);
  assert.ok(!result.isError);
  assert.deepEqual(JSON.parse(result.content[0].text), { ok: true, ts: "1.2" });
});
