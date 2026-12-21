import { AsyncLocalStorage } from "node:async_hooks";

// For a whole tool call, however many requests it makes. Leaves a margin below
// the 30 seconds within which a client may expect an answer.
const TOOL_CALL_DEADLINE_MS = 25_000;

const deadline = new AsyncLocalStorage<AbortSignal>();

/** The signal that aborts the upstream requests of the current tool call. */
export function deadlineSignal(): AbortSignal | undefined {
  return deadline.getStore();
}

function timeoutResult(limitMs: number) {
  const text =
    `GitHub API request timed out: GitHub did not respond within ${limitMs / 1000} seconds. ` +
    "If this call changes data, check whether the change was made before retrying.";
  return { content: [{ type: "text", text }], isError: true };
}

/** Runs a tool call; if it fails because its deadline passed, says so in an `isError` result. */
export async function withDeadline<T>(
  toolCall: () => Promise<T>,
  limitMs = TOOL_CALL_DEADLINE_MS
): Promise<T | ReturnType<typeof timeoutResult>> {
  const signal = AbortSignal.timeout(limitMs);
  try {
    return await deadline.run(signal, toolCall);
  } catch (error) {
    // Ask the signal, not the error: tools may wrap the error or replace it.
    if (signal.aborted) {
      return timeoutResult(limitMs);
    }
    throw error;
  }
}
