import { AsyncLocalStorage } from "node:async_hooks";
import nodeFetch, { type RequestInfo, type RequestInit } from "node-fetch";

// Whole-call budget for upstream requests, below the 30 s a client waits.
export const UPSTREAM_TIMEOUT_MS = 25_000;

const callSignal = new AsyncLocalStorage<AbortSignal>();

// node-fetch, bound to the deadline of the tool call it runs in.
export function fetch(url: RequestInfo, init: RequestInit = {}) {
  return nodeFetch(url, { ...init, signal: callSignal.getStore() });
}

// Runs one tool call; if its upstream requests outlast `ms`, they are aborted
// and the call answers with an isError result saying the upstream timed out.
export async function withUpstreamDeadline<T>(work: () => Promise<T>, ms: number) {
  const signal = AbortSignal.timeout(ms);
  try {
    return await callSignal.run(signal, work);
  } catch (error) {
    if (!signal.aborted) throw error;
    const text = `GitLab API timed out: no response within ${ms / 1000} s`;
    return { content: [{ type: "text" as const, text }], isError: true };
  }
}
