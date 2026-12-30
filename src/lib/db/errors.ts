import { SQLitePreparedQuery } from "drizzle-orm/sqlite-core";

/** Says that a query failed and why, but never which values it carried. */
export class DatabaseError extends Error {
  override name = "DatabaseError";
  readonly code: string | undefined;

  constructor(original: unknown) {
    const code = codeOf(original);
    super(code ? `Database error (${code})` : "Database error");
    this.code = code;
  }
}

function codeOf(error: unknown): string | undefined {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ("code" in e && typeof e.code === "string" && /^[A-Z_]+$/.test(e.code)) {
      return e.code;
    }
  }
  return undefined;
}

/**
 * Runs database work and replaces whatever it throws by a `DatabaseError`.
 * `onBusy` is called when the file was locked by another process.
 */
export async function withSafeErrors<T>(
  work: () => Promise<T>,
  onBusy: () => Promise<void>,
): Promise<T> {
  try {
    return await work();
  } catch (error: unknown) {
    if (error instanceof DatabaseError) throw error;
    // No `cause`: loggers print it, and with it the values.
    const safe = new DatabaseError(error);
    if (safe.code === "SQLITE_BUSY") await onBusy();
    throw safe;
  }
}

interface QueryRunner {
  queryWithCache(...args: unknown[]): Promise<unknown>;
}

/**
 * Drizzle puts all parameters of a failed query into the error message, which
 * includes session and Google tokens. better-auth and Next.js log such errors
 * themselves, so catching them in our own code is not enough. Drizzle has no
 * option for this, hence the patch of the one method that builds the error.
 */
export function hideQueryParameters(onBusy: () => Promise<void>): void {
  const prototype = SQLitePreparedQuery.prototype as unknown as QueryRunner;
  const original = prototype.queryWithCache;
  prototype.queryWithCache = function (...args) {
    return withSafeErrors(() => original.apply(this, args), onBusy);
  };
}
