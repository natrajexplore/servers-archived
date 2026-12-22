// Preloaded into the server process with `node --import`.
// Replaces globalThis.fetch with a fake EverArt API that answers every request
// with the HTTP status named in FAKE_UPSTREAM_STATUS, and routes axios (used by
// the everart SDK) through that fetch so nothing reaches the network.
import { createRequire } from "node:module";

const STATUS = Number(process.env.FAKE_UPSTREAM_STATUS || "500");
const MESSAGES = {
  401: "Unauthorized: invalid API key",
  404: "Record not found",
  429: "Too many requests",
  500: "Internal server error",
};

function abortError(signal) {
  const reason = signal && signal.reason;
  if (reason instanceof Error) return reason;
  const err = new Error("The operation was aborted");
  err.name = "AbortError";
  return err;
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

  process.stderr.write(`FAKE-UPSTREAM ${method} ${url.pathname} -> ${STATUS}\n`);
  if (url.hostname !== "api.everart.ai") {
    throw new TypeError(`fake fetch: unexpected host ${url.hostname}`);
  }
  const headers = { "content-type": "application/json" };
  if (STATUS === 429) headers["retry-after"] = "30";
  return new Response(
    JSON.stringify({ message: MESSAGES[STATUS] || "Upstream error" }),
    { status: STATUS, headers },
  );
};

const require = createRequire(import.meta.url);
const everartPath = require.resolve("everart", {
  paths: [new URL("..", import.meta.url).pathname],
});
const axios = createRequire(everartPath)("axios");
(axios.default || axios).defaults.adapter = "fetch";
