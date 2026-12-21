// Module resolve hook: send every `node-fetch` import to the hanging fake.
const fake = new URL('./hang-fetch.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'node-fetch') {
    return { url: fake, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
