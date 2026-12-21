// When the Maps API answers 401, 404, 429 or 500, every tool must return an
// `isError` result that names the status and says whether a retry makes sense.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { missingFrom } from "./helpers/error-text.mjs";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const FAILING_UPSTREAM = new URL("./helpers/failing-upstream.mjs", import.meta.url).href;

const STARTUP_LIMIT_MS = 10_000;
const ANSWER_LIMIT_MS = 30_000;
const TEST_LIMIT_MS = 50_000;

const FAILURES = [
  { status: 401, retryable: false },
  { status: 404, retryable: false },
  { status: 429, retryable: true },
  { status: 500, retryable: true },
];

// The API's own JSON error, and the kind of page a proxy or front end sends.
const BODY_KINDS = ["json", "html"];

const CALLS = [
  ["maps_geocode", { address: "1 Example Street" }],
  ["maps_reverse_geocode", { latitude: 1, longitude: 1 }],
  ["maps_search_places", { query: "coffee" }],
  ["maps_place_details", { place_id: "example-place" }],
  ["maps_distance_matrix", { origins: ["Example A"], destinations: ["Example B"] }],
  ["maps_elevation", { locations: [{ latitude: 1, longitude: 1 }] }],
  ["maps_directions", { origin: "Example A", destination: "Example B" }],
];

function startServer(status, bodyKind) {
  const child = spawn(process.execPath, ["--import", FAILING_UPSTREAM, SERVER], {
    env: {
      ...process.env,
      GOOGLE_MAPS_API_KEY: "made-up-key",
      FAKE_UPSTREAM_STATUS: String(status),
      FAKE_UPSTREAM_BODY: bodyKind,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = once(child, "close").catch(() => {});
  const pending = new Map();
  let nextId = 0;
  let stderr = "";
  let dead;

  const fail = (reason) => {
    dead ??= reason;
    for (const { reject } of pending.values()) reject(new Error(`${reason}\n${stderr}`));
  };
  child.on("error", (error) => fail(`server process error: ${error.message}`));
  child.on("close", (code) => fail(`server exited early with code ${code}`));
  child.stdin.on("error", () => {}); // the "close" handler reports a dead server
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.resolve(message);
  });

  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  return {
    notify: (method) => send({ method }),
    async request(method, params, limitMs) {
      if (dead) throw new Error(`${dead}\n${stderr}`);
      const id = nextId++;
      let timer;
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          timer = setTimeout(
            () => reject(new Error(`no answer to ${method} within ${limitMs / 1000} s`)),
            limitMs,
          );
          send({ id, method, params });
        });
      } finally {
        clearTimeout(timer);
        pending.delete(id);
      }
    },
    /** Stops the server; resolves to everything it wrote to stderr. */
    async stop() {
      child.kill("SIGKILL");
      await closed;
      return stderr;
    },
  };
}

function problemsWith({ error, result }, failure) {
  if (!result) return [`gave no tool result: ${JSON.stringify(error)}`];
  const text = (result.content ?? []).map((item) => item.text ?? "").join("\n");
  const problems = missingFrom(text, failure);
  if (result.isError !== true) problems.unshift("is not marked isError");
  return problems.map((problem) => `${problem}: ${JSON.stringify(text.slice(0, 200))}`);
}

describe("an upstream error", { concurrency: FAILURES.length * BODY_KINDS.length }, () => {
  for (const failure of FAILURES) {
    for (const bodyKind of BODY_KINDS) {
      const { status } = failure;
      test(`${status} with a ${bodyKind} body is explained`, { timeout: TEST_LIMIT_MS }, async (t) => {
        const server = startServer(status, bodyKind);
        t.after(() => server.stop());

        const initialized = await server.request(
          "initialize",
          {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "upstream-error-test", version: "0.0.0" },
          },
          STARTUP_LIMIT_MS,
        );
        assert.ok(initialized.result, "server did not initialize");
        server.notify("notifications/initialized");

        // Sent together, so that a server that retries by itself has time to.
        const answers = await Promise.all(
          CALLS.map(([name, args]) =>
            server.request("tools/call", { name, arguments: args }, ANSWER_LIMIT_MS)),
        );

        const requests = (await server.stop()).split("[failing-upstream] request").length - 1;
        assert.ok(requests >= CALLS.length, "some calls never reached the simulated upstream");

        const problems = answers.flatMap((answer, index) =>
          problemsWith(answer, failure).map((problem) => `${CALLS[index][0]} ${problem}`));
        assert.equal(problems.length, 0, `upstream ${status}:\n  ${problems.join("\n  ")}`);
      });
    }
  }
});
