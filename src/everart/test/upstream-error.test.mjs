// Regression test for ticket everart-upstream_error: when the EverArt API
// answers 401, 404, 429 or 500, generate_image must return an isError result
// that names the HTTP status and says whether a retry makes sense.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const FAKE_UPSTREAM = new URL("./fake-upstream.mjs", import.meta.url).href;
const REPLY_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 40_000;

function startServer(t, status) {
  const child = spawn(process.execPath, ["--import", FAKE_UPSTREAM, SERVER], {
    env: {
      ...process.env,
      EVERART_API_KEY: "made-up-test-key",
      FAKE_UPSTREAM_STATUS: String(status),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  t.after(() => child.kill("SIGKILL"));

  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdin.on("error", () => {}); // Reported through "close" below.

  const pending = new Map();
  const failAll = (reason) => {
    for (const { reject } of pending.values()) {
      reject(new Error(`${reason}; stderr:\n${stderr}`));
    }
  };
  child.on("error", (error) => failAll(`server did not start: ${error.message}`));
  child.on("close", (code, signal) =>
    failAll(`server exited early (code ${code}, signal ${signal})`),
  );
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.resolve(message);
  });

  const send = (message) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  let nextId = 0;
  async function request(method, params) {
    const id = nextId++;
    let timer;
    try {
      const reply = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        timer = setTimeout(
          () => reject(new Error(`no reply to ${method} in time; stderr:\n${stderr}`)),
          REPLY_TIMEOUT_MS,
        );
        send({ id, method, params });
      });
      assert.equal(reply.error, undefined, `${method} returned a protocol error`);
      return reply.result;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }

  return {
    request,
    notify: (method) => send({ method }),
    // stderr and stdout are separate pipes, so allow the log a moment.
    async sawUpstreamCall() {
      for (let i = 0; i < 40; i++) {
        if (/\[fake-upstream\] POST api\.everart\.ai/.test(stderr)) return true;
        await sleep(50);
      }
      return false;
    },
  };
}

for (const status of [401, 404, 429, 500]) {
  test(
    `generate_image explains an upstream ${status}`,
    { timeout: TEST_TIMEOUT_MS },
    async (t) => {
      const server = startServer(t, status);
      await server.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "upstream-error-test", version: "0.0.0" },
      });
      server.notify("notifications/initialized");

      const result = await server.request("tools/call", {
        name: "generate_image",
        arguments: { prompt: "nightwright" },
      });

      assert.ok(
        await server.sawUpstreamCall(),
        "test setup: the request never reached the fake EverArt API",
      );
      assert.equal(result.isError, true, "the result must have isError: true");

      const text = result.content
        .filter((item) => item.type === "text")
        .map((item) => item.text)
        .join("\n");
      assert.match(
        text,
        new RegExp(`\\b${status}\\b`),
        `the error must say what happened, naming HTTP status ${status}`,
      );
      assert.match(
        text,
        /\bretry|\bretri|\btry(ing)?\b.*\bagain\b/i,
        `the error must say whether a retry makes sense after a ${status}`,
      );
    },
  );
}
