import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const OUTPUT_LIMIT_CHARS = 50_000;
const LABEL = /\[Output truncated: showing the first (\d+) of (\d+) characters; the last entry may be incomplete\]$/;

/** Runs inside the server's process, before the server: fakes the Brave API. */
function fakeBrave() {
  // The clock jumps on every reading, so the server's rate limit never applies.
  let now = Date.now();
  Date.now = () => (now += 2000);

  const answers = {
    short: () => Response.json({ web: { results: [{ title: 'tt', description: 'd', url: 'https://example.test/' }] } }),
    // The two-letter title makes the cut fall in the middle of an emoji.
    large: () => Response.json({ web: { results: [{ title: 'tt', description: '😀'.repeat(50_000), url: 'u' }] } }),
    failing: () => new Response('x'.repeat(100_000), { status: 500 }),
  };
  globalThis.fetch = async (input, init = {}) => {
    init.signal?.throwIfAborted();
    return answers[new URL(input).searchParams.get('q')]();
  };
}

/** Makes one tool call and lets the server exit by itself, so its coverage is written. */
async function callTool(t, name, query) {
  const preload = `data:text/javascript,${encodeURIComponent(`(${fakeBrave})()`)}`;
  const child = spawn(process.execPath, ['--import', preload, SERVER], {
    env: { ...process.env, BRAVE_API_KEY: 'made-up-test-token' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => child.kill('SIGKILL'));
  const closed = once(child, 'close');

  let stdout = '';
  child.stdout.setEncoding('utf8');
  const answered = new Promise((resolve) => {
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.endsWith('\n')) resolve();
    });
  });
  const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { query } } };
  child.stdin.write(`${JSON.stringify(request)}\n`);
  await Promise.race([answered, closed]);
  child.stdin.end();
  await closed;

  const { isError, content } = JSON.parse(stdout).result;
  return { isError, text: content[0].text };
}

function assertTruncated(text) {
  assert.ok(text.length <= OUTPUT_LIMIT_CHARS, `${text.length} characters returned`);
  const label = LABEL.exec(text);
  assert.ok(label, `no truncation label; the output ends with: ${text.slice(-200)}`);
  assert.equal(Number(label[1]), text.length - label[0].length - 2);
  assert.ok(Number(label[2]) > OUTPUT_LIMIT_CHARS);
}

test('a short answer is returned unchanged', { timeout: 30_000 }, async (t) => {
  const { isError, text } = await callTool(t, 'brave_web_search', 'short');
  assert.equal(isError, false);
  assert.equal(text, 'Title: tt\nDescription: d\nURL: https://example.test/');
});

test('brave_local_search limits a large answer without splitting a character', { timeout: 30_000 }, async (t) => {
  const { isError, text } = await callTool(t, 'brave_local_search', 'large');
  assert.equal(isError, false);
  assertTruncated(text);
  assert.ok(text.includes('😀\n\n[Output truncated'), 'the cut split a surrogate pair');
});

test('a large upstream error body is limited and labelled', { timeout: 30_000 }, async (t) => {
  const { isError, text } = await callTool(t, 'brave_web_search', 'failing');
  assert.equal(isError, true);
  assert.match(text, /^Error: Brave API error: 500/);
  assertTruncated(text);
});
