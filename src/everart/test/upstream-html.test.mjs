// Regression test: an upstream 502 answered with an HTML gateway page must give
// a readable isError result that says the upstream gateway failed, without
// dumping the raw HTML (or a JSON parse error about '<') into the text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const helperUrl = new URL("./fake-upstream-html.mjs", import.meta.url).href;

async function callGenerate() {
  const child = spawn(process.execPath, ["--import", helperUrl, serverPath], {
    env: { ...process.env, EVERART_API_KEY: "fake-test-token-not-real" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const pending = new Map();
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));

  let nextId = 0;
  const request = (method, params, ms = 10000) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}; stderr:\n${stderr}`));
      }, ms);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  };

  try {
    const init = await request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "regression-test", version: "0.0.0" },
    });
    assert.ok(init.result, `initialize failed: ${JSON.stringify(init)}`);
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
    );
    const res = await request("tools/call", {
      name: "generate_image",
      arguments: { prompt: "nightwright" },
    });
    assert.ok(
      stderr.includes("FAKE-UPSTREAM POST"),
      `fake upstream was not used; stderr:\n${stderr}`,
    );
    return res;
  } finally {
    child.stdin.end();
    child.kill("SIGTERM");
    const t = setTimeout(() => child.kill("SIGKILL"), 3000);
    await exited;
    clearTimeout(t);
  }
}

test(
  "generate_image explains an upstream 502 HTML page readably",
  { timeout: 30000 },
  async () => {
    const res = await callGenerate();
    assert.ok(res.result, `expected a tool result, got ${JSON.stringify(res)}`);
    assert.equal(res.result.isError, true, "expected an isError result");
    const text = (res.result.content || [])
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    assert.doesNotMatch(
      text,
      /Unexpected token/i,
      `error is a raw JSON parse error: ${JSON.stringify(text)}`,
    );
    assert.doesNotMatch(
      text,
      /<!DOCTYPE|<\/?(html|head|body|title|h1|p)\b/i,
      `error dumps the raw HTML page: ${JSON.stringify(text)}`,
    );
    assert.ok(text.includes("502"), `error does not name HTTP 502: ${JSON.stringify(text)}`);
    assert.match(
      text,
      /gateway|upstream/i,
      `error does not say the upstream gateway failed: ${JSON.stringify(text)}`,
    );
  },
);
