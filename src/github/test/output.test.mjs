// The size limit of a tool result.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { limitOutput, OUTPUT_LIMIT_CHARS } from "../dist/common/output.js";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));

const limited = (text) => limitOutput({ content: [{ type: "text", text }] }).content[0].text;

describe("limitOutput", () => {
  it("leaves a result at the limit as it is", () => {
    const result = { content: [{ type: "text", text: "x".repeat(OUTPUT_LIMIT_CHARS) }], isError: true };
    assert.deepEqual(limitOutput(result), result);
  });

  it("cuts a longer text and says how much is shown", () => {
    const total = OUTPUT_LIMIT_CHARS + 1;
    const text = limited("x".repeat(total));
    assert.ok(text.startsWith(`${"x".repeat(OUTPUT_LIMIT_CHARS)}\n\n[Output truncated`));
    assert.ok(text.includes(`the first ${OUTPUT_LIMIT_CHARS} of ${total} characters`));
  });

  it("does not cut a surrogate pair in half", () => {
    const start = "x".repeat(OUTPUT_LIMIT_CHARS - 1);
    assert.ok(limited(`${start}😀`).startsWith(`${start}\n\n[Output truncated`));
  });
});

/** Calls update_pull_request_branch on a server whose GitHub answers with a message of this length. */
async function updateBranchText(messageLength) {
  const fakeGitHub =
    `globalThis.fetch = async () => Response.json({ message: "x".repeat(${messageLength}) }, { status: 202 });`;
  const child = spawn(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(fakeGitHub)}`, SERVER],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const closed = once(child, "close");
  let stdout = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stdin.end(`${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "update_pull_request_branch",
      arguments: { owner: "owner", repo: "repo", pull_number: 1 },
    },
  })}\n`);
  await closed;
  return JSON.parse(stdout).result.content[0].text;
}

describe("update_pull_request_branch", { timeout: 20_000 }, () => {
  it("passes on GitHub's reply", async () => {
    assert.deepEqual(JSON.parse(await updateBranchText(3)), { success: true, reply: { message: "xxx" } });
  });

  it("limits and labels a very large reply", async () => {
    const text = await updateBranchText(400_000);
    assert.match(text, /^\{\s+"success": true/);
    assert.match(text, /\[Output truncated: showing the first 40000 of \d+ characters/);
    assert.ok(text.length < 50_000);
  });
});
