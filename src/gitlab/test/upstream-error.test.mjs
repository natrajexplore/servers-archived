// Regression test: when the GitLab API answers 401, 404, 429 or 500, every tool
// must return an isError tool result (not a JSON-RPC protocol error) that says
// what happened and whether a retry makes sense.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const helperUrl = new URL('./helpers/status-upstream.mjs', import.meta.url).href;

const CALL_TIMEOUT_MS = 15000;
const TEST_TIMEOUT_MS = 45000;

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

// `says`: the text names the failure. `retry`: whether a later retry can work.
const STATUSES = [
  { status: 401, says: /401|unauthori[sz]ed/i, retry: false },
  { status: 404, says: /404|not found/i, retry: false },
  { status: 429, says: /429|too many requests|rate.?limit/i, retry: true },
  { status: 500, says: /500|internal server error/i, retry: true },
];

const MENTIONS_RETRY = /\bretr(y|ies|ied|ying|yable)\b|\btry(ing)?\b[^.]*\bagain\b/i;
// Any wording that qualifies or rules out a retry, e.g. "retrying will not help",
// "do not retry", "not retryable", "fix the token before retrying".
const DISCOURAGES = /\b(not|no|never|cannot|without|unless|until|before|unlikely|pointless|useless|non)\b|n['\u2019]t\b|\bonly (after|if|once)\b|\bretry(able)?\b\W+(false|no)\b/i;
// Wording that flatly rules a retry out; "do not retry immediately" is fine.
const RULES_OUT = /\bretrying (will not|won['\u2019]t|cannot|can['\u2019]t|does not|doesn['\u2019]t) (help|work|succeed)\b|\b(do not|don['\u2019]t) retry\s*([.;,!]|$)|\b(not|non)[- ]retryable\b/i;

async function startServer(t, status) {
  const child = spawn(process.execPath, ['--import', helperUrl, serverPath], {
    env: {
      ...process.env,
      GITLAB_PERSONAL_ACCESS_TOKEN: 'fake-token-for-tests',
      GITLAB_API_URL: 'https://gitlab.invalid/api/v4',
      FAKE_UPSTREAM_STATUS: String(status),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill('SIGKILL'); });
  child.on('error', () => {});
  child.stdin.on('error', () => {}); // A dead server shows up as an unanswered request.

  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });

  const pending = new Map();
  child.on('close', () => {
    for (const settle of [...pending.values()]) settle({ noAnswer: `the server exited; stderr: ${stderr}` });
  });
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      pending.get(msg.id)?.(msg);
    }
  });

  let nextId = 0;
  const send = (obj) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
  const request = (method, params) => new Promise((resolve) => {
    const id = nextId++;
    const settle = (msg) => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(msg);
    };
    const timer = setTimeout(
      () => settle({ noAnswer: `nothing within ${CALL_TIMEOUT_MS} ms; stderr: ${stderr}` }),
      CALL_TIMEOUT_MS,
    );
    pending.set(id, settle);
    send({ id, method, params });
  });

  const init = await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'upstream-error-test', version: '0.0.0' },
  });
  assert.ok(init.result, `initialize failed: ${JSON.stringify(init)}`);
  send({ method: 'notifications/initialized' });
  return request;
}

function findProblem(msg, { says, retry }) {
  if (msg.noAnswer) return `no answer: ${msg.noAnswer}`;
  if (msg.error) return `expected an isError tool result, got protocol error ${msg.error.code}: ${msg.error.message}`;
  if (msg.result?.isError !== true) return `expected an isError tool result, got ${JSON.stringify(msg.result)}`;

  const text = (msg.result.content ?? []).map((c) => c.text ?? '').join('\n');
  if (!says.test(text)) return `the error does not say what happened: ${text}`;
  if (!MENTIONS_RETRY.test(text)) return `the error does not say whether a retry makes sense: ${text}`;
  if (!retry && !DISCOURAGES.test(text.replace(/not found/gi, ''))) {
    return `the error should say that a plain retry will not help: ${text}`;
  }
  if (retry && RULES_OUT.test(text)) return `the error should say that a later retry can help: ${text}`;
  return null;
}

for (const expected of STATUSES) {
  const { status } = expected;
  test(`every tool answers an upstream ${status} with an isError result with retry advice`, { timeout: TEST_TIMEOUT_MS }, async (t) => {
    const request = await startServer(t, status);
    const answers = await Promise.all(CALLS.map(([name, args]) => request('tools/call', { name, arguments: args })));
    const problems = [];
    answers.forEach((msg, i) => {
      const problem = findProblem(msg, expected);
      if (problem) problems.push(`${CALLS[i][0]}: ${problem}`);
    });
    assert.equal(problems.length, 0, `upstream ${status}:\n${problems.join('\n')}`);
  });
}
