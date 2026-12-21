/** The subset of JSON Schema that the tools' input schemas use. */
export interface Schema {
  type: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: string[];
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

function checkObject(value: object, schema: Schema, path: string): void {
  const { properties = {}, required = [] } = schema;
  const pathTo = (name: string) => (path ? `${path}.${name}` : name);

  for (const name of required) {
    if (!Object.hasOwn(value, name)) {
      throw new Error(`Missing required argument '${pathTo(name)}'`);
    }
  }
  for (const [name, item] of Object.entries(value)) {
    if (!Object.hasOwn(properties, name)) {
      throw new Error(`Unknown argument '${pathTo(name)}'`);
    }
    checkValue(item, properties[name], pathTo(name));
  }
}

function checkValue(value: unknown, schema: Schema, path: string): void {
  const actual = typeOf(value);
  if (actual !== schema.type) {
    throw new Error(`Invalid argument '${path}': expected ${schema.type}, got ${actual}`);
  }
  if (schema.enum && !schema.enum.includes(value as string)) {
    throw new Error(`Invalid argument '${path}': expected one of ${schema.enum.join(", ")}`);
  }
  if (schema.type === "object") {
    checkObject(value as object, schema, path);
  }
  if (schema.items) {
    const { items } = schema;
    (value as unknown[]).forEach((item, index) => checkValue(item, items, `${path}[${index}]`));
  }
}

/** Throws an error naming the first argument that does not fit the tool's input schema. */
export function checkArguments(args: object, inputSchema: Schema): void {
  checkObject(args, inputSchema, "");
}
