// Loaded into the server's process with `node --import`. Every Maps API request
// is answered with the HTTP status in FAKE_UPSTREAM_STATUS. Nothing touches the
// network. The bodies never contain the status code, so a server that reports it
// must have looked at the response's status.
const STATUS = Number(process.env.FAKE_UPSTREAM_STATUS);
const BODY_KIND = process.env.FAKE_UPSTREAM_BODY;

const JSON_BODIES = {
  401: { status: "REQUEST_DENIED", error_message: "The provided API key is invalid." },
  404: { status: "NOT_FOUND", error_message: "The requested resource was not found." },
  429: {
    status: "OVER_QUERY_LIMIT",
    error_message: "You have exceeded your rate-limit for this API.",
  },
  500: { status: "UNKNOWN_ERROR", error_message: "An unknown error occurred on the server." },
};

globalThis.fetch = async (input, init) => {
  // The test counts these lines on stderr.
  process.stderr.write("[failing-upstream] request\n");
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();
  return BODY_KIND === "html"
    ? new Response("<!DOCTYPE html><title>Error</title><p>That's an error.</p>", {
        status: STATUS,
        headers: { "content-type": "text/html" },
      })
    : Response.json({ results: [], ...JSON_BODIES[STATUS] }, { status: STATUS });
};
