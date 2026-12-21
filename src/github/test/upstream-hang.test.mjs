// When GitHub never answers, every tool call must give up within 30 seconds
// and say, in an `isError` result, that the upstream timed out.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const FAKE_GITHUB = new URL("./helpers/fake-github.mjs", import.meta.url).href;

const CALL_LIMIT_MS = 30_000; // for the whole tool call
const STARTUP_LIMIT_MS = 10_000;
const TEST_TIMEOUT_MS = 50_000;

// Whole words only: a stack trace naming `listOnTimeout` explains nothing.
const SAYS_TIMED_OUT =
  /\b(time[ -]?out|timed[ -]out|(did not|didn't|not|never|failed to) (respond|answer|reply)|(not|never) (responding|responded|answered)|no (response|answer|reply)|unresponsive)\b/i;

const repo = { owner: "nightwright", repo: "nightwright" };
const issue = { ...repo, issue_number: 1 };
const pull = { ...repo, pull_number: 1 };

const CALLS = {
  create_or_update_file: { ...repo, path: "a.txt", content: "a", message: "m", branch: "main" },
  search_repositories: { query: "nightwright" },
  create_repository: { name: "nightwright" },
  get_file_contents: { ...repo, path: "a.txt" },
  push_files: { ...repo, branch: "main", files: [], message: "m" },
  create_issue: { ...repo, title: "t" },
  create_pull_request: { ...repo, title: "t", head: "feature", base: "main" },
  fork_repository: repo,
  create_branch: { ...repo, branch: "feature" },
  list_commits: repo,
  list_issues: repo,
  update_issue: issue,
  add_issue_comment: { ...issue, body: "b" },
  search_code: { q: "nightwright" },
  search_issues: { q: "nightwright" },
  search_users: { q: "nightwright" },
  get_issue: issue,
  get_pull_request: pull,
  list_pull_requests: repo,
  create_pull_request_review: { ...pull, body: "b", event: "APPROVE" },
  merge_pull_request: pull,
  get_pull_request_files: pull,
  get_pull_request_status: pull,
  update_pull_request_branch: pull,
  get_pull_request_comments: pull,
  get_pull_request_reviews: pull,
};

/** Starts the built server, runs `body` with a client, always stops the server. */
async function withServer(fakeEnv, body) {
  const child = spawn(process.execPath, ["--import", FAKE_GITHUB, SERVER], {
    env: { ...process.env, GITHUB_PERSONAL_ACCESS_TOKEN: "made-up-token", ...fakeEnv },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const pending = new Map();
  let nextId = 0;
  let stderr = "";
  let exited = false;

  const closed = new Promise((resolve) => {
    child.once("error", resolve);
    child.once("close", resolve);
  }).then(() => {
    exited = true;
    for (const settle of pending.values()) settle({ exited: true });
  });
  child.stdin.on("error", () => {}); // reported through `closed`
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.(message);
  });

  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  /** Resolves with the response, `{ exited }`, or `{ unanswered }` after limitMs. */
  const request = (method, params, limitMs) => new Promise((resolve) => {
    const id = nextId++;
    const settle = (answer) => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(answer);
    };
    const timer = setTimeout(() => settle({ unanswered: true }), limitMs);
    pending.set(id, settle);
    if (exited) settle({ exited: true });
    else send({ id, method, params });
  });

  try {
    const hello = await request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "upstream-hang-test", version: "0.0.0" },
    }, STARTUP_LIMIT_MS);
    assert.ok(hello.result, `the server did not start: ${JSON.stringify(hello)}\n${stderr}`);
    send({ method: "notifications/initialized" });

    await body({
      callTool: (name, args) => request("tools/call", { name, arguments: args }, CALL_LIMIT_MS),
      upstreamRequests: () => stderr.match(/^\[fake-github\] .*$/gm) ?? [],
    });
  } finally {
    child.kill("SIGKILL");
    await closed;
  }
}

/** What is wrong with the answer to a call whose upstream hung, or undefined. */
function problemWith(answer) {
  if (answer.unanswered) return `no answer within ${CALL_LIMIT_MS / 1000} s of a hung upstream`;
  if (answer.exited) return "the server exited";
  if (answer.error) return `a protocol error, not an isError result: ${answer.error.message}`;
  const text = (answer.result?.content ?? []).map((part) => part.text ?? "").join("\n");
  if (answer.result?.isError !== true) return `not an isError result: ${text}`;
  if (!SAYS_TIMED_OUT.test(text)) return `does not say the upstream timed out: ${text}`;
  return undefined;
}

describe("GitHub never responds", { concurrency: true }, () => {
  it("every tool reports an upstream timeout within 30 s", { timeout: TEST_TIMEOUT_MS }, async () => {
    await withServer({ FAKE_GITHUB_MODE: "hang" }, async ({ callTool }) => {
      const problems = await Promise.all(
        Object.entries(CALLS).map(async ([name, args]) => {
          const problem = problemWith(await callTool(name, args));
          return problem && `${name}: ${problem}`;
        }),
      );
      const failed = problems.filter(Boolean);
      assert.equal(failed.length, 0, `${failed.length} tools failed:\n${failed.join("\n")}`);
    });
  });

  // Three replies of 9 s each fit in 30 s, but leave little for the fourth
  // request: a fresh timeout per request would overrun the limit.
  it("the 30 s cover all the requests of one tool call", { timeout: TEST_TIMEOUT_MS }, async () => {
    const env = { FAKE_GITHUB_MODE: "slow-then-hang", FAKE_GITHUB_DELAY_MS: "9000" };
    await withServer(env, async ({ callTool, upstreamRequests }) => {
      const problem = problemWith(await callTool("push_files", {
        ...repo, branch: "main", files: [{ path: "a.txt", content: "a" }], message: "m",
      }));
      assert.equal(
        problem, undefined,
        `push_files: ${problem}\nupstream requests:\n${upstreamRequests().join("\n")}`,
      );
    });
  });
});
