// GitHub answers, but with odd data. Replies that lack fields must not become
// protocol errors that blame the caller's input, and very large replies must
// reach the client limited in size and labelled as such.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const ODD_GITHUB = new URL("./helpers/odd-github.mjs", import.meta.url).href;

const OUTPUT_LIMIT_CHARS = 50_000;
const REQUEST_LIMIT_MS = 15_000;
const SERVER_LIFETIME_MS = 35_000; // for all the calls of one test
const TEST_TIMEOUT_MS = 40_000;

const BLAMES_INPUT = /\binvalid[ _-](input|arguments?|param(eter)?s?|request)\b/i;
const NAMES_UPSTREAM = /\b(github|upstream|api|response|reply)\b/i;
const SAYS_LIMITED =
  /truncat|shorten|abbreviat|omitted|omitting|trimmed|clipped|cut (off|short|at|to)|too (large|long|big)|limited to|(output|size|character) limit|partial|(showing|first|only) [\d,]+|[\d,]+ (more|of [\d,]+)/i;

const repo = { owner: "nightwright", repo: "nightwright" };
const issue = { ...repo, issue_number: 1 };
const pull = { ...repo, pull_number: 1 };

const ALL_CALLS = [
  ["create_or_update_file", { ...repo, path: "a.txt", content: "a", message: "m", branch: "main" }],
  ["search_repositories", { query: "nightwright" }],
  ["create_repository", { name: "nightwright" }],
  ["get_file_contents", { ...repo, path: "a.txt" }],
  ["push_files", { ...repo, branch: "main", files: [], message: "m" }],
  ["create_issue", { ...repo, title: "t" }],
  ["create_pull_request", { ...repo, title: "t", head: "feature", base: "main" }],
  ["fork_repository", repo],
  ["create_branch", { ...repo, branch: "feature" }],
  ["list_commits", repo],
  ["list_issues", repo],
  ["update_issue", issue],
  ["add_issue_comment", { ...issue, body: "b" }],
  ["search_code", { q: "nightwright" }],
  ["search_issues", { q: "nightwright" }],
  ["search_users", { q: "nightwright" }],
  ["get_issue", issue],
  ["get_pull_request", pull],
  ["list_pull_requests", repo],
  ["create_pull_request_review", { ...pull, body: "b", event: "APPROVE" }],
  ["merge_pull_request", pull],
  ["get_pull_request_files", pull],
  ["get_pull_request_status", pull],
  ["update_pull_request_branch", pull],
  ["get_pull_request_comments", pull],
  ["get_pull_request_reviews", pull],
];

// The calls whose reply can be large.
const LARGE_CALLS = [
  ["get_file_contents", { ...repo, path: "first-entry" }],
  ["get_file_contents", { ...repo, path: "docs" }],
  ["search_repositories", { query: "nightwright" }],
  ["search_code", { q: "nightwright" }],
  ["search_issues", { q: "nightwright" }],
  ["search_users", { q: "nightwright" }],
  ["list_commits", repo],
  ["list_issues", repo],
  ["get_issue", issue],
  ["create_issue", { ...repo, title: "first-entry" }],
  ["get_pull_request", pull],
  ["list_pull_requests", repo],
  ["get_pull_request_files", pull],
  ["get_pull_request_status", pull],
  ["get_pull_request_comments", pull],
  ["get_pull_request_reviews", pull],
];

/** Starts the built server, runs `body` with a client, always stops the server. */
async function withServer(mode, body) {
  const child = spawn(process.execPath, ["--import", ODD_GITHUB, SERVER], {
    env: { ...process.env, GITHUB_PERSONAL_ACCESS_TOKEN: "made-up-token", ODD_GITHUB_MODE: mode },
    stdio: ["pipe", "pipe", "pipe"],
  });
  // Stopping the server settles every call, so a hanging one cannot outlast the test.
  const lifetime = setTimeout(() => child.kill("SIGKILL"), SERVER_LIFETIME_MS);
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

  /** Resolves with the response, `{ exited }` or `{ unanswered }`. */
  const request = (method, params) => new Promise((resolve) => {
    const id = nextId++;
    const settle = (answer) => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(answer);
    };
    const timer = setTimeout(() => settle({ unanswered: true }), REQUEST_LIMIT_MS);
    pending.set(id, settle);
    if (exited) settle({ exited: true });
    else send({ id, method, params });
  });

  try {
    const hello = await request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "odd-data-test", version: "0.0.0" },
    });
    assert.ok(hello.result, `the server did not start: ${JSON.stringify(hello)}\n${stderr}`);
    send({ method: "notifications/initialized" });
    await body((name, args) => request("tools/call", { name, arguments: args }));
  } finally {
    clearTimeout(lifetime);
    child.kill("SIGKILL");
    await closed;
  }
}

const textOf = (answer) =>
  (answer.result?.content ?? []).map((part) => part.text ?? "").join("\n");
const excerpt = (text) => (text.length > 200 ? `${text.slice(0, 200)}…` : text);

/** Why there is no tool result at all, or undefined. */
function noResult(answer) {
  if (answer.unanswered) return `no answer within ${REQUEST_LIMIT_MS / 1000} s`;
  if (answer.exited) return "the server exited";
  if (answer.error) {
    return `protocol error ${answer.error.code}: ${excerpt(answer.error.message)}`;
  }
  return undefined;
}

function problemWithMissingFields(answer) {
  const problem = noResult(answer);
  if (problem) return problem;
  const text = textOf(answer);
  if (!text.trim()) return "an empty answer";
  if (!answer.result.isError) return undefined;
  if (BLAMES_INPUT.test(text)) return `blames the caller's input: ${excerpt(text)}`;
  if (!NAMES_UPSTREAM.test(text)) return `does not say GitHub's reply is at fault: ${excerpt(text)}`;
  return undefined;
}

function problemWithLargeReply(answer) {
  const problem = noResult(answer);
  if (problem) return problem;
  const text = textOf(answer);
  if (answer.result.isError) return `an error instead of the data: ${excerpt(text)}`;
  if (text.length > OUTPUT_LIMIT_CHARS) {
    return `${text.length} characters, over the limit of ${OUTPUT_LIMIT_CHARS}`;
  }
  if (!SAYS_LIMITED.test(text)) return "does not say that the output was limited";
  if (!text.includes("first-entry")) return "has lost even the start of the data";
  return undefined;
}

/** Makes the calls one by one and fails with a list of all the problems. */
async function checkCalls(callTool, calls, problemWith) {
  const failed = [];
  for (const [name, args] of calls) {
    const problem = problemWith(await callTool(name, args));
    if (problem) failed.push(`${name} ${JSON.stringify(args)}: ${problem}`);
  }
  assert.equal(failed.length, 0, `${failed.length} of ${calls.length} calls failed:\n${failed.join("\n")}`);
}

describe("GitHub answers with odd data", () => {
  it("missing fields are not reported as a protocol error or as invalid input", { timeout: TEST_TIMEOUT_MS }, async () => {
    await withServer("missing-fields", async (callTool) => {
      // Input that really is invalid must still be reported, with the field's name.
      const answer = await callTool("get_issue", { owner: "nightwright", repo: "nightwright" });
      assert.ok(answer.error || answer.result?.isError, "a missing argument was accepted");
      assert.match(answer.error?.message ?? textOf(answer), /issue_number/);

      await checkCalls(callTool, ALL_CALLS, problemWithMissingFields);
    });
  });

  it("large replies are limited and labelled", { timeout: TEST_TIMEOUT_MS }, async () => {
    await withServer("large", async (callTool) => {
      // A small reply must stay whole, without the label.
      const small = await callTool("get_issue", { ...repo, issue_number: 2 });
      assert.equal(noResult(small), undefined);
      assert.match(textOf(small), /small-issue[^]*small-body/);
      assert.doesNotMatch(textOf(small), SAYS_LIMITED);

      await checkCalls(callTool, LARGE_CALLS, problemWithLargeReply);
    });
  });
});
