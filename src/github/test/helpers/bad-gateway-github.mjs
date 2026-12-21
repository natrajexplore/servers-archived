// Loaded into the server's process with `node --import`. Replaces
// globalThis.fetch with a fake GitHub, so no request leaves the machine.
// Every request is answered with a gateway's 502 HTML page.

const PAGE = `<!DOCTYPE html>
<html>
<head><title>502 Bad Gateway</title></head>
<body>
<center><h1>502 Bad Gateway</h1></center>
<hr><center>nginx</center>
</body>
</html>
`;

globalThis.fetch = async (input, init = {}) => {
  const signal = init.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();
  return new Response(PAGE, {
    status: 502,
    statusText: "Bad Gateway",
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
};
