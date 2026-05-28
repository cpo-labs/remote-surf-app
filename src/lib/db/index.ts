import Database from "better-sqlite3";
import { createClient } from "@libsql/client";
import { drizzle as drizzleBetterSqlite, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzleLibsql } from "drizzle-orm/libsql";
import path from "node:path";

import * as schema from "./schema";

// Driver-Switch via DATABASE_URL-Prefix:
//   file:./data/remote-surf.db   → lokales SQLite via better-sqlite3 (dev)
//   libsql://...turso.io         → Turso (hosted) via @libsql/client (prod)
//
// Schema bleibt in beiden Pfaden identisch — Turso ist API-kompatibel zu SQLite.
// Wir typen `db` als `BetterSQLite3Database<typeof schema>` weil der gesamte
// existierende Code gegen dieses Interface geschrieben wurde. `drizzle-orm/
// libsql` bietet eine binaerkompatible Query-API; der Type-Cast hier ist
// safe weil beide Drivers exakt dieselben SQL-Builder/Query-Methoden haben.
type DB = BetterSQLite3Database<typeof schema>;

const DATABASE_URL =
  process.env.DATABASE_URL ?? "file:./data/remote-surf.db";

/**
 * `true` wenn der Prozess gegen Turso/libsql laeuft. Aufrufer mit Schreib-
 * Pfaden, die mehrere Statements atomar absetzen wollen, MUESSEN das pruefen
 * (siehe `withMaybeTransaction`): better-sqlite3 erlaubt nur synchrone
 * Transaktions-Callbacks und wirft `TypeError: Transaction function cannot
 * return a promise` bei async-Callbacks, waehrend libsql genau das verlangt.
 */
export const isTurso =
  DATABASE_URL.startsWith("libsql:") || DATABASE_URL.startsWith("https:");

declare global {
  var __sqlite__: Database.Database | undefined;
  var __dbClient__: DB | undefined;
}

function buildDb(): DB {
  if (isTurso) {
    const client = createClient({
      url: DATABASE_URL,
      authToken: process.env.DATABASE_AUTH_TOKEN,
    });
    return drizzleLibsql(client, { schema }) as unknown as DB;
  }
  const dbPath = DATABASE_URL.replace(/^file:/, "") ||
    path.join(process.cwd(), "data", "remote-surf.db");
  const sqlite =
    globalThis.__sqlite__ ??
    (globalThis.__sqlite__ = new Database(dbPath));
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  return drizzleBetterSqlite(sqlite, { schema });
}

export const db: DB =
  globalThis.__dbClient__ ?? (globalThis.__dbClient__ = buildDb());
export { schema };

/**
 * Treiber-agnostischer Wrapper fuer atomare Schreib-Sequenzen:
 *   - Turso (libsql): `await db.transaction(async tx => ...)` — echte Tx.
 *   - better-sqlite3: ruft den Callback OHNE Transaktion mit `db` als Pseudo-
 *     Tx auf. Atomicity-Verlust ist im Single-User-MVP tolerierbar (siehe
 *     internal design notes — Race-Conditions sind explizit dokumentiert).
 *     Sobald wir hosted mehr als einen User haben, sollte das auf
 *     `db.transaction(sync cb)` mit synchroner Variante umgestellt werden.
 *
 * Aufrufer schreiben gegen die libsql-Async-API (`await tx.select()...all()`).
 * Unter better-sqlite3 sind `.all()/.run()` synchron — `await` auf einen
 * non-Promise Wert ist ein No-Op, also funktioniert das in beiden Pfaden.
 */
export async function withMaybeTransaction<T>(
  callback: (tx: DB) => Promise<T>,
): Promise<T> {
  if (isTurso) {
    return await db.transaction(async (tx) => callback(tx as unknown as DB));
  }
  return await callback(db);
}
