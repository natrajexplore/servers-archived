// Replies from GitHub that lack fields, tested in this process with a fake `fetch`.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import * as branches from "../dist/operations/branches.js";
import * as files from "../dist/operations/files.js";
import * as pulls from "../dist/operations/pulls.js";
import * as repository from "../dist/operations/repository.js";

const at = ["owner", "repo"];
const url = "https://api.github.com/fake";
const author = { name: "a", email: "a@example.invalid", date: "2025-01-01T00:00:00Z" };
const reference = { ref: "refs/heads/main", node_id: "REF", url, object: { sha: "s", type: "commit", url } };
const tree = { sha: "t", url, tree: [], truncated: false };
const commit = {
  sha: "c", node_id: "C", url, author, committer: author, message: "m", tree: { sha: "t", url }, parents: [],
};

describe("replies from GitHub that lack fields", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  /** Answers with each reply in turn, and with the last one from then on. */
  const answerWith = (...replies) => {
    globalThis.fetch = async () => Response.json(replies.length > 1 ? replies.shift() : replies[0]);
  };
  const rejectsReply = (call, message) =>
    assert.rejects(call, { name: "GitHubReplyError", message });
  const pushFiles = () => files.pushFiles(...at, "main", [], "m");

  const calls = {
    getBranchSHA: () => branches.getBranchSHA(...at, "main"),
    getDefaultBranchSHA: () => branches.getDefaultBranchSHA(...at),
    createBranch: () => branches.createBranch(...at, { ref: "b", sha: "s" }),
    updateBranch: () => branches.updateBranch(...at, "b", "s"),
    createOrUpdateFile: () => files.createOrUpdateFile(...at, "a.txt", "a", "m", "main"),
    createPullRequest: () =>
      pulls.createPullRequest({ owner: "owner", repo: "repo", title: "t", head: "h", base: "b" }),
    getPullRequestStatus: () => pulls.getPullRequestStatus(...at, 1),
    createPullRequestReview: () => pulls.createPullRequestReview(...at, 1, { body: "b", event: "COMMENT" }),
    createRepository: () => repository.createRepository({ name: "n" }),
    searchRepositories: () => repository.searchRepositories("q"),
    forkRepository: () => repository.forkRepository(...at),
  };
  for (const [name, call] of Object.entries(calls)) {
    it(`${name} says that GitHub's reply is at fault`, async () => {
      answerWith({});
      await rejectsReply(call, /reply from the GitHub API: missing or unexpected fields: \w/);
    });
  }

  const lists = ["listPullRequests", "getPullRequestFiles", "getPullRequestComments", "getPullRequestReviews"];
  for (const name of lists) {
    it(`${name} names the entry at fault`, async () => {
      answerWith([{}]);
      await rejectsReply(() => pulls[name](...at, 1), /fields: 0\.\w+, 0\.\w+/);
    });
  }

  it("names ten fields at most and counts the rest", async () => {
    answerWith({});
    await rejectsReply(calls.createRepository, /fields: (\w+, ){9}\w+ and 7 more\./);
  });

  it("getFileContents names the fields of a file or of a directory entry", async () => {
    answerWith({});
    await rejectsReply(() => files.getFileContents(...at, "a.txt"), /fields: name, path, sha/);
    answerWith([{}]);
    await rejectsReply(() => files.getFileContents(...at, "docs"), /fields: 0\.type, 0\.size/);
  });

  it("a reply of another kind altogether is reported without field names", async () => {
    answerWith("text");
    await rejectsReply(calls.createRepository, /does not have the expected structure/);
  });

  it("pushFiles checks the reply of every step", async () => {
    answerWith({});
    await rejectsReply(pushFiles, /fields: ref, /);
    answerWith(reference, {});
    await rejectsReply(pushFiles, /fields: sha, url, tree, truncated\./);
    answerWith(reference, tree, {});
    await rejectsReply(pushFiles, /fields: sha, node_id, url, author/);
    answerWith(reference, tree, commit, {});
    await rejectsReply(pushFiles, /fields: ref, /);
    answerWith(reference, tree, commit, reference);
    assert.deepEqual(await pushFiles(), reference);
  });
});
