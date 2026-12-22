// Loaded into the server process with `node --import`.
// Simulates an upstream that never answers: every fetch stays pending until
// its init.signal aborts. No real network is touched.
import { register } from "node:module";

function hangingFetch(input, init = {}) {
  return new Promise((_resolve, reject) => {
    const signal = init && init.signal;
    if (signal) {
      const onAbort = () => {
        const reason = signal.reason;
        reject(
          reason instanceof Error
            ? reason
            : new DOMException("The operation was aborted.", "AbortError"),
        );
      };
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
    }
    // Otherwise never settles: the upstream does not answer.
  });
}

globalThis.fetch = hangingFetch;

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
