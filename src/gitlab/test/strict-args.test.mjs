// Unknown arguments are rejected at every level, with a readable message, and
// valid calls still succeed. The server gets all requests at once and exits by
// itself when its stdin closes, so its coverage is written in full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const helperPath = fileURLToPath(new URL('./helpers/ok-upstream.mjs', import.meta.url));

function callTools(calls) {
  const requests = [
    ['initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'strict-args-test', version: '0.0.0' },
    }],
    ...calls.map(([name, args]) => ['tools/call', { name, arguments: args }]),
  ];
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--import', helperPath, serverPath], {
    env: { ...process.env, GITLAB_PERSONAL_ACCESS_TOKEN: 'fake-token-for-tests' },
    input: requests.map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n').join(''),
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(status, 0, `the server did not exit cleanly; stderr: ${stderr}`);
  const answers = new Map(stdout.trim().split('\n').map((line) => JSON.parse(line)).map((msg) => [msg.id, msg]));
  return calls.map((_, i) => answers.get(i + 1));
}

const push = (file) => ['push_files', { project_id: 'p', branch: 'b', commit_message: 'm', files: [file] }];

test('bad arguments give a readable error with the path to the field', () => {
  const answers = callTools([
    ['search_repositories', { search: 's', extra: 1 }],
    push({ file_path: 'f', content: 'c', extra: 1 }),
    push({ file_path: 'f' }),
  ]);
  assert.deepEqual(answers.map((a) => a.error?.message), [
    "Invalid arguments: Unrecognized key(s) in object: 'extra'",
    "Invalid arguments: files.0: Unrecognized key(s) in object: 'extra'",
    'Invalid arguments: files.0.content: Required',
  ]);
});

test('valid calls with optional arguments still succeed', () => {
  const answers = callTools([
    ['search_repositories', { search: 's', page: 2, per_page: 5 }],
    ['create_or_update_file', {
      project_id: 'p', file_path: 'f', content: 'c', commit_message: 'm', branch: 'b', previous_path: 'old',
    }],
    push({ file_path: 'f', content: 'c' }),
  ]);
  for (const answer of answers) assert.ok(answer.result && !answer.result.isError, JSON.stringify(answer));
  assert.deepEqual(JSON.parse(answers[1].result.content[0].text), { file_path: 'src/main.py', branch: 'main' });
});
