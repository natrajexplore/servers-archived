// Preloaded into the server process with `node --import`.
// Replaces globalThis.fetch with a fake EverArt API whose create-generations
// endpoint answers with an empty list, and routes axios (used by the everart
// SDK) through that fetch so nothing reaches the network.
import { createRequire } from "node:module";

function abortError(signal) {
  const reason = signal && signal.reason;
  if (reason instanceof Error) return reason;
  const err = new Error("The operation was aborted");
  err.name = "AbortError";
  return err;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

globalThis.fetch = async function fakeFetch(input, init = {}) {
  const isRequest = typeof Request !== "undefined" && input instanceof Request;
  const url = new URL(isRequest ? input.url : String(input));
  const method = (init.method || (isRequest ? input.method : "GET")).toUpperCase();
  const signal = init.signal || (isRequest ? input.signal : undefined);
  if (signal && signal.aborted) throw abortError(signal);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 5);
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(abortError(signal));
        },
        { once: true },
      );
    }
  });

  process.stderr.write(`FAKE-UPSTREAM ${method} ${url.pathname}\n`);
  if (url.hostname !== "api.everart.ai") {
    throw new TypeError(`fake fetch: unexpected host ${url.hostname}`);
  }
  if (method === "POST" && /^\/v1\/models\/[^/]+\/generations$/.test(url.pathname)) {
    return json(200, { generations: [] });
  }
  if (method === "GET" && url.pathname.startsWith("/v1/generations/")) {
    return json(404, { message: "Generation not found" });
  }
  return json(404, { message: "Not found" });
};

// Make the everart SDK's axios use the fake fetch instead of node's http.
const require = createRequire(import.meta.url);
const everartPath = require.resolve("everart", {
  paths: [new URL("..", import.meta.url).pathname],
});
const axios = createRequire(everartPath)("axios");
(axios.default || axios).defaults.adapter = "fetch";
