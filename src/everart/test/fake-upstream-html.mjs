// Preloaded into the server process with `node --import`.
// Replaces globalThis.fetch with a fake EverArt API whose gateway answers every
// request with an HTML "502 Bad Gateway" page, and routes axios (used by the
// everart SDK) through that fetch so nothing reaches the network.
import { createRequire } from "node:module";

const HTML =
  "<!DOCTYPE html>\n<html><head><title>502 Bad Gateway</title></head>" +
  "<body><h1>502 Bad Gateway</h1><p>The upstream server is unavailable.</p></body></html>\n";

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

  process.stderr.write(`FAKE-UPSTREAM ${method} ${url.pathname} -> 502 html\n`);
  if (url.hostname !== "api.everart.ai") {
    throw new TypeError(`fake fetch: unexpected host ${url.hostname}`);
  }
  return new Response(HTML, {
    status: 502,
    statusText: "Bad Gateway",
    headers: { "content-type": "text/html; charset=utf-8" },
  });
};

const require = createRequire(import.meta.url);
const everartPath = require.resolve("everart", {
  paths: [new URL("..", import.meta.url).pathname],
});
const axios = createRequire(everartPath)("axios");
(axios.default || axios).defaults.adapter = "fetch";
