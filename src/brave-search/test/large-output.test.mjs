import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const FAKE_BRAVE = new URL('./helpers/fake-brave-large.mjs', import.meta.url).href;

const OUTPUT_LIMIT_CHARS = 50_000;
const REQUEST_TIMEOUT_MS = 15_000;

// Any reasonable wording that tells the reader the output is incomplete.
// None of these words occur in the fake upstream's data.
const TRUNCATION_LABEL =
  /truncat|omitted|shortened|trimmed|clipped|cut off|limited to|limit|too (?:large|long)|more results|showing/i;

/** Starts the built server over stdio, with the Brave API faked in its process. */
function startServer() {
  const child = spawn(process.execPath, ['--import', FAKE_BRAVE, SERVER], {
    env: { ...process.env, BRAVE_API_KEY: 'made-up-test-token' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close').catch(() => {});
  const pending = new Map();
  let stderr = '';
  let nextId = 0;

  const failAll = (reason) => {
    for (const { reject } of pending.values()) {
      reject(new Error(`${reason}; server stderr: ${stderr}`));
    }
  };
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  child.stdin.on('error', () => {}); // a dead server is reported by 'close'
  child.on('error', (error) => failAll(`server failed to start: ${error.message}`));
  child.on('close', (code, signal) => failAll(`server exited (code ${code}, signal ${signal})`));

  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.resolve(message);
  });

  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  return {
    notify: (method) => send({ method }),
    async request(method, params) {
      const id = nextId++;
      let timer;
      try {
        const message = await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          timer = setTimeout(
            () => reject(new Error(`no answer to ${method} in ${REQUEST_TIMEOUT_MS} ms; server stderr: ${stderr}`)),
            REQUEST_TIMEOUT_MS,
          );
          send({ id, method, params });
        });
        assert.equal(message.error, undefined, `${method} returned a protocol error`);
        return message.result;
      } finally {
        clearTimeout(timer);
        pending.delete(id);
      }
    },
    async stop() {
      child.kill('SIGKILL');
      await closed;
    },
  };
}

test('brave_web_search limits and labels a very large upstream body', { timeout: 45_000 }, async (t) => {
  const server = startServer();
  t.after(() => server.stop());

  await server.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'large-output-test', version: '0.0.0' },
  });
  server.notify('notifications/initialized');

  const result = await server.request('tools/call', {
    name: 'brave_web_search',
    arguments: { query: 'nightwright' },
  });
  const text = result.content.map((item) => item.text ?? '').join('');

  // The answer must still be useful: the first result survives.
  assert.ok(
    text.includes('https://example.test/articles/1\n'),
    `the first search result is missing from: ${text.slice(0, 300)}`,
  );
  // assert.ok with short messages, so a failure does not print the whole text.
  assert.ok(
    text.length <= OUTPUT_LIMIT_CHARS,
    `brave_web_search returned ${text.length} characters, over the ${OUTPUT_LIMIT_CHARS} limit`,
  );
  assert.ok(
    TRUNCATION_LABEL.test(text),
    `the shortened output does not say that it was truncated; it ends with: ${text.slice(-300)}`,
  );
});
