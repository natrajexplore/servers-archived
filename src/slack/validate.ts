// Checks tool arguments against the tool's input schema before any upstream call.
interface ToolSchema {
  name: string;
  inputSchema: { properties?: { [key: string]: unknown }; required?: string[] };
}

function typeMatches(value: unknown, type: unknown): boolean {
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  return type === undefined || typeof value === type;
}

// Throws an Error naming the first missing, unknown or wrong-typed argument.
export function validateArgs(
  schema: ToolSchema["inputSchema"],
  args: Record<string, unknown>,
): void {
  const properties = (schema.properties ?? {}) as Record<string, { type?: string }>;
  for (const field of schema.required ?? []) {
    if (args[field] === undefined) {
      throw new Error(`Missing required argument: ${field}`);
    }
  }
  for (const [field, value] of Object.entries(args)) {
    const property = properties[field];
    if (!property) throw new Error(`Unknown argument: ${field}`);
    if (!typeMatches(value, property.type)) {
      throw new Error(`Argument ${field} must be of type ${property.type}`);
    }
  }
}

// Validates arguments for the named tool; unknown tool names are left to the caller.
export function validateToolArgs(
  tools: ToolSchema[],
  name: string,
  args: Record<string, unknown>,
): void {
  const tool = tools.find((t) => t.name === name);
  if (tool) validateArgs(tool.inputSchema, args);
}
