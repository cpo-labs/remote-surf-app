import { chmodSync, closeSync, existsSync, mkdirSync, openSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Plain JavaScript, because scripts/migrate.mjs uses it without a build step.

/**
 * Creates the file behind a `file:` URL so that only the current user can read
 * it: it holds the Google tokens of all users. SQLite gives its -wal and -shm
 * files the same mode. Files that already exist are tightened as well, folders
 * that already exist are left alone.
 *
 * @param {string} url
 */
export function secureDatabaseFile(url) {
  const file = resolve(url.replace(/^file:/, "").replace(/\?.*$/, ""));
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  closeSync(openSync(file, "a", 0o600));
  for (const path of [file, `${file}-wal`, `${file}-shm`]) {
    if (!existsSync(path) || (statSync(path).mode & 0o077) === 0) continue;
    try {
      chmodSync(path, 0o600);
    } catch {
      console.warn(`[db] ${path} is readable for other users. Run: chmod 600`);
    }
  }
}
