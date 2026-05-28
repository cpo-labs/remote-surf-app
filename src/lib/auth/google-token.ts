import { and, desc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { account } from "@/lib/db/schema";

interface GoogleTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
}

/**
 * Reads the most recent Google account row for the user and refreshes the
 * access token if needed (or about to expire in <60s).
 */
export async function getGoogleAccessToken(
  userId: string,
): Promise<string | null> {
  const [row] = await db
    .select()
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "google")))
    .orderBy(desc(account.updatedAt))
    .limit(1);

  if (!row?.accessToken) return null;

  const now = Date.now();
  const expiresAt = row.accessTokenExpiresAt?.getTime();
  const needsRefresh = expiresAt ? expiresAt - now < 60_000 : false;

  if (!needsRefresh) return row.accessToken;

  if (!row.refreshToken) return row.accessToken;

  try {
    const refreshed = await refreshGoogleToken(row.refreshToken);
    await db
      .update(account)
      .set({
        accessToken: refreshed.accessToken,
        // Google may rotate the refresh token; persist new one or keep existing.
        refreshToken: refreshed.refreshToken ?? row.refreshToken,
        accessTokenExpiresAt: refreshed.expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(account.id, row.id));
    return refreshed.accessToken;
  } catch (error: unknown) {
    console.error("[google-token] refresh failed", error);
    return row.accessToken;
  }
}

async function refreshGoogleToken(refreshToken: string): Promise<GoogleTokens> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth credentials not configured");
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Token refresh failed: ${response.status} ${body}`);
  }

  const data = (await response.json()) as {
    access_token: string;
    expires_in?: number;
    refresh_token?: string;
  };

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_in
      ? new Date(Date.now() + data.expires_in * 1000)
      : undefined,
  };
}
