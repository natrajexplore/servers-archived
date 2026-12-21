import { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

// Leaves room for the label below 50,000 characters in total.
const MAX_JSON_CHARS = 49_000;

function limitText(text: string): string {
  if (text.length <= MAX_JSON_CHARS) return text;
  // Drops half of a surrogate pair (an emoji, say) left at the cut.
  const kept = text.slice(0, MAX_JSON_CHARS).replace(/[\uD800-\uDBFF]$/, "");
  return `${kept}\n[Truncated: showing the first ${kept.length} of ${text.length} characters of Slack's answer, so the JSON above is incomplete. If the tool takes a limit, ask again with a smaller one.]`;
}

// Turns Slack's answer into a tool result, limited in size and labelled when cut.
export function textResult(response: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: limitText(JSON.stringify(response)) }],
  };
}
