// Failed requests, with and without a message from GitHub, tested with a fake `fetch`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { githubRequest } from "../dist/common/utils.js";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const PAGE = "<html><body>Bad Gateway</body></html>";

describe("githubRequest when the request fails", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  const rejects = async (body, status, contentType, expected) => {
    globalThis.fetch = async () =>
      new Response(body, { status, headers: { "Content-Type": contentType } });
    await assert.rejects(githubRequest("https://api.github.com/fake"), { status, ...expected });
  };
  const temporary = { name: "GitHubUnexplainedError", message: /HTTP status 50\d .*try again later/ };

  it("names the status and advises on retrying after an HTML page", () =>
    rejects(PAGE, 502, "text/html", temporary));

  it("does the same for a page or an empty body labelled as JSON", async () => {
    await rejects(PAGE, 502, "application/json", temporary);
    await rejects("", 503, "application/json", temporary);
  });

  it("does not advise to retry a request that was refused", () =>
    rejects(PAGE, 400, "text/html", { message: /HTTP status 400 .*unlikely to help/ }));

  it("keeps the message that GitHub gives", () =>
    rejects('{"message":"Server Error"}', 500, "application/json", {
      name: "GitHubError",
      message: "Server Error",
    }));
});

/** Calls create_issue on a server whose every request gets this reply; lets the server exit by itself. */
async function createIssue(body, status) {
  const reply = `new Response(${JSON.stringify(body)}, { status: ${status}, headers: { "Content-Type": "application/json" } })`;
  const fakeFetch = `data:text/javascript,${encodeURIComponent(`globalThis.fetch = async () => ${reply};`)}`;
  const child = spawn(process.execPath, ["--import", fakeFetch, SERVER], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = once(child, "close");
  const params = { name: "create_issue", arguments: { owner: "o", repo: "r", title: "t" } };
  child.stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params })}\n`);
  const answers = [];
  for await (const line of createInterface({ input: child.stdout })) answers.push(JSON.parse(line));
  await closed;
  assert.equal(answers.length, 1);
  return answers[0];
}

describe("create_issue when the request fails", { timeout: 30_000 }, () => {
  it("returns an unexplained failure as a tool error", async () => {
    const { result } = await createIssue(PAGE, 502);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^GitHub API request failed with HTTP status 502 /);
  });

  it("reports GitHub's message without a stack trace", async () => {
    const { error } = await createIssue('{"message":"Server Error"}', 500);
    assert.match(error.message, /Failed to create issue: Server Error$/);
  });
});
