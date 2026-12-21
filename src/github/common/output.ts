// The most characters of data in one tool result; the label comes on top.
export const OUTPUT_LIMIT_CHARS = 40_000;

type TextResult = { content: { type: string; text: string }[] };

function limitText(text: string): string {
  if (text.length <= OUTPUT_LIMIT_CHARS) {
    return text;
  }
  // Do not leave half of a surrogate pair at the cut.
  const start = text.slice(0, OUTPUT_LIMIT_CHARS).replace(/[\uD800-\uDBFF]$/, "");
  return (
    `${start}\n\n[Output truncated: showing the first ${start.length} of ${text.length} characters. ` +
    "To see less at a time, ask for fewer results per page or a narrower query where the tool allows it.]"
  );
}

/** Cuts the texts of a tool result to the output limit and labels those it cut. */
export function limitOutput<T extends TextResult>(result: T): T {
  return {
    ...result,
    content: result.content.map((part) => ({ ...part, text: limitText(part.text) })),
  };
}
