// Loaded into the server's process with `node --import`. Replaces
// globalThis.fetch with a fake GitHub, so no request leaves the machine.
//
// ODD_GITHUB_MODE:
//   "missing-fields"  every request succeeds, but the objects in the reply
//                     have none of their fields
//   "large"           replies are complete and valid, but several hundred
//                     thousand characters long (issue 2 is a small one)
//
// In every large reply, the first entry carries the name "first-entry".

const mode = process.env.ODD_GITHUB_MODE;

const url = "https://api.github.com/fake";
const date = "2025-01-01T00:00:00Z";
const big = "x".repeat(400_000);
const medium = "x".repeat(4_000);
const nameOf = (i) => (i === 0 ? "first-entry" : `entry-${i}`);
const many = (count, make) => Array.from({ length: count }, (_, i) => make(i));

const user = (login = "octocat") => ({
  login, id: 1, node_id: "U", avatar_url: url, url, html_url: url, type: "User",
});
const repository = (name, description) => ({
  id: 1, node_id: "R", name, full_name: `octo/${name}`, private: false, owner: user(),
  html_url: url, description, fork: false, url, created_at: date, updated_at: date,
  pushed_at: date, git_url: url, ssh_url: url, clone_url: url, default_branch: "main",
});
const issue = (title, body) => ({
  url, repository_url: url, labels_url: url, comments_url: url, events_url: url, html_url: url,
  id: 1, node_id: "I", number: 1, title, user: user(), labels: [], state: "open", locked: false,
  assignee: null, assignees: [], milestone: null, comments: 0, created_at: date,
  updated_at: date, closed_at: null, body,
});
const branchRef = (ref) => ({
  label: `octo:${ref}`, ref, sha: "head-sha", user: user(), repo: repository("widgets", null),
});
const pull = (title, body) => ({
  url, id: 1, node_id: "PR", html_url: url, diff_url: url, patch_url: url, issue_url: url,
  number: 1, state: "open", locked: false, title, user: user(), body, created_at: date,
  updated_at: date, closed_at: null, merged_at: null, merge_commit_sha: null, assignee: null,
  assignees: [], requested_reviewers: [], labels: [],
  head: branchRef("feature"), base: branchRef("main"),
});
const commit = (message, sha) => {
  const author = { name: "a", email: "a@example.invalid", date };
  return {
    sha, node_id: "C", url, html_url: url, comments_url: url,
    commit: { author, committer: author, message, tree: { sha: "t", url }, url, comment_count: 0 },
  };
};
const directoryEntry = (name) => ({
  type: "file", size: 1, name, path: `docs/${name}`, sha: "s",
  url, git_url: url, html_url: url, download_url: url,
});
const fileContents = (name, text) => ({
  name, path: name, sha: "s", size: text.length, url, html_url: url, git_url: url,
  download_url: url, type: "file", content: Buffer.from(text).toString("base64"),
  encoding: "base64", _links: { self: url, git: url, html: url },
});
const pullFile = (filename) => ({
  sha: "s", filename, status: "modified", additions: 1, deletions: 1, changes: 2,
  blob_url: url, raw_url: url, contents_url: url, patch: medium,
});
const pullComment = (path) => ({
  url, id: 1, node_id: "RC", pull_request_review_id: 1, diff_hunk: "@@", path, position: 1,
  original_position: 1, commit_id: "c", original_commit_id: "c", user: user(), body: medium,
  created_at: date, updated_at: date, html_url: url, pull_request_url: url,
  author_association: "MEMBER",
  _links: { self: { href: url }, html: { href: url }, pull_request: { href: url } },
});
const pullReview = (login) => ({
  id: 1, node_id: "PRR", user: user(login), body: medium, state: "COMMENTED", html_url: url,
  pull_request_url: url, commit_id: "c", submitted_at: date, author_association: "MEMBER",
});
const status = (context) => ({
  url, state: "success", description: "ok", target_url: url, context,
  created_at: date, updated_at: date,
});
const found = (items) => ({ total_count: items.length, incomplete_results: false, items });

const largeReplies = [
  [/^GET \/search\/repositories$/, () => found(many(100, (i) => repository(nameOf(i), medium)))],
  [/^GET \/search\/code$/, () => found(many(1000, (i) => ({
    name: nameOf(i), path: `src/${nameOf(i)}`, sha: "s", url, html_url: url,
    repository: repository("widgets", null),
  })))],
  [/^GET \/search\/issues$/, () => found(many(100, (i) => issue(nameOf(i), medium)))],
  [/^GET \/search\/users$/, () => found(many(1000, (i) => user(nameOf(i))))],
  [/\/contents\/docs$/, () => many(1000, (i) => directoryEntry(nameOf(i)))],
  [/\/contents\/first-entry$/, () => fileContents("first-entry", big)],
  [/^GET .*\/issues\/2$/, () => issue("small-issue", "small-body")],
  [/^GET .*\/issues\/1$/, () => issue("first-entry", big)],
  [/^GET .*\/issues$/, () => many(100, (i) => issue(nameOf(i), medium))],
  [/^POST .*\/issues$/, () => issue("first-entry", big)],
  [/^GET .*\/commits$/, () => many(100, (i) => commit(medium, nameOf(i)))],
  [/^GET .*\/commits\/head-sha\/status$/, () => ({
    state: "success", statuses: many(1000, (i) => status(nameOf(i))), sha: "head-sha",
    total_count: 1000,
  })],
  [/^GET .*\/pulls\/1\/files$/, () => many(100, (i) => pullFile(nameOf(i)))],
  [/^GET .*\/pulls\/1\/comments$/, () => many(100, (i) => pullComment(nameOf(i)))],
  [/^GET .*\/pulls\/1\/reviews$/, () => many(100, (i) => pullReview(nameOf(i)))],
  [/^GET .*\/pulls\/1$/, () => pull("first-entry", big)],
  [/^GET .*\/pulls$/, () => many(100, (i) => pull(nameOf(i), medium))],
];

// The endpoints that answer with a bare array.
const LISTS = /^GET .*\/(issues|commits|pulls|files|comments|reviews)$/;

function replyTo(target) {
  if (mode === "missing-fields") return Response.json(LISTS.test(target) ? [{}] : {});
  const reply = largeReplies.find(([pattern]) => pattern.test(target))?.[1];
  return reply
    ? Response.json(reply())
    : Response.json({ message: `no fake reply for ${target}` }, { status: 404 });
}

globalThis.fetch = async (input, init = {}) => {
  const isRequest = input instanceof Request;
  const method = init.method ?? (isRequest ? input.method : "GET");
  const { pathname } = new URL(isRequest ? input.url : input);
  const signal = init.signal ?? (isRequest ? input.signal : undefined);
  signal?.throwIfAborted();
  return replyTo(`${method} ${pathname}`);
};
