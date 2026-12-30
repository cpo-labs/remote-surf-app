import Link from "next/link";

import { Logo } from "@/components/brand/logo";
import { t, type Locale } from "@/lib/i18n/dict";

import { HeaderMenu } from "./header-menu";
import { LocaleSwitch } from "./locale-switch";

export function Header({
  locale,
  user,
  isDemo,
}: {
  locale: Locale;
  user: { name: string; email: string; image?: string | null } | null;
  isDemo: boolean;
}) {
  return (
    <header className="sticky top-0 z-30 border-b-3 border-ink bg-paper pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:h-16 lg:px-6">
        <Link href="/" aria-label={t(locale, "header.home")}>
          <Logo />
        </Link>
        {isDemo ? (
          <span className="-rotate-2 bg-sun px-2 py-1 font-block text-[10px] leading-none uppercase">
            {t(locale, "header.demo")}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-3">
          <LocaleSwitch />
          {user ? <Avatar name={user.name || user.email} image={user.image} /> : null}
          <HeaderMenu isSignedIn={user !== null} />
        </div>
      </div>
    </header>
  );
}

function Avatar({ name, image }: { name: string; image?: string | null }) {
  const initials = name
    .split(/[^\p{L}]+/u)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  return (
    <span
      title={name}
      className="relative hidden size-8 items-center justify-center overflow-hidden bg-ink font-label text-xs font-semibold text-paper sm:flex"
    >
      {initials}
      {image ? (
        // Google rejects requests that carry a foreign referrer. If the picture
        // does not load, the initials underneath stay visible.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 size-full object-cover text-transparent"
        />
      ) : null}
    </span>
  );
}
