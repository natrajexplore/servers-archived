// In-process checks of the per-call upstream deadline in dist/upstream.js.
import { test } from "node:test";
import assert from "node:assert/strict";
// Installs a never-answering fetch and redirects `node-fetch` to it.
import "./helpers/hang-upstream.mjs";

const { fetch, withUpstreamDeadline, UPSTREAM_TIMEOUT_MS } = await import("../dist/upstream.js");

test("the deadline stays below the client's 30 s", () => {
  assert.ok(UPSTREAM_TIMEOUT_MS < 30_000);
});

test("a hung upstream becomes an isError timeout result", async () => {
  // AbortSignal.timeout does not hold the event loop open; the server's stdin does.
  const keepAlive = setInterval(() => {}, 1_000);
  const result = await withUpstreamDeadline(async () => {
    await fetch("http://gitlab.invalid/api/v4/projects").catch(() => {});
    return fetch("http://gitlab.invalid/api/v4/projects", { method: "POST" });
  }, 50).finally(() => clearInterval(keepAlive));
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /timed out/);
});

test("a call that finishes in time returns its own result", async () => {
  assert.equal(await withUpstreamDeadline(async () => "ok", 1_000), "ok");
});

test("other errors pass through unchanged", async () => {
  await assert.rejects(withUpstreamDeadline(async () => { throw new Error("boom"); }, 1_000), /boom/);
});
