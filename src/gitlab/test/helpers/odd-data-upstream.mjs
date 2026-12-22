// Loaded into the server process with `node --import`.
// Simulates a GitLab upstream that answers with odd data, chosen by the
// NW_ODD_DATA_MODE variable the test puts in the server's environment:
//   "missing" - every object comes back with no fields ({} / [{}])
//   "large"   - lists of thousands of projects and multi-megabyte strings
// No real network is touched.
import { register } from "node:module";

const MODE = process.env.NW_ODD_DATA_MODE || "missing";

const owner = {
  username: "gitlab-user-1",
  id: 1,
  avatar_url: "https://gitlab.com/uploads/gitlab-user-1.png",
  web_url: "https://gitlab.com/gitlab-user-1",
  name: "GitLab User 1",
  state: "active",
};

function project(i, description = "The acme backend service") {
  const name = i === 0 ? "backend" : `backend-${i + 1}`;
  return {
    id: 4821 + i,
    name,
    path_with_namespace: `acme/${name}`,
    visibility: "private",
    owner,
    web_url: `https://gitlab.com/acme/${name}`,
    description,
    fork: false,
    ssh_url_to_repo: `git@gitlab.com:acme/${name}.git`,
    http_url_to_repo: `https://gitlab.com/acme/${name}.git`,
    created_at: "2026-12-01T09:00:00.000Z",
    last_activity_at: "2026-12-01T09:00:00.000Z",
    default_branch: "main",
  };
}

const HUGE = "This reply is far longer than any agent should be shown in one piece. ".repeat(30_000);

function body(url, method) {
  const isList = method === "GET" && /\/projects\/?$/.test(url.pathname);
  if (MODE === "missing") return isList ? [{}] : {};
  // large
  if (isList) return Array.from({ length: 5_000 }, (_, i) => project(i));
  if (/\/fork$/.test(url.pathname)) {
    return {
      ...project(1, HUGE),
      forked_from_project: {
        name: "backend",
        path_with_namespace: "acme/backend",
        owner: { username: owner.username, id: owner.id, avatar_url: owner.avatar_url },
        web_url: "https://gitlab.com/acme/backend",
      },
    };
  }
  return project(0, HUGE);
}

function fakeFetch(input, init = {}) {
  return new Promise((resolve, reject) => {
    const signal = init && init.signal;
    const abort = () => {
      const reason = signal.reason;
      reject(reason instanceof Error ? reason : new DOMException("The operation was aborted.", "AbortError"));
    };
    if (signal && signal.aborted) return abort();
    if (signal) signal.addEventListener("abort", abort, { once: true });
    setImmediate(() => {
      if (signal && signal.aborted) return;
      if (signal) signal.removeEventListener("abort", abort);
      const url = new URL(typeof input === "string" ? input : input.url);
      const method = (init.method || "GET").toUpperCase();
      resolve(
        new Response(JSON.stringify(body(url, method)), {
          status: 200,
          headers: { "Content-Type": "application/json", "X-Total": "0" },
        }),
      );
    });
  });
}

globalThis.fetch = fakeFetch;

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
