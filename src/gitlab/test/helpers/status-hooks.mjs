// Module resolve hook: send every `node-fetch` import to the failing fake.
const fake = new URL('./status-upstream.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'node-fetch') {
    return { url: fake, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
