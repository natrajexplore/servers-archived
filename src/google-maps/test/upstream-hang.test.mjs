// Regression test: every tool must give up on an upstream that never answers,
// within 30 s, and report it with an `isError` result instead of hanging.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, "..", "dist", "index.js");
const helperPath = path.resolve(here, "helpers", "hang-upstream.mjs");

const HANG_LIMIT_MS = 30_000;
const GRACE_MS = 8_000;

const CALLS = [
  ["maps_geocode", { address: "nightwright" }],
  ["maps_reverse_geocode", { latitude: 1, longitude: 1 }],
  ["maps_search_places", { query: "nightwright" }],
  ["maps_place_details", { place_id: "nightwright" }],
  ["maps_distance_matrix", { origins: ["a"], destinations: ["b"] }],
  ["maps_elevation", { locations: [{ latitude: 1, longitude: 1 }] }],
  ["maps_directions", { origin: "nightwright", destination: "nightwright" }],
];

function startServer() {
  const child = spawn(process.execPath, ["--import", helperPath, serverPath], {
    env: { ...process.env, GOOGLE_MAPS_API_KEY: "AIza-fake-test-key-not-real" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  const pending = new Map();
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let nextId = 0;
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const request = (method, params) => {
    const id = nextId++;
    const p = new Promise((resolve) => pending.set(id, resolve));
    send({ id, method, params });
    return p;
  };
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };
  return { child, request, send, stop, stderr: () => stderr };
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise.then((v) => ({ answered: true, value: v })),
    new Promise((resolve) => { timer = setTimeout(() => resolve({ answered: false }), ms); }),
  ]).finally(() => clearTimeout(timer));
}

test("every tool returns an isError result within 30 s when the upstream hangs", { timeout: 55_000 }, async () => {
  const server = startServer();
  try {
    const init = await withTimeout(server.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "upstream-hang-test", version: "0.0.0" },
    }), 10_000);
    assert.ok(init.answered, `server did not answer initialize; stderr:\n${server.stderr()}`);
    server.send({ method: "notifications/initialized" });

    // All calls run concurrently so the whole test stays well under 60 s.
    const started = Date.now();
    const outcomes = await Promise.all(CALLS.map(async ([name, args]) => {
      const r = await withTimeout(
        server.request("tools/call", { name, arguments: args }),
        HANG_LIMIT_MS + GRACE_MS,
      );
      return { name, ...r, ms: Date.now() - started };
    }));

    const problems = [];
    for (const o of outcomes) {
      if (!o.answered) {
        problems.push(`${o.name}: no answer within ${(HANG_LIMIT_MS + GRACE_MS) / 1000} s of a hung upstream`);
      } else if (o.value.error) {
        problems.push(`${o.name}: JSON-RPC error instead of an isError result: ${JSON.stringify(o.value.error)}`);
      } else if (o.value.result?.isError !== true) {
        problems.push(`${o.name}: result without isError: true: ${JSON.stringify(o.value.result).slice(0, 300)}`);
      } else if (o.ms > HANG_LIMIT_MS + GRACE_MS) {
        problems.push(`${o.name}: took ${o.ms} ms`);
      }
    }
    assert.deepEqual(problems, [], `tools mishandled a hung upstream:\n${problems.join("\n")}`);
  } finally {
    server.stop();
  }
});
