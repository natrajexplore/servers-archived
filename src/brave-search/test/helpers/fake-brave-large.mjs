// Loaded into the server's process with `node --import`. Replaces the Brave
// Search API with a fake that answers every web search with a very large body.
// Nothing here reaches the network.

const RESULT_COUNT = 12000;

const body = JSON.stringify({
  web: {
    results: Array.from({ length: RESULT_COUNT }, (_, i) => ({
      title: `Result ${i + 1}: an article about the query`,
      description: 'A short summary of the page, as Brave shows it under the link.',
      url: `https://example.test/articles/${i + 1}`,
    })),
  },
});

globalThis.fetch = async (input, init = {}) => {
  const signal = init.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();

  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== 'https://api.search.brave.com' || url.pathname !== '/res/v1/web/search') {
    throw new TypeError(`fake fetch: unexpected request to ${url}`);
  }

  // Answer on a later tick, as a real upstream would, unless aborted first.
  await new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, 5);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};
