// Starts the app in demo mode: no Google account, no API keys.
// Usage: npm run demo [-- --port 4000]
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { port: { type: "string", short: "p", default: "3000" } },
});
const url = `http://localhost:${values.port}`;

// The demo always starts from a clean database of its own. Your real
// database and .env.local stay untouched: these variables win over the file.
const env = {
  ...process.env,
  DEMO_MODE: "true",
  DATABASE_URL: "file:./data/demo.db",
  DATABASE_AUTH_TOKEN: "",
  BETTER_AUTH_URL: url,
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  NEXT_TELEMETRY_DISABLED: "1",
};
for (const suffix of ["", "-wal", "-shm"]) {
  rmSync(`./data/demo.db${suffix}`, { force: true });
}

function run(args) {
  return spawn(process.execPath, args, { env, stdio: "inherit" });
}

run(["scripts/migrate.mjs"]).on("exit", (code) => {
  if (code !== 0) process.exit(code ?? 1);
  console.log(`\n  Demo: open ${url} and click "Open the demo".\n`);
  const server = run([
    "node_modules/next/dist/bin/next",
    "dev",
    "--port",
    values.port,
  ]);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.kill(signal));
  }
  server.on("exit", (serverCode) => process.exit(serverCode ?? 0));
});
