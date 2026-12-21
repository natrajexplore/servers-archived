import { Tool } from "@modelcontextprotocol/sdk/types.js";

interface ArgumentSchema {
  properties: Record<string, { type: string }>;
  required?: string[];
}

// An empty string counts as missing: Slack needs a value for every required argument.
function isMissing(value: unknown): boolean {
  return value === undefined || value === "";
}

function findArgumentProblem(
  properties: ArgumentSchema["properties"],
  name: string,
  value: unknown,
): string[] {
  if (!Object.hasOwn(properties, name)) return [`Unknown argument: ${name}`];
  const { type } = properties[name];
  return typeof value === type ? [] : [`Invalid argument: ${name} must be a ${type}`];
}

// Rejects arguments that do not match the tool's input schema, naming every bad field.
export function assertValidArguments(tool: Tool, args: Record<string, unknown>): void {
  const { properties, required = [] } = tool.inputSchema as unknown as ArgumentSchema;
  const problems = [
    ...required
      .filter((name) => isMissing(args[name]))
      .map((name) => `Missing required argument: ${name}`),
    ...Object.entries(args).flatMap(([name, value]) =>
      findArgumentProblem(properties, name, value),
    ),
  ];
  if (problems.length > 0) throw new Error(problems.join("; "));
}
