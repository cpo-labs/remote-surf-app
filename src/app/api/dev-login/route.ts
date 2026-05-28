import { NextResponse, type NextRequest } from "next/server";

import { auth } from "@/lib/auth";
import {
  TEST_USER_EMAIL,
  TEST_USER_NAME,
  TEST_USER_PASSWORD,
  isDevLoginEnabled,
  parseDevLoginState,
} from "@/lib/dev/flag";
import { getTestUserId, seedTestUserState } from "@/lib/dev/seed";

/**
 * Dev-Test-Login — loggt lokal als Test-User ein, OHNE Google-OAuth.
 *
 * `GET /api/dev-login?state=dashboard|onboarding|spot-wizard`
 *
 * Ablauf:
 *   1. Harter Guard — auf Production / Vercel / ohne Env-Flag: 404.
 *   2. Test-User einmalig per better-auth email/password anlegen.
 *   3. App-Zustand fuer den gewaehlten Test-Pfad seeden.
 *   4. Echte better-auth Session erzeugen (signiertes Session-Cookie).
 *   5. Redirect auf "/" mit dem Session-Cookie.
 *
 * Die Session laeuft komplett ueber better-auth — das Session-Cookie wird
 * also korrekt signiert, kein manuelles Cookie-Basteln.
 */
export async function GET(request: NextRequest): Promise<Response> {
  // Guard: niemals ausserhalb der lokalen Dev-Umgebung.
  if (!isDevLoginEnabled()) {
    return new NextResponse("Not found", { status: 404 });
  }

  const state = parseDevLoginState(request.nextUrl.searchParams.get("state"));

  // 1. Test-User sicherstellen (nur beim ersten Aufruf angelegt).
  let userId = await getTestUserId();
  if (userId === null) {
    const signUp = await auth.api.signUpEmail({
      body: {
        email: TEST_USER_EMAIL,
        password: TEST_USER_PASSWORD,
        name: TEST_USER_NAME,
      },
      asResponse: true,
    });
    if (!signUp.ok) {
      return new NextResponse("Dev-Login: Test-User-Anlage fehlgeschlagen", {
        status: 500,
      });
    }
    userId = await getTestUserId();
  }
  if (userId === null) {
    return new NextResponse(
      "Dev-Login: Test-User konnte nicht angelegt werden",
      { status: 500 },
    );
  }

  // 2. App-Zustand fuer den gewuenschten Test-Pfad seeden.
  await seedTestUserState(userId, state);

  // 3. Echte better-auth Session erzeugen. `asResponse` liefert eine Response
  //    mit dem signierten Session-Cookie im Set-Cookie-Header.
  const signIn = await auth.api.signInEmail({
    body: { email: TEST_USER_EMAIL, password: TEST_USER_PASSWORD },
    asResponse: true,
  });

  if (!signIn.ok) {
    return new NextResponse("Dev-Login: sign-in fehlgeschlagen", {
      status: 500,
    });
  }

  // 4. Redirect auf "/" — Session-Cookie aus dem signIn-Response uebernehmen.
  const redirect = NextResponse.redirect(new URL("/", request.url));
  for (const cookie of signIn.headers.getSetCookie()) {
    redirect.headers.append("set-cookie", cookie);
  }
  return redirect;
}
