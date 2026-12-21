// When a gateway in front of GitHub answers with a 502 HTML page, every tool
// call must return a readable `isError` result: it names the status, advises
// on retrying, and leaks neither the page nor the server's internals.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const BAD_GATEWAY = new URL("./helpers/bad-gateway-github.mjs", import.meta.url).href;

const STARTUP_LIMIT_MS = 10_000;
const CALL_LIMIT_MS = 30_000; // leaves room for a server that retries by itself
const TEST_TIMEOUT_MS = 50_000;

const NAMES_STATUS = /\b502\b/;
const ADVISES_ON_RETRY = /\b(retry|retrying|try(ing)? (\S+ ){0,4}again|later)\b/i;
const STACK_TRACE = /^\s*at .+:\d+:\d+\)?$|\bstack:|file:\/\//im;
const HTML = /<(!doctype|\/?(html|head|title|body|center|h1|hr)\b)/i;
const PARSER_ERROR = /unexpected token|not valid json/i;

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
async function withServer(body) {
  const child = spawn(process.execPath, ["--import", BAD_GATEWAY, SERVER], {
    env: { ...process.env, GITHUB_PERSONAL_ACCESS_TOKEN: "made-up-token" },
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
      clientInfo: { name: "upstream-html-test", version: "0.0.0" },
    }, STARTUP_LIMIT_MS);
    assert.ok(hello.result, `the server did not start: ${JSON.stringify(hello)}\n${stderr}`);
    send({ method: "notifications/initialized" });
    await body((name, args) => request("tools/call", { name, arguments: args }, CALL_LIMIT_MS));
  } finally {
    child.kill("SIGKILL");
    await closed;
  }
}

/** Everything wrong with the answer to a call that met the 502 page. */
function problemsWith(answer) {
  if (answer.unanswered) return [`no answer within ${CALL_LIMIT_MS / 1000} s`];
  if (answer.exited) return ["the server exited"];

  const text = answer.error
    ? answer.error.message
    : (answer.result?.content ?? []).map((part) => part.text ?? "").join("\n");
  const problems = [];
  if (answer.error) problems.push(`protocol error ${answer.error.code}, not an isError result`);
  else if (answer.result?.isError !== true) problems.push("not an isError result");
  if (!NAMES_STATUS.test(text)) problems.push("does not name the status 502");
  if (!ADVISES_ON_RETRY.test(text)) problems.push("gives no retry advice");
  if (STACK_TRACE.test(text)) problems.push("leaks a stack trace");
  if (HTML.test(text)) problems.push("repeats the HTML page");
  if (PARSER_ERROR.test(text)) problems.push("shows a JSON parser error");
  if (problems.length > 0) problems.push(`text: ${JSON.stringify(text.slice(0, 200))}`);
  return problems;
}

describe("GitHub answers with a 502 HTML page", () => {
  it("every tool returns a readable error with the status and retry advice", { timeout: TEST_TIMEOUT_MS }, async () => {
    await withServer(async (callTool) => {
      const failed = [];
      await Promise.all(Object.entries(CALLS).map(async ([name, args]) => {
        const problems = problemsWith(await callTool(name, args));
        if (problems.length > 0) failed.push(`${name}: ${problems.join("; ")}`);
      }));
      assert.equal(
        failed.length, 0,
        `${failed.length} of ${Object.keys(CALLS).length} tools failed:\n${failed.join("\n")}`,
      );
    });
  });
});
