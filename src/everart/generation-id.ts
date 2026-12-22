// Returns the id of the first generation the EverArt API created, or throws a
// clear error when the upstream answered with no generations.
export function firstGenerationId(generations: unknown): string {
  const first = Array.isArray(generations) ? generations[0] : undefined;
  const id = first?.id;
  if (!id) {
    throw new Error(
      "EverArt returned no generations for this request; nothing was generated. Try again or use a different prompt or model.",
    );
  }
  return String(id);
}
