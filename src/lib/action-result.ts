/** Return shape of every server action: errors are values, never thrown. */
export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/**
 * Text of an error for users and logs. Errors that carry a database query are
 * replaced, wherever they sit in the chain: their text contains the values,
 * tokens included. lib/db/errors.ts already prevents them, this is the net.
 */
export function errorMessage(error: unknown, fallback = "Unknown error"): string {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ("params" in e || /^Failed query:/.test(e.message)) return "Database error";
  }
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

/** Runs `work` and turns anything it throws into a failed `ActionResult`. */
export async function toActionResult<T>(
  fallback: string,
  work: () => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error: unknown) {
    return { ok: false, error: errorMessage(error, fallback) };
  }
}
