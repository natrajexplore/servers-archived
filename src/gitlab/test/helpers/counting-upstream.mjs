// Loaded into the server process with `node --import`.
// Simulates a GitLab upstream that answers every request with 200 and an
// empty JSON object, and reports each request on stderr as a line
// "NW_UPSTREAM_CALL <method> <url>" so the test can count upstream calls.
// No real network is touched.
import { register } from "node:module";

function countingFetch(input, init = {}) {
  return new Promise((resolve, reject) => {
    const signal = init && init.signal;
    const abort = () => {
      const reason = signal.reason;
      reject(reason instanceof Error ? reason : new DOMException("The operation was aborted.", "AbortError"));
    };
    if (signal && signal.aborted) return abort();
    if (signal) signal.addEventListener("abort", abort, { once: true });
    const url = typeof input === "string" ? input : input && input.url ? input.url : String(input);
    process.stderr.write(`NW_UPSTREAM_CALL ${(init && init.method) || "GET"} ${url}\n`);
    setImmediate(() => {
      if (signal) signal.removeEventListener("abort", abort);
      if (signal && signal.aborted) return abort();
      resolve(
        new Response("{}", {
          status: 200,
          statusText: "OK",
          headers: { "Content-Type": "application/json", "X-Total": "0" },
        }),
      );
    });
  });
}

globalThis.fetch = countingFetch;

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
