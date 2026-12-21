// Loaded into the server's process with `node --import`. Every upstream HTTP
// request is accepted and then never answered. Nothing touches the network.
//
// Both routes out of the process are covered: the global `fetch`, and
// `node:http` / `node:https`, which the `node-fetch` package is built on.
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

// The test looks for this line on stderr to know the upstream was reached.
const reportRequest = () => process.stderr.write("[hung-upstream] request\n");

globalThis.fetch = (input, init) => {
  reportRequest();
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return new Promise((_resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
};

// A socket that swallows what is written to it and never delivers a byte.
class SilentSocket extends net.Socket {
  _read() {}
  _write(_chunk, _encoding, callback) {
    callback();
  }
  _writev(_chunks, callback) {
    callback();
  }
  _final(callback) {
    callback();
  }
}

const realRequest = http.request;

// Returns a real ClientRequest, so abort(), destroy(), `signal` and `timeout`
// all behave as usual; only its connection is fake.
function hungRequest(...args) {
  reportRequest();
  const callback = typeof args.at(-1) === "function" ? args.pop() : undefined;
  const hasUrl = typeof args[0] === "string" || args[0] instanceof URL;
  const url = hasUrl ? new URL(args[0]) : undefined;
  const options = (hasUrl ? args[1] : args[0]) ?? {};
  return realRequest(
    {
      method: options.method,
      path: options.path ?? (url ? url.pathname + url.search : "/"),
      headers: options.headers,
      signal: options.signal,
      timeout: options.timeout,
      host: "localhost",
      createConnection: () => {
        const socket = new SilentSocket();
        // net.connect() normally arms the `timeout` option; do the same here.
        if (options.timeout) socket.setTimeout(options.timeout);
        return socket;
      },
    },
    callback,
  );
}

function hungGet(...args) {
  const request = hungRequest(...args);
  request.end();
  return request;
}

for (const module of [http, https]) {
  module.request = hungRequest;
  module.get = hungGet;
}
syncBuiltinESMExports();
