// Module resolve hook: send every `node-fetch` import to the answering fake.
const fake = new URL('./ok-upstream.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'node-fetch') {
    return { url: fake, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
