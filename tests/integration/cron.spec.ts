import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();
afterEach(() => vi.unstubAllEnvs());

async function call(authorization?: string): Promise<Response> {
  const { GET } = await import("@/app/api/cron/sync/route");
  return GET(
    new NextRequest("http://localhost/api/cron/sync", {
      headers: authorization ? { authorization } : {},
    }),
  );
}

describe("/api/cron/sync", () => {
  it("stays closed without a configured secret", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
  });

  it("only accepts the right secret", async () => {
    vi.stubEnv("CRON_SECRET", "example");
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    const response = await call("Bearer example");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ users: 0, synced: 0, errors: [] });
  });
});
