// Regression test: bad arguments must be answered with an error naming the
// offending field. Unknown arguments used to be silently ignored, and
// create_or_update_file blamed `commit_id`, a field of GitLab's response.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, '..', 'dist', 'index.js');
const helperPath = path.resolve(here, 'helpers', 'ok-upstream.mjs');

const CALL_TIMEOUT_MS = 10000;
const TEST_TIMEOUT_MS = 40000;
const UNKNOWN = 'nw_unknown_argument';

// Tool name, valid arguments, and the required string field to break.
const CALLS = [
  ['create_or_update_file', { project_id: 'p', file_path: 'f', content: 'c', commit_message: 'm', branch: 'b' }, 'project_id'],
  ['search_repositories', { search: 's' }, 'search'],
  ['create_repository', { name: 'r' }, 'name'],
  ['get_file_contents', { project_id: 'p', file_path: 'f' }, 'project_id'],
  ['push_files', { project_id: 'p', branch: 'b', files: [], commit_message: 'm' }, 'project_id'],
  ['create_issue', { project_id: 'p', title: 't' }, 'project_id'],
  ['create_merge_request', { project_id: 'p', title: 't', source_branch: 'a', target_branch: 'b' }, 'project_id'],
  ['fork_repository', { project_id: 'p' }, 'project_id'],
  ['create_branch', { project_id: 'p', branch: 'b' }, 'project_id'],
];

async function startServer(t) {
  const child = spawn(process.execPath, ['--import', helperPath, serverPath], {
    env: { ...process.env, GITLAB_PERSONAL_ACCESS_TOKEN: 'fake-token-for-tests' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill('SIGKILL'); });
  child.on('error', () => {});
  child.stdin.on('error', () => {}); // A dead server shows up as an unanswered request.
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });

  const pending = new Map();
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      pending.get(msg.id)?.(msg);
    }
  });

  let nextId = 0;
  const send = (obj) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
  const request = (method, params) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const finish = (settle, value) => {
        clearTimeout(timer);
        child.off('close', onClose);
        pending.delete(id);
        settle(value);
      };
      const fail = (why) => finish(reject, new Error(`${method}: ${why}; stderr: ${stderr}`));
      const onClose = () => fail('the server exited without an answer');
      const timer = setTimeout(() => fail(`no answer within ${CALL_TIMEOUT_MS} ms`), CALL_TIMEOUT_MS);
      child.once('close', onClose);
      pending.set(id, (msg) => finish(resolve, msg));
      send({ id, method, params });
    });
  };

  const init = await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'bad-args-test', version: '0.0.0' },
  });
  assert.ok(init.result, `initialize failed: ${JSON.stringify(init)}`);
  send({ method: 'notifications/initialized' });
  return request;
}

// The error text of an answer, or null for a success. A tool result with
// isError and a JSON-RPC error are both accepted ways to report a bad argument.
function errorText(msg) {
  if (msg.error) return String(msg.error.message);
  if (msg.result?.isError === true) {
    return (msg.result.content ?? []).map((c) => c.text ?? '').join('\n');
  }
  return null;
}

test('every tool answers bad arguments with an error naming the field', { timeout: TEST_TIMEOUT_MS }, async (t) => {
  const request = await startServer(t);

  const problems = [];
  for (const [name, valid, field] of CALLS) {
    const { [field]: _omitted, ...missing } = valid;
    const cases = [
      ['missing', field, missing],
      ['wrong-typed', field, { ...valid, [field]: 12345 }],
      ['unknown', UNKNOWN, { ...valid, [UNKNOWN]: 'x' }],
    ];
    for (const [kind, culprit, args] of cases) {
      const text = errorText(await request('tools/call', { name, arguments: args }));
      if (text === null) {
        problems.push(`${name}: ${kind} argument '${culprit}' was silently ignored`);
      } else if (!text.includes(culprit)) {
        problems.push(`${name}: ${kind} argument '${culprit}' gave an error that does not name it: ${text}`);
      }
      const alive = await request('tools/list', {});
      assert.ok(alive.result, `${name}: tools/list failed after a bad call: ${JSON.stringify(alive)}`);
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('create_or_update_file does not blame the response field commit_id on the caller', { timeout: TEST_TIMEOUT_MS }, async (t) => {
  const request = await startServer(t);
  const [name, valid] = CALLS[0];
  const text = errorText(await request('tools/call', { name, arguments: valid }));
  assert.equal(text, null, `valid arguments and a successful upstream answer gave an error: ${text}`);
});
