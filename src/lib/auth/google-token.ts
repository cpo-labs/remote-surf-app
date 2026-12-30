import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { account } from "@/lib/db/schema";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** Refresh a little early, so the token survives the whole sync. */
const REFRESH_MARGIN_MS = 60_000;

const tokenSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  /** Google sometimes rotates it. */
  refresh_token: z.string().optional(),
});

/** Valid access token, or null when the user has to sign in again. */
export async function getGoogleAccessToken(
  userId: string,
): Promise<string | null> {
  const [login] = await db
    .select()
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "google")))
    .orderBy(desc(account.updatedAt))
    .limit(1);
  if (!login?.accessToken) return null;

  const expiresAt = login.accessTokenExpiresAt?.getTime() ?? 0;
  if (expiresAt - Date.now() > REFRESH_MARGIN_MS) return login.accessToken;
  if (!login.refreshToken) return null;

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      refresh_token: login.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!response.ok) {
    console.error(`[google] token refresh failed with ${response.status}`);
    return null;
  }
  const token = tokenSchema.parse(await response.json());
  await db
    .update(account)
    .set({
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? login.refreshToken,
      accessTokenExpiresAt: new Date(Date.now() + token.expires_in * 1000),
      updatedAt: new Date(),
    })
    .where(eq(account.id, login.id));
  return token.access_token;
}
