import { z } from "zod";
import { GitHubReplyError } from "./errors.js";

const MAX_FIELDS_NAMED = 10;

/** The paths of the fields at fault, with those of each alternative of a union. */
function faultyFields(issues: z.ZodIssue[]): string[] {
  return issues
    .flatMap((issue) =>
      issue.code === "invalid_union"
        ? issue.unionErrors.flatMap((error) => faultyFields(error.issues))
        : [issue.path.join(".")]
    )
    .filter((path) => path !== "");
}

function describeFault(error: z.ZodError): string {
  const fields = faultyFields(error.issues);
  if (fields.length === 0) {
    return "it does not have the expected structure";
  }
  const named = fields.slice(0, MAX_FIELDS_NAMED).join(", ");
  const unnamed = fields.length - MAX_FIELDS_NAMED;
  return `missing or unexpected fields: ${named}${unnamed > 0 ? ` and ${unnamed} more` : ""}`;
}

/** Checks a reply from GitHub, so that a fault in it is not taken for a fault in the tool's input. */
export function parseReply<S extends z.ZodTypeAny>(schema: S, reply: unknown): z.infer<S> {
  const result = schema.safeParse(reply);
  if (!result.success) {
    throw new GitHubReplyError(describeFault(result.error));
  }
  return result.data;
}
