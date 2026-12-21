// Loaded into the server's process with `node --import`. Every Maps API request
// succeeds at once with a canned body, whatever its parameters. Nothing touches
// the network.
const location = { lat: 1, lng: 1 };
const distance = { text: "1 km", value: 1000 };
const duration = { text: "1 min", value: 60 };
const place = {
  name: "Example Place",
  place_id: "example-place",
  formatted_address: "1 Example Street",
  geometry: { location },
  address_components: [],
  types: [],
};

const BODIES = {
  "/maps/api/geocode/json": { results: [place] },
  "/maps/api/place/textsearch/json": { results: [place] },
  "/maps/api/place/details/json": { result: place },
  "/maps/api/distancematrix/json": {
    origin_addresses: ["Example A"],
    destination_addresses: ["Example B"],
    rows: [{ elements: [{ status: "OK", duration, distance }] }],
  },
  "/maps/api/elevation/json": { results: [{ elevation: 1, location, resolution: 1 }] },
  "/maps/api/directions/json": {
    routes: [{ summary: "Example Route", legs: [{ distance, duration, steps: [] }] }],
  },
};

globalThis.fetch = async (input, init) => {
  // The test counts these lines on stderr.
  process.stderr.write("[canned-upstream] request\n");
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  const body = BODIES[pathname];
  return body
    ? Response.json({ status: "OK", ...body })
    : Response.json({ status: "NOT_FOUND" }, { status: 404 });
};
