import { createClient, type Client } from "@libsql/client";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";

import { hideQueryParameters, withSafeErrors } from "./errors";
import { secureDatabaseFile } from "./file.mjs";
import * as schema from "./schema";

const DEFAULT_DATABASE_URL = "file:./data/remote-surf.db";

/** How long to wait while another process writes, e.g. a migration. */
const BUSY_TIMEOUT_MS = 1_000;

/**
 * One driver for both targets: `file:` opens a local SQLite file, `libsql:`,
 * `https:` and `http:` talk to a hosted libSQL server such as Turso.
 */
function connect(): LibSQLDatabase<typeof schema> & { $client: Client } {
  const url = process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
  if (url.startsWith("file:")) {
    // Serverless file systems are wiped on every cold start. Failing here
    // beats silently losing all user data.
    if (
      process.env.VERCEL === "1" &&
      process.env.NEXT_PHASE !== "phase-production-build"
    ) {
      throw new Error(
        "DATABASE_URL points to a local file, which does not survive on Vercel. Use a libsql:// URL instead.",
      );
    }
    secureDatabaseFile(url);
  }
  const client = createClient({
    url,
    authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
    timeout: BUSY_TIMEOUT_MS,
  });
  const connected = drizzle(client, { schema });
  hideQueryParameters(() => reconnect(connected));
  return connected;
}

/**
 * After a "database is locked" the driver leaves the connection inside an open
 * transaction. Everything written later would seem to work and be lost.
 */
async function reconnect({ $client }: { $client: Client }): Promise<void> {
  await $client.reconnect();
}

// Next.js re-evaluates modules on hot reload. Reusing the connection avoids
// piling up open file handles during development.
const globalForDb = globalThis as { remoteSurfDb?: ReturnType<typeof connect> };

export const db = globalForDb.remoteSurfDb ?? connect();
if (process.env.NODE_ENV === "development") globalForDb.remoteSurfDb = db;

const BATCH_SIZE = 400;

/**
 * Executes many writes in as few round trips as possible. Each chunk is one
 * request and one transaction. Against a hosted database this turns a
 * forecast import from minutes into seconds.
 */
export async function runBatch(
  statements: ReadonlyArray<BatchItem<"sqlite">>,
): Promise<void> {
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    const [first, ...rest] = statements.slice(i, i + BATCH_SIZE);
    if (!first) continue;
    await withSafeErrors(
      () => db.batch([first, ...rest]),
      () => reconnect(db),
    );
  }
}
