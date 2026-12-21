// Judges the text of an upstream error, without prescribing its wording.

const MENTIONS_RETRY = /\bretr(?:y|ie)|\bagain\b|\blater\b|\brepeat/i;
const REFUSES =
  /\b(?:not|no|non|never|cannot|false|fail|pointless|useless|unlikely)\b|n['’]t\b/i;
// "Retry only after fixing the key" also says that a plain retry is no use.
const NEEDS_A_FIX_FIRST = /\b(?:only|unless|until|before|once|then|after \w+ing)\b/i;
// "Do not retry immediately" still says that a later retry makes sense.
const ASKS_TO_WAIT = /\b(?:wait|later|until|before|immediately|seconds?|minutes?|moment)\b/i;

/** Lists what is missing from the error text for an upstream `status`. */
export function missingFrom(text, { status, retryable }) {
  const missing = [];
  if (!new RegExp(`\\b${status}\\b`).test(text)) {
    missing.push(`does not say what happened (${status})`);
  }

  const advice = text
    .replace(/not[\s_-]found/gi, "") // this "not" is no advice against a retry
    .split(/[.,;!?()\n]/)
    .filter((clause) => MENTIONS_RETRY.test(clause));
  const isClear = retryable
    ? advice.some((clause) => !REFUSES.test(clause) || ASKS_TO_WAIT.test(clause))
    : advice.some((clause) => REFUSES.test(clause) || NEEDS_A_FIX_FIRST.test(clause));
  if (!isClear) {
    missing.push(`does not say that a retry ${retryable ? "makes sense" : "will not help"}`);
  }
  return missing;
}
