// Stand-in for the `node-fetch` package whose fetch never gets an answer.
import { hangingFetch } from "./hanging-fetch.mjs";

export class AbortError extends Error {
  constructor(message = "The operation was aborted.") {
    super(message);
    this.name = "AbortError";
    this.type = "aborted";
  }
}
export class FetchError extends Error {
  constructor(message, type) {
    super(message);
    this.name = "FetchError";
    this.type = type;
  }
}
export const Headers = globalThis.Headers;
export const Request = globalThis.Request;
export const Response = globalThis.Response;
export const isRedirect = (code) => [301, 302, 303, 307, 308].includes(code);

export default function fetch(input, init) {
  return hangingFetch(input, init).catch((err) => {
    throw err?.name === "AbortError" ? new AbortError(err.message) : err;
  });
}
