// Stand-in for the `node-fetch` package inside the server under test.
export default function fetch(input, init) {
  return globalThis.fetch(input, init);
}
export const Response = globalThis.Response;
export const Request = globalThis.Request;
export const Headers = globalThis.Headers;
export class FetchError extends Error {}
export class AbortError extends Error {}
