import { afterEach, describe, expect, it, vi } from "vitest";

import { createUser, setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MINUTE_MS = 60_000;

async function saveLogin(
  userId: string,
  login: { expiresInMs: number; refreshToken?: string },
) {
  const { db } = await import("@/lib/db");
  const { account } = await import("@/lib/db/schema");
  await db.insert(account).values({
    id: userId,
    accountId: userId,
    providerId: "google",
    userId: await createUser(userId),
    accessToken: "old",
    refreshToken: login.refreshToken,
    accessTokenExpiresAt: new Date(Date.now() + login.expiresInMs),
  });
}

async function tokenOf(userId: string) {
  const { getGoogleAccessToken } = await import("@/lib/auth/google-token");
  return getGoogleAccessToken(userId);
}

describe("getGoogleAccessToken", () => {
  it("returns null without a login", async () => {
    expect(await tokenOf(await createUser("nobody"))).toBeNull();
  });

  it("uses a token that is still valid", async () => {
    await saveLogin("valid", { expiresInMs: 30 * MINUTE_MS });
    expect(await tokenOf("valid")).toBe("old");
  });

  it("refreshes an expired token once", async () => {
    await saveLogin("expired", { expiresInMs: -MINUTE_MS, refreshToken: "refresh" });
    const fetch = vi.fn(async () =>
      Response.json({ access_token: "new", expires_in: 3600 }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await tokenOf("expired")).toBe("new");
    expect(await tokenOf("expired")).toBe("new");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("asks for a new login when Google refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await saveLogin("revoked", { expiresInMs: -MINUTE_MS, refreshToken: "refresh" });
    vi.stubGlobal("fetch", async () => new Response(null, { status: 400 }));
    expect(await tokenOf("revoked")).toBeNull();
  });
});
