// Loaded with `node --import` into the server process: a small fake GitLab API
// that answers every request at once with a well-formed success response.
import { register } from 'node:module';

const SHA = 'ed899a2f4b50b4370feeea94676502b42383c746';
const DATE = '2026-12-01T09:00:00.000Z';
const WEB = 'https://gitlab.com/acme/backend';

const user = {
  id: 1, username: 'user-1', name: 'User 1', state: 'active',
  avatar_url: 'https://gitlab.com/uploads/user-1.png', web_url: 'https://gitlab.com/user-1',
};
const project = {
  id: 4821, name: 'backend', path_with_namespace: 'acme/backend', visibility: 'private',
  owner: user, web_url: WEB, description: 'The acme backend service',
  ssh_url_to_repo: 'git@gitlab.com:acme/backend.git', http_url_to_repo: `${WEB}.git`,
  created_at: DATE, last_activity_at: DATE, default_branch: 'main',
};
const file = {
  file_name: 'main.py', file_path: 'src/main.py', size: 5, encoding: 'base64',
  content: 'aGVsbG8=', content_sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  ref: 'main', blob_id: SHA, commit_id: SHA, last_commit_id: SHA,
};
const commit = {
  id: SHA, short_id: SHA.slice(0, 8), title: 'Add docs',
  author_name: 'User 1', author_email: 'user1@example.test', authored_date: DATE,
  committer_name: 'User 1', committer_email: 'user1@example.test', committed_date: DATE,
  web_url: `${WEB}/-/commit/${SHA}`, parent_ids: [],
};
const issue = {
  id: 76, iid: 6, project_id: 4821, title: 'Crash on startup', description: 'It exits at once.',
  state: 'opened', author: user, assignees: [], labels: [], milestone: null,
  created_at: DATE, updated_at: DATE, closed_at: null, web_url: `${WEB}/-/issues/6`,
};
const mergeRequest = {
  ...issue, id: 99, iid: 12, title: 'Fix login', source_branch: 'fix-login', target_branch: 'main',
  diff_refs: { base_sha: SHA, head_sha: SHA, start_sha: SHA },
  merged_at: null, merge_commit_sha: null, web_url: `${WEB}/-/merge_requests/12`,
};

function answer(method, path) {
  if (path.includes('/repository/files/')) {
    // GitLab answers a file create or update with these two fields only.
    return method === 'GET' ? file : { file_path: 'src/main.py', branch: 'main' };
  }
  if (path.endsWith('/repository/commits')) return commit;
  if (path.endsWith('/repository/branches')) return { name: 'release-2.0', commit };
  if (path.endsWith('/issues')) return issue;
  if (path.endsWith('/merge_requests')) return mergeRequest;
  if (path.endsWith('/fork')) return { ...project, id: 4822, forked_from_project: project };
  if (path.endsWith('/projects')) return method === 'GET' ? [project] : project;
  return undefined;
}

export default async function okFetch(input, init = {}) {
  const isRequest = input && typeof input === 'object' && 'url' in input;
  const signal = init?.signal ?? (isRequest ? input.signal : undefined);
  signal?.throwIfAborted();
  const method = (init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase();
  const { pathname } = new URL(isRequest ? input.url : String(input));
  const body = answer(method, pathname);
  if (body === undefined) {
    return new globalThis.Response('{"message":"404 Not Found"}', { status: 404, statusText: 'Not Found' });
  }
  return new globalThis.Response(JSON.stringify(body), {
    status: method === 'POST' ? 201 : 200,
    headers: { 'Content-Type': 'application/json', 'X-Total': '1' },
  });
}

export const Headers = globalThis.Headers;
export const Request = globalThis.Request;
export const Response = globalThis.Response;
export const FormData = globalThis.FormData;

register('./ok-hooks.mjs', import.meta.url);
globalThis.fetch = okFetch;
