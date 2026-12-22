// Regression test: an empty upstream generations list must not crash
// generate_image with "Cannot read properties of undefined (reading 'id')".
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const helperUrl = new URL("./fake-upstream-empty.mjs", import.meta.url).href;

test(
  "generate_image gives a sensible answer when upstream returns an empty list",
  { timeout: 45000 },
  async () => {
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
    const request = (method, params, ms = 15000) => {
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
      assert.ok(res.result, `expected a tool result, got ${JSON.stringify(res)}`);
      assert.ok(
        stderr.includes("FAKE-UPSTREAM POST"),
        `fake upstream was not used; stderr:\n${stderr}`,
      );
      const text = (res.result.content || [])
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n");
      assert.ok(text.length > 0, "expected a text answer");
      assert.doesNotMatch(
        text,
        /Cannot read properties of undefined|reading 'id'|TypeError/,
        "empty upstream list crashed generate_image instead of a sensible answer",
      );
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
      const t = setTimeout(() => child.kill("SIGKILL"), 3000);
      await exited;
      clearTimeout(t);
    }
  },
);
