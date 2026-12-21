// Regression test: when the GitLab API never answers, every tool must give up
// within 30 s and report the failure as an isError tool result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, '..', 'dist', 'index.js');
const helperPath = path.resolve(here, 'helpers', 'hang-upstream.mjs');

const HANG_LIMIT_MS = 30000;
const GRACE_MS = 8000;

const CALLS = [
  ['create_or_update_file', { project_id: 'p', file_path: 'f', content: 'c', commit_message: 'm', branch: 'b' }],
  ['search_repositories', { search: 's' }],
  ['create_repository', { name: 'r' }],
  ['get_file_contents', { project_id: 'p', file_path: 'f' }],
  ['push_files', { project_id: 'p', branch: 'b', files: [], commit_message: 'm' }],
  ['create_issue', { project_id: 'p', title: 't' }],
  ['create_merge_request', { project_id: 'p', title: 't', source_branch: 'a', target_branch: 'b' }],
  ['fork_repository', { project_id: 'p' }],
  ['create_branch', { project_id: 'p', branch: 'b' }],
];

function startServer() {
  const child = spawn(process.execPath, ['--import', helperPath, serverPath], {
    env: { ...process.env, GITLAB_PERSONAL_ACCESS_TOKEN: 'fake-token-for-tests' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const pending = new Map();
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let nextId = 0;
  const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n');
  const request = (method, params, timeoutMs) => {
    const id = nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ timedOut: true });
      }, timeoutMs);
      pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      send({ jsonrpc: '2.0', id, method, params });
    });
  };
  return { child, send, request, stderr: () => stderr };
}

test('every tool gives up on a hung upstream with an isError result within 30 s', { timeout: 55000 }, async (t) => {
  const srv = startServer();
  t.after(() => { if (srv.child.exitCode === null) srv.child.kill('SIGKILL'); });

  const init = await srv.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'upstream-hang-test', version: '0.0.0' },
  }, 10000);
  assert.ok(!init.timedOut && init.result, `initialize failed; stderr: ${srv.stderr()}`);
  srv.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

  const started = Date.now();
  const results = await Promise.all(CALLS.map(async ([name, args]) => {
    const res = await srv.request('tools/call', { name, arguments: args }, HANG_LIMIT_MS + GRACE_MS);
    return { name, res, elapsed: Date.now() - started };
  }));

  const problems = [];
  for (const { name, res, elapsed } of results) {
    if (res.timedOut) {
      problems.push(`${name}: no answer within ${(HANG_LIMIT_MS + GRACE_MS) / 1000} s of a hung upstream`);
    } else if (!res.result || res.result.isError !== true) {
      problems.push(`${name}: expected an isError tool result, got ${JSON.stringify(res).slice(0, 300)}`);
    } else if (elapsed > HANG_LIMIT_MS + GRACE_MS) {
      problems.push(`${name}: answered only after ${elapsed} ms`);
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});
