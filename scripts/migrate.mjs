// Applies all pending migrations to the database in DATABASE_URL.
import { existsSync } from "node:fs";

import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

import { secureDatabaseFile } from "../src/lib/db/file.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.DATABASE_URL || "file:./data/remote-surf.db";
const isFile = url.startsWith("file:");
if (isFile) secureDatabaseFile(url);

const client = createClient({
  url,
  authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
});
if (isFile) await client.execute("PRAGMA journal_mode = WAL");
try {
  await migrate(drizzle(client), { migrationsFolder: "./src/lib/db/migrations" });
} catch (error) {
  if (!String(error.cause ?? error).includes("already exists")) throw error;
  console.error(
    "This database was created by version 0.1 and cannot be upgraded.\n" +
      "Move the file away or point DATABASE_URL to a new one, then try again.",
  );
  process.exit(1);
}
client.close();

console.log(`Database ready: ${isFile ? url : new URL(url).host}`);
