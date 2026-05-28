"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { LogoLockup } from "@/components/brand/logo";
import { HeaderMenu } from "@/components/layout/header-menu";
import { LocaleSwitcher } from "@/components/layout/header-locale-switcher";
import { Button } from "@/components/ui/button";
import { signIn, useSession } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";

export function Header() {
  const t = useT();
  const pathname = usePathname();
  const { data: session, isPending } = useSession();

  async function handleSignIn() {
    await signIn.social({
      provider: "google",
      callbackURL: "/",
    });
  }

  return (
    /*
     * sticky top-0: Header bleibt beim Scrollen sichtbar.
     * pt-[env(safe-area-inset-top)]: Verhindert, dass der Header auf iPhones
     * mit Notch (viewport-fit=cover) unter die Statusleiste rutscht.
     * Auf Geräten ohne Notch ist der Inset 0 — kein sichtbarer Effekt.
     * z-30: unterhalb von Drawern/Dialogen (z-40/z-50), aber über Page-Content.
     */
    <header
      className="sticky top-0 z-30 w-full border-b-[3px] border-[var(--stone)] dark:border-white/20 bg-white dark:bg-zinc-950 supports-[backdrop-filter]:bg-white/95 supports-[backdrop-filter]:dark:bg-zinc-950/90 backdrop-blur pt-[env(safe-area-inset-top)]"
    >
      <div className="max-w-6xl mx-auto px-2 sm:px-6 h-14 sm:h-16 flex items-center gap-2">

        {/* --- Links: Hamburger (nur wenn Session-State bekannt) --- */}
        <div className="flex items-center shrink-0">
          {!isPending && (
            <HeaderMenu isLoggedIn={!!session?.user} />
          )}
        </div>

        {/* --- Mitte/Links: Logo --- */}
        <div className="flex-1 flex items-center min-w-0">
          <Link
            href="/"
            className="hover-wiggle flex items-center gap-2 text-[var(--surf-deep)] dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] rounded-sm"
            aria-label={t("header.homeAriaLabel")}
          >
            {/* Logo: auf Mobile kompakter (sm-Size), ab `sm` volle md-Size —
                schafft Platz fuer Hamburger + Sprachschalter + Login auf
                schmalen Viewports. */}
            <span className="inline-flex sm:hidden">
              <LogoLockup size="sm" />
            </span>
            <span className="hidden sm:inline-flex">
              <LogoLockup size="md" />
            </span>
            <span className="hidden sm:inline-flex items-center ml-1 px-2 py-1 font-stencil text-[9px] tracking-[0.18em] text-[var(--stone)] dark:text-white bg-[var(--volcom-yellow)]/95 -rotate-2 shadow-[1px_2px_0_rgba(10,10,10,0.18)]">
              {t("header.miniMvpBadge")}
            </span>
          </Link>
        </div>

        {/* --- Rechts: Sprachschalter + Account-Bereich/Login-Button --- */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <LocaleSwitcher />
          {isPending ? (
            /* Skeleton damit kein Layout-Shift beim Laden */
            <div className="h-7 w-16 rounded bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
          ) : session?.user ? (
            <AccountCompact
              imageUrl={session.user.image ?? null}
              displayName={session.user.name ?? session.user.email}
              email={session.user.email}
            />
          ) : pathname === "/" ? (
            // Landing-Page: kein Header-Login-Button — die grosse Login-Karte
            // traegt den Login, und der Sprachschalter bekommt den Platz.
            null
          ) : (
            <Button onClick={handleSignIn} size="sm">
              <span className="sm:hidden">{t("header.signInShort")}</span>
              <span className="hidden sm:inline">
                {t("header.signInGoogle")}
              </span>
            </Button>
          )}
        </div>

      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Account-Bereich (Avatar + Name, kompakt)                            */
/* ------------------------------------------------------------------ */

/**
 * Zeigt Avatar + Display-Name im Header, kompakt.
 * Bei 320px nur Avatar sichtbar (Name via sm:-Breakpoint).
 * Kein Klick-Handler — Aktionen sind im Hamburger-Menü.
 */
function AccountCompact({
  imageUrl,
  displayName,
  email,
}: {
  imageUrl: string | null;
  displayName: string;
  email: string;
}) {
  return (
    <div
      className="flex items-center gap-2"
      title={email}
    >
      <UserAvatar imageUrl={imageUrl} displayName={displayName} />
      {/* Name nur ab 400px, um 320px-Overflow zu vermeiden */}
      <span className="hidden [@media(min-width:400px)]:inline text-sm text-zinc-700 dark:text-zinc-300 truncate max-w-[120px]">
        {displayName}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* UserAvatar (unverändert aus vorherigem header.tsx übernommen)       */
/* ------------------------------------------------------------------ */

/**
 * Avatar mit drei Stufen:
 *   1. Google-Profilbild via `<img>` + `referrerPolicy="no-referrer"`. Google
 *      rejectet `lh3.googleusercontent.com`-Requests mit fremdem Referer mit
 *      403 — `no-referrer` erzwingt einen Request ohne Referer-Header, was
 *      Google immer erlaubt.
 *   2. Wenn das Bild trotzdem nicht lädt (oder kein image-URL existiert),
 *      Initialen-Kreis aus dem Anzeigenamen.
 *   3. Default-Initiale `?` wenn der Name leer ist.
 *
 * Wir gehen bewusst auf native `<img>` statt `next/image`: das Optimizer-
 * Routing braucht eine `remotePatterns`-Whitelist, und ein onError-Fallback
 * lässt sich auf `next/image` nicht zuverlässig setzen.
 */
function UserAvatar({
  imageUrl,
  displayName,
}: {
  imageUrl: string | null;
  displayName: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = getInitials(displayName);

  if (imageUrl && !imageFailed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imageUrl}
        alt={displayName}
        width={28}
        height={28}
        referrerPolicy="no-referrer"
        onError={() => setImageFailed(true)}
        className="size-7 rounded-full object-cover"
      />
    );
  }

  return (
    <div
      aria-label={displayName}
      className="size-7 rounded-full bg-[var(--surf-deep)] dark:bg-zinc-700 text-white text-[11px] font-stencil tracking-wider flex items-center justify-center"
    >
      {initials}
    </div>
  );
}

function getInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  // Akzentzeichen sind echte Buchstaben — Surf-Zielgruppe Iberer/Franzosen
  // hat "Óscar", "Émile", "José". Wir akzeptieren via `\p{L}` jedes Unicode-
  // Letter, splittet also nur auf Whitespace/Interpunktion/Digits.
  //   "José García"        → ["José", "García"]     → "JG"
  //   "Óscar"              → ["Óscar"]              → "Ó"
  //   "foo.bar@gmail.com"  → ["foo", "bar", "gmail", "com"] → "FB"
  //   "@@@"                → []                     → "@" als Fallback
  const parts = trimmed.split(/[^\p{L}]+/u).filter(Boolean);
  if (parts.length === 0) return trimmed[0]!.toUpperCase();
  const first = parts[0]![0]!;
  const second = parts[1]?.[0] ?? "";
  return (first + second).toUpperCase();
}
