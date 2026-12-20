// Loaded into the server process with `node --import`.
// Simulates an upstream that accepts the request and never answers.
// Both `node-fetch` (via a loader hook) and `globalThis.fetch` are replaced.
import { register } from "node:module";
import { hangingFetch } from "./hanging-fetch.mjs";

register("./hang-hooks.mjs", import.meta.url);
globalThis.fetch = hangingFetch;
