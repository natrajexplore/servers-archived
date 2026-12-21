// Missing, wrong-typed and unknown arguments must be answered with an error that
// names the field, must not be sent to the Maps API, and must leave the server
// able to answer the next call.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const CANNED_UPSTREAM = new URL("./helpers/canned-upstream.mjs", import.meta.url).href;

const REQUEST_LIMIT_MS = 10_000;
const TEST_LIMIT_MS = 40_000;

// "origins.join is not a function" names the field, but only by accident.
const RAW_TYPE_ERROR = /cannot (?:read propert|destructure)|is not a function|is not iterable/i;

const UNKNOWN = "nw_unknown_argument";

// `valid` is accepted as it is. Each `required` field is left out in turn, and
// each `wrong` entry replaces one field with a value of the wrong type.
const TOOLS = [
  {
    name: "maps_geocode",
    valid: { address: "1 Example Street" },
    required: ["address"],
    wrong: [["address", 12345]],
  },
  {
    name: "maps_reverse_geocode",
    valid: { latitude: 1, longitude: 1 },
    required: ["latitude", "longitude"],
    wrong: [["latitude", "not-a-number"], ["longitude", "not-a-number"]],
  },
  {
    name: "maps_search_places",
    valid: { query: "coffee", location: { latitude: 1, longitude: 1 }, radius: 100 },
    required: ["query"],
    wrong: [
      ["query", 12345],
      ["location", "not-an-object"],
      ["location", { latitude: "not-a-number", longitude: 1 }],
      ["radius", "not-a-number"],
    ],
  },
  {
    name: "maps_place_details",
    valid: { place_id: "example-place" },
    required: ["place_id"],
    wrong: [["place_id", 12345]],
  },
  {
    name: "maps_distance_matrix",
    valid: { origins: ["Example A"], destinations: ["Example B"], mode: "walking" },
    required: ["origins", "destinations"],
    wrong: [
      ["origins", "not-an-array"],
      ["origins", [12345]],
      ["destinations", "not-an-array"],
      ["mode", 12345],
    ],
  },
  {
    name: "maps_elevation",
    valid: { locations: [{ latitude: 1, longitude: 1 }] },
    required: ["locations"],
    wrong: [
      ["locations", "not-an-array"],
      ["locations", [{ latitude: "not-a-number", longitude: 1 }]],
      ["locations", [{ longitude: 1 }]],
    ],
  },
  {
    name: "maps_directions",
    valid: { origin: "Example A", destination: "Example B", mode: "walking" },
    required: ["origin", "destination"],
    wrong: [["origin", 12345], ["destination", 12345], ["mode", 12345]],
  },
];

function badCalls({ valid, required, wrong }) {
  const without = (field) =>
    Object.fromEntries(Object.entries(valid).filter(([name]) => name !== field));
  return [
    ...required.map((field) => ({ label: `missing '${field}'`, names: [field], args: without(field) })),
    { label: "no arguments at all", names: required, args: undefined },
    ...wrong.map(([field, value]) => ({
      label: `wrong-typed '${field}': ${JSON.stringify(value)}`,
      // For a bad value inside a field, naming the inner field is as clear.
      names: JSON.stringify(value).includes("itude") ? [field, "latitude"] : [field],
      args: { ...valid, [field]: value },
    })),
    { label: `unknown '${UNKNOWN}'`, names: [UNKNOWN], args: { ...valid, [UNKNOWN]: "nightwright" } },
  ];
}

function startServer() {
  const child = spawn(process.execPath, ["--import", CANNED_UPSTREAM, SERVER], {
    env: { ...process.env, GOOGLE_MAPS_API_KEY: "made-up-key" },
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
    async request(method, params) {
      if (dead) throw new Error(`${dead}\n${stderr}`);
      const id = nextId++;
      let timer;
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          timer = setTimeout(
            () => reject(new Error(`no answer to ${method} within ${REQUEST_LIMIT_MS / 1000} s`)),
            REQUEST_LIMIT_MS,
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

/** Both a JSON-RPC error and an `isError` result count as an error answer. */
function readAnswer({ error, result }) {
  if (error) return { isError: true, text: `${error.message} ${JSON.stringify(error.data ?? "")}` };
  return {
    isError: result?.isError === true,
    text: (result?.content ?? []).map((item) => item.text ?? "").join("\n"),
  };
}

function problemWith({ isError, text }, names) {
  const excerpt = JSON.stringify(text.slice(0, 120));
  if (!isError) return `gave a success: ${excerpt}`;
  if (RAW_TYPE_ERROR.test(text)) return `gave a raw TypeError: ${excerpt}`;
  if (!names.some((name) => new RegExp(`\\b${name}\\b`).test(text))) {
    return `gave an error that does not name ${names.join(" or ")}: ${excerpt}`;
  }
  return undefined;
}

describe("bad arguments", { concurrency: TOOLS.length }, () => {
  for (const tool of TOOLS) {
    test(`${tool.name} rejects them by name`, { timeout: TEST_LIMIT_MS }, async (t) => {
      const server = startServer();
      t.after(() => server.stop());
      const call = async (args) =>
        readAnswer(await server.request("tools/call", { name: tool.name, arguments: args }));

      const initialized = await server.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "bad-args-test", version: "0.0.0" },
      });
      assert.ok(initialized.result, "server did not initialize");
      server.notify("notifications/initialized");

      const problems = [];
      const calls = badCalls(tool);
      for (const { label, names, args } of calls) {
        const problem = problemWith(await call(args), names);
        if (problem) problems.push(`${label} ${problem}`);

        const next = await call(tool.valid);
        assert.equal(next.isError, false, `the valid call after ${label} failed: ${next.text}`);
      }

      // Counted once stderr is closed, so that no request can be missed.
      const requests = (await server.stop()).split("[canned-upstream] request").length - 1;
      assert.ok(requests > 0, "the valid calls never reached the simulated upstream");
      // Each bad call was followed by one valid call, which may use one request.
      if (requests > calls.length) {
        problems.push(`${requests - calls.length} bad call(s) were sent upstream`);
      }

      assert.equal(problems.length, 0, `${tool.name}:\n  ${problems.join("\n  ")}`);
    });
  }
});
