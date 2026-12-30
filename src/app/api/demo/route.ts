import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { user } from "@/lib/db/schema";
import { isDemoMode, parseDemoScenario } from "@/lib/demo/mode";
import { seedDemo } from "@/lib/demo/seed";
import { parseAcceptLanguage } from "@/lib/i18n/accept-language";
import { updateSettings } from "@/lib/settings/repository";

const DEMO_LOGIN = {
  name: "Demo Surfer",
  email: "demo@example.com",
  // Not a secret: this login only exists while demo mode is on.
  password: "local-demo-only",
};

/** Signs the visitor in as the demo user. 404 outside of demo mode. */
export async function GET(request: NextRequest): Promise<Response> {
  if (!isDemoMode()) return new NextResponse("Not found", { status: 404 });

  const [existing] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, DEMO_LOGIN.email))
    .limit(1);
  const login = existing
    ? await auth.api.signInEmail({ body: DEMO_LOGIN, asResponse: true })
    : await auth.api.signUpEmail({ body: DEMO_LOGIN, asResponse: true });
  if (!login.ok) return new NextResponse("Demo login failed", { status: 500 });

  const { user: demoUser } = (await login.json()) as { user: { id: string } };
  // Everybody shares the demo user, so the last visitor's language must go.
  await updateSettings(demoUser.id, {
    locale: parseAcceptLanguage(request.headers.get("accept-language")),
  });
  await seedDemo(
    demoUser.id,
    parseDemoScenario(request.nextUrl.searchParams.get("state")),
  );

  const response = NextResponse.redirect(new URL("/", request.url));
  for (const cookie of login.headers.getSetCookie()) {
    response.headers.append("set-cookie", cookie);
  }
  return response;
}
