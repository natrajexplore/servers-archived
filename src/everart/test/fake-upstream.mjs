// Loaded into the server's process with `node --import`. Answers every HTTPS
// request with the status in FAKE_UPSTREAM_STATUS, without opening a socket.
//
// The everart SDK uses axios, which goes through node:https in Node, so
// replacing globalThis.fetch alone is not enough. Both are replaced here, so
// the test does not depend on which HTTP client the server uses.
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { duplexPair } from "node:stream";
import { urlToHttpOptions } from "node:url";

const MESSAGES = {
  401: "Unauthorized: invalid API key",
  404: "Record not found",
  429: "Too many requests",
  500: "Internal server error",
};

const status = Number(process.env.FAKE_UPSTREAM_STATUS);
if (!MESSAGES[status]) {
  throw new Error(`Unsupported FAKE_UPSTREAM_STATUS: ${status}`);
}
const body = JSON.stringify({ message: MESSAGES[status] });
const headers = { "content-type": "application/json" };

function record(method, host, path) {
  process.stderr.write(`[fake-upstream] ${method} ${host}${path}\n`);
}

// An HTTP server that never listens: connections are in-memory stream pairs.
const upstream = http.createServer((req, res) => {
  record(req.method, req.headers.host, req.url);
  req.resume();
  req.on("end", () => {
    res.writeHead(status, { ...headers, connection: "close" });
    res.end(body);
  });
});

function connectInMemory() {
  const [clientSide, serverSide] = duplexPair();
  for (const side of [clientSide, serverSide]) {
    // The net.Socket methods that HTTP clients and servers call.
    for (const name of ["setTimeout", "setNoDelay", "setKeepAlive", "ref", "unref"]) {
      side[name] = () => side;
    }
  }
  upstream.emit("connection", serverSide);
  return clientSide;
}

function fakeRequest(...args) {
  let options = {};
  if (typeof args[0] === "string" || args[0] instanceof URL) {
    options = urlToHttpOptions(new URL(args.shift()));
  }
  if (args[0] && typeof args[0] === "object") {
    options = { ...options, ...args[0] };
  }
  const callback = args.find((arg) => typeof arg === "function");
  return new http.ClientRequest(
    {
      ...options,
      protocol: "http:",
      agent: undefined,
      createConnection: connectInMemory,
    },
    callback,
  );
}

https.request = fakeRequest;
https.get = (...args) => {
  const req = fakeRequest(...args);
  req.end();
  return req;
};
syncBuiltinESMExports();

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  // As the real fetch does, reject once the caller's signal is aborted.
  request.signal.throwIfAborted();
  const url = new URL(request.url);
  record(request.method, url.host, url.pathname);
  await new Promise((resolve) => setImmediate(resolve));
  request.signal.throwIfAborted();
  return new Response(body, { status, headers });
};
