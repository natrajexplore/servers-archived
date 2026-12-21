// When the Maps API never responds, every tool must give up within 30 seconds
// and say so in an `isError` result.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const HUNG_UPSTREAM = new URL("./helpers/hung-upstream.mjs", import.meta.url).href;

const STARTUP_LIMIT_MS = 10_000;
const ANSWER_LIMIT_MS = 30_000;
const TEST_LIMIT_MS = 50_000;

const SAYS_UPSTREAM_IS_SILENT =
  /tim(?:ed|e|ing)[\s-]?out|(?:not|n['’]t) (?:respond|answer|reply)|no (?:response|answer|reply)/i;

const CALLS = [
  ["maps_geocode", { address: "1 Example Street" }],
  ["maps_reverse_geocode", { latitude: 1, longitude: 1 }],
  ["maps_search_places", { query: "coffee" }],
  ["maps_place_details", { place_id: "example-place" }],
  ["maps_distance_matrix", { origins: ["Example A"], destinations: ["Example B"] }],
  ["maps_elevation", { locations: [{ latitude: 1, longitude: 1 }] }],
  ["maps_directions", { origin: "Example A", destination: "Example B" }],
];

function startServer() {
  const child = spawn(process.execPath, ["--import", HUNG_UPSTREAM, SERVER], {
    env: { ...process.env, GOOGLE_MAPS_API_KEY: "made-up-key" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = once(child, "close").catch(() => {});
  const pending = new Map();
  let nextId = 0;
  let stderr = "";

  const failPending = (reason) => {
    for (const { reject } of pending.values()) reject(new Error(`${reason}\n${stderr}`));
  };
  child.on("error", (error) => failPending(`server process error: ${error.message}`));
  child.on("close", (code) => failPending(`server exited early with code ${code}`));
  child.stdin.on("error", () => {}); // the "close" handler reports a dead server
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.resolve(message);
  });

  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  return {
    stderr: () => stderr,
    notify: (method) => send({ method }),
    /** Resolves to the JSON-RPC response, or to undefined after `limitMs`. */
    async request(method, params, limitMs) {
      const id = nextId++;
      let timer;
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          timer = setTimeout(resolve, limitMs);
          send({ id, method, params });
        });
      } finally {
        clearTimeout(timer);
        pending.delete(id);
      }
    },
    async stop() {
      child.kill("SIGKILL");
      await closed;
    },
  };
}

describe("an upstream that never responds", { concurrency: CALLS.length }, () => {
  for (const [name, args] of CALLS) {
    test(`${name} reports it within 30 s`, { timeout: TEST_LIMIT_MS }, async (t) => {
      const server = startServer();
      t.after(() => server.stop());

      const initialized = await server.request(
        "initialize",
        {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "upstream-hang-test", version: "0.0.0" },
        },
        STARTUP_LIMIT_MS,
      );
      assert.ok(initialized?.result, `server did not initialize\n${server.stderr()}`);
      server.notify("notifications/initialized");

      const response = await server.request("tools/call", { name, arguments: args }, ANSWER_LIMIT_MS);

      assert.match(server.stderr(), /\[hung-upstream\] request/, `${name} never called the upstream`);
      assert.ok(response, `${name}: no answer within ${ANSWER_LIMIT_MS / 1000} s of a hung upstream`);
      assert.ok(response.result, `expected a tool result, got ${JSON.stringify(response)}`);
      assert.equal(response.result.isError, true, "the result must be marked isError");
      const text = response.result.content.map((item) => item.text ?? "").join("\n");
      assert.match(text, SAYS_UPSTREAM_IS_SILENT, "the text must say the upstream did not respond");
    });
  }
});
