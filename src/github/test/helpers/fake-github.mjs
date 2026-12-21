// Loaded into the server's process with `node --import`. Replaces
// globalThis.fetch with a fake GitHub, so no request leaves the machine.
//
// FAKE_GITHUB_MODE:
//   "hang"            no request is ever answered
//   "slow-then-hang"  the reads and writes that lead up to a push are each
//                     answered after FAKE_GITHUB_DELAY_MS; anything else hangs

const mode = process.env.FAKE_GITHUB_MODE;
const delayMs = Number(process.env.FAKE_GITHUB_DELAY_MS ?? 0);

const author = { name: "a", email: "a@example.invalid", date: "2025-01-01T00:00:00Z" };
const url = "https://api.github.com/fake";

const slowReplies = [
  [/^GET .*\/git\/refs\/heads\/[^/]+$/, {
    ref: "refs/heads/main", node_id: "n", url,
    object: { sha: "base-sha", type: "commit", url },
  }],
  [/^POST .*\/git\/trees$/, { sha: "tree-sha", url, tree: [], truncated: false }],
  [/^POST .*\/git\/commits$/, {
    sha: "commit-sha", node_id: "n", url, author, committer: author, message: "m",
    tree: { sha: "tree-sha", url }, parents: [{ sha: "base-sha", url }],
  }],
];

globalThis.fetch = (input, init = {}) => {
  const isRequest = input instanceof Request;
  const method = init.method ?? (isRequest ? input.method : "GET");
  const target = `${method} ${isRequest ? input.url : input}`;
  const signal = init.signal ?? (isRequest ? input.signal : undefined);
  console.error(`[fake-github] ${target}`);

  const reply = mode === "slow-then-hang"
    ? slowReplies.find(([pattern]) => pattern.test(target))?.[1]
    : undefined;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    let timer;
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
    if (reply) {
      timer = setTimeout(() => resolve(Response.json(reply)), delayMs);
    }
  });
};
