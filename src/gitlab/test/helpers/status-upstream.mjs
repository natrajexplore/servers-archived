// Loaded into the server process with `node --import`.
// Simulates a GitLab upstream that answers every request with the HTTP
// status in NW_UPSTREAM_STATUS (e.g. 401, 404, 429, 500). No real network
// is touched.
import { register } from "node:module";

const STATUS = Number(process.env.NW_UPSTREAM_STATUS || "500");
const REASONS = {
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
};
const MESSAGES = {
  401: { message: "401 Unauthorized" },
  404: { message: "404 Project Not Found" },
  429: { message: "Retry later" },
  500: { message: "500 Internal Server Error" },
};

function fakeFetch(input, init = {}) {
  return new Promise((resolve, reject) => {
    const signal = init && init.signal;
    const abort = () => {
      const reason = signal.reason;
      reject(reason instanceof Error ? reason : new DOMException("The operation was aborted.", "AbortError"));
    };
    if (signal && signal.aborted) return abort();
    if (signal) signal.addEventListener("abort", abort, { once: true });
    setImmediate(() => {
      if (signal && signal.aborted) return;
      if (signal) signal.removeEventListener("abort", abort);
      const headers = { "Content-Type": "application/json" };
      if (STATUS === 429) headers["Retry-After"] = "30";
      resolve(
        new Response(JSON.stringify(MESSAGES[STATUS] || { message: String(STATUS) }), {
          status: STATUS,
          statusText: REASONS[STATUS] || "Error",
          headers,
        }),
      );
    });
  });
}

globalThis.fetch = fakeFetch;

// Redirect the `node-fetch` package to a shim that calls globalThis.fetch.
register(
  "data:text/javascript," +
    encodeURIComponent(`
      const shim = ${JSON.stringify(new URL("./fake-node-fetch.mjs", import.meta.url).href)};
      export async function resolve(specifier, context, next) {
        if (specifier === "node-fetch") return { url: shim, shortCircuit: true };
        return next(specifier, context);
      }
    `),
);
