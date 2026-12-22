import { AsyncLocalStorage } from "node:async_hooks";
import nodeFetch, { Response, type RequestInfo, type RequestInit } from "node-fetch";

// Whole-call budget for upstream requests, below the 30 s a client waits.
export const UPSTREAM_TIMEOUT_MS = 25_000;

type CallContext = { signal: AbortSignal; replyChars: number };

const callContext = new AsyncLocalStorage<CallContext>();

// node-fetch, bound to the deadline of the tool call it runs in; counts the
// characters of every reply body so the call's output can say it was limited.
export async function fetch(url: RequestInfo, init: RequestInit = {}) {
  const context = callContext.getStore();
  const response = await nodeFetch(url, { ...init, signal: context?.signal });
  const text = await response.text();
  if (context) context.replyChars += text.length;
  const { status, statusText, headers } = response;
  return new Response(text || null, { status, statusText, headers });
}

// Characters GitLab sent during the current tool call.
export function upstreamReplyChars() {
  return callContext.getStore()?.replyChars ?? 0;
}

// Runs one tool call; if its upstream requests outlast `ms`, they are aborted
// and the call answers with an isError result saying the upstream timed out.
export async function withUpstreamDeadline<T>(work: () => Promise<T>, ms: number) {
  const signal = AbortSignal.timeout(ms);
  try {
    return await callContext.run({ signal, replyChars: 0 }, work);
  } catch (error) {
    if (!signal.aborted) throw error;
    const text = `GitLab API timed out: no response within ${ms / 1000} s`;
    return { content: [{ type: "text" as const, text }], isError: true };
  }
}
