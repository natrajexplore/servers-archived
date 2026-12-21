// GitLabApiError names the HTTP status and says whether a retry makes sense.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GitLabApiError } from '../dist/errors.js';

const serverPath = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const helperUrl = new URL('./helpers/status-upstream.mjs', import.meta.url).href;

// The server exits by itself when its stdin closes, so its coverage is written in full.
test('a tool call answers an upstream error with its message as an isError result', () => {
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_repositories', arguments: { search: 's' } } };
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--import', helperUrl, serverPath], {
    env: { ...process.env, GITLAB_PERSONAL_ACCESS_TOKEN: 'fake-token-for-tests', FAKE_UPSTREAM_STATUS: '503' },
    input: JSON.stringify(call) + '\n',
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(status, 0, `the server did not exit cleanly; stderr: ${stderr}`);
  assert.deepEqual(JSON.parse(stdout).result, {
    content: [{ type: 'text', text: new GitLabApiError(503, 'Service Unavailable').message }],
    isError: true,
  });
});

for (const [status, statusText] of [[408, 'Request Timeout'], [429, 'Too Many Requests'], [500, 'Internal Server Error'], [503, 'Service Unavailable']]) {
  test(`${status} is reported as worth a later retry`, () => {
    const { message } = new GitLabApiError(status, statusText);
    assert.ok(message.startsWith(`GitLab API error: ${status} ${statusText}. `), message);
    assert.match(message, /retry later/);
  });
}

for (const [status, statusText] of [[400, 'Bad Request'], [401, 'Unauthorized'], [403, 'Forbidden'], [404, 'Not Found']]) {
  test(`${status} is reported as not worth a plain retry`, () => {
    const { message } = new GitLabApiError(status, statusText);
    assert.ok(message.startsWith(`GitLab API error: ${status} ${statusText}. `), message);
    assert.match(message, /Retrying the same call will not help/);
  });
}
