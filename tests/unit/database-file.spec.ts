import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createClient } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { secureDatabaseFile } from "@/lib/db/file.mjs";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "remote-surf-file-"));
});
afterEach(() => rmSync(directory, { recursive: true }));

const modeOf = (path: string) => (statSync(path).mode & 0o777).toString(8);

describe.skipIf(process.platform === "win32")("database file", () => {
  it("is private after a migration, together with its folder", () => {
    const file = join(directory, "data", "new.db");
    execFileSync(process.execPath, ["scripts/migrate.mjs"], {
      env: { ...process.env, DATABASE_URL: `file:${file}` },
    });
    expect(modeOf(file)).toBe("600");
    expect(modeOf(join(directory, "data"))).toBe("700");
  });

  it("passes its mode on to the files SQLite adds", async () => {
    const file = join(directory, "wal.db");
    secureDatabaseFile(`file:${file}`);
    const client = createClient({ url: `file:${file}` });
    await client.execute("PRAGMA journal_mode = WAL");
    await client.execute("CREATE TABLE t (a)");
    expect([file, `${file}-wal`, `${file}-shm`].map(modeOf)).toEqual([
      "600",
      "600",
      "600",
    ]);
    client.close();
  });

  it("tightens existing files but leaves an existing folder alone", () => {
    const folder = join(directory, "shared");
    mkdirSync(folder);
    chmodSync(folder, 0o755);
    const files = ["old.db", "old.db-wal", "old.db-shm"].map((n) => join(folder, n));
    for (const file of files) {
      writeFileSync(file, "x");
      chmodSync(file, 0o644);
    }
    secureDatabaseFile(`file:${files[0]}`);
    expect(files.map(modeOf)).toEqual(["600", "600", "600"]);
    expect(modeOf(folder)).toBe("755");
  });
});
