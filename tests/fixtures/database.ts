import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll } from "vitest";

/**
 * Gives the test file its own empty database with all migrations applied.
 * Import everything that uses the database dynamically inside the tests:
 * `@/lib/db` connects as soon as it is loaded.
 */
export function setUpTestDatabase(): void {
  let directory: string;
  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "remote-surf-test-"));
    process.env.DATABASE_URL = `file:${join(directory, "test.db")}`;
    const { db } = await import("@/lib/db");
    await migrate(db, { migrationsFolder: "./src/lib/db/migrations" });
  });
  afterAll(() => {
    rmSync(directory, { recursive: true });
  });
}

export async function createUser(id: string): Promise<string> {
  const { db } = await import("@/lib/db");
  const { user } = await import("@/lib/db/schema");
  await db
    .insert(user)
    .values({ id, email: `${id}@test.local`, name: id, emailVerified: true });
  return id;
}
