"use client";

import { LogoMark } from "@/components/brand/logo";
import { signIn } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";


export function LoginCard() {
  const t = useT();

  async function handleSignIn() {
    await signIn.social({
      provider: "google",
      callbackURL: "/",
    });
  }

  return (
    <div className="w-full max-w-sm">
      {/* Polaroid-Card — kompakt gehalten, damit der Startbildschirm ohne
          Scrollen in einen Viewport passt. */}
      <div className="polaroid-card polaroid-card-rotate-l p-6 pt-9 flex flex-col items-center gap-4">
        {/* Logo-Stamp mit subtle pulse-Animation */}
        <span className="inline-flex size-12 items-center justify-center bg-[var(--stone)] dark:bg-white text-white dark:text-[var(--stone)] rounded-sm animate-rs-stamp-pulse origin-center -rotate-3">
          <LogoMark size={28} color="currentColor" showStoneDot={false} />
        </span>

        <div className="text-center flex flex-col gap-2">
          <h2 className="font-stencil text-2xl sm:text-3xl text-[var(--surf-deep)] dark:text-white leading-[0.95]">
            {t("loginCard.title")}
          </h2>
          <p className="font-brush text-base text-[var(--surf-deep)] dark:text-white/90 leading-snug inline-block -rotate-1">
            {t("loginCard.subtitle")}
          </p>
        </div>

        <button
          type="button"
          onClick={handleSignIn}
          className="ink-stamp w-full text-[14px]"
        >
          <GoogleIcon /> {t("loginCard.signIn")}
        </button>

        {/* Hinweis auf Googles "nicht verifiziert"-Warnscreen — die App
            laeuft in der Closed Beta unverifiziert, der User muss bewusst
            durch den Warnhinweis klicken. */}
        <div className="w-full border-l-[3px] border-[var(--volcom-yellow)] bg-[var(--volcom-yellow)]/10 px-3 py-2 text-left">
          <p className="text-[11px] leading-relaxed text-[var(--surf-deep)] dark:text-zinc-200">
            <span className="font-stencil tracking-wide">
              {t("loginCard.googleWarningLead")}
            </span>{" "}
            {t("loginCard.googleWarningBody")}
          </p>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-relaxed">
          {t("loginCard.privacy")}
        </p>
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z"
        fill="#4285F4"
      />
      <path
        d="M9 18c2.43 0 4.467-.806 5.956-2.184l-2.908-2.259c-.806.54-1.836.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"
        fill="#34A853"
      />
      <path
        d="M3.964 10.706A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.706V4.961H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.039l3.007-2.333z"
        fill="#FBBC05"
      />
      <path
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.961L3.964 7.294C4.672 5.167 6.656 3.58 9 3.58z"
        fill="#EA4335"
      />
    </svg>
  );
}
