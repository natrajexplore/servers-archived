// Module resolution hook: redirect `node-fetch` to a fake that never answers.
const fakeUrl = new URL("./fake-node-fetch.mjs", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "node-fetch") {
    return { url: fakeUrl, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
