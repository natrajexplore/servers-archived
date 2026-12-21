// The deadline of a tool call, tested in this process with a fake `fetch`.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { withDeadline } from "../dist/common/deadline.js";
import { githubRequest } from "../dist/common/utils.js";
import { createOrUpdateFile } from "../dist/operations/files.js";

const URL_UNDER_TEST = "https://api.github.com/fake";
const LIMIT_MS = 50;

/** Settles only when `signal` aborts, as a request to a hung upstream does. */
const hang = (signal) => new Promise((_, reject) => {
  if (signal.aborted) reject(signal.reason);
  else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
});

function assertTimedOut(result) {
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /timed out: GitHub did not respond within 0\.05 seconds/);
}

describe("withDeadline", () => {
  const realFetch = globalThis.fetch;
  let keepAlive; // the deadline's own timer does not keep the process running

  beforeEach(() => { keepAlive = setInterval(() => {}, 1000); });
  afterEach(() => {
    clearInterval(keepAlive);
    globalThis.fetch = realFetch;
  });

  it("reports a request that is never answered", async () => {
    globalThis.fetch = (_url, { signal }) => hang(signal);
    assertTimedOut(await withDeadline(() => githubRequest(URL_UNDER_TEST), LIMIT_MS));
  });

  it("reports a response whose body never ends", async () => {
    globalThis.fetch = async (_url, { signal }) => new Response(new ReadableStream({
      start(controller) { hang(signal).catch((reason) => controller.error(reason)); },
    }));
    assertTimedOut(await withDeadline(() => githubRequest(URL_UNDER_TEST), LIMIT_MS));
  });

  it("does not start a write after the read before it timed out", async () => {
    const sent = [];
    globalThis.fetch = (_url, { method, signal }) => {
      if (!signal.aborted) sent.push(method);
      return hang(signal);
    };
    assertTimedOut(await withDeadline(
      () => createOrUpdateFile("owner", "repo", "a.txt", "a", "m", "main"),
      LIMIT_MS,
    ));
    assert.deepEqual(sent, ["GET"]);
  });

  it("reports a timeout that the tool wrapped in another error", async () => {
    globalThis.fetch = (_url, { signal }) => hang(signal);
    assertTimedOut(await withDeadline(
      () => githubRequest(URL_UNDER_TEST).catch(() => { throw new Error("wrapped"); }),
      LIMIT_MS,
    ));
  });

  it("returns the result of a call that finishes in time", async () => {
    globalThis.fetch = async () => Response.json({ ok: true });
    assert.deepEqual(await withDeadline(() => githubRequest(URL_UNDER_TEST)), { ok: true });
  });

  it("rethrows an error that is not a timeout", async () => {
    globalThis.fetch = async () => Response.json({ message: "nope" }, { status: 404 });
    await assert.rejects(
      withDeadline(() => githubRequest(URL_UNDER_TEST)),
      { name: "GitHubResourceNotFoundError" },
    );
  });
});
