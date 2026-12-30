"use client";

import { signInWithGoogle } from "@/lib/auth-client";
import { useT } from "@/lib/i18n/provider";

export function LoginCard() {
  const t = useT();
  return (
    <div className="paper paper-taped flex flex-col gap-4 p-6 pt-8">
      <button type="button" onClick={signInWithGoogle} className="stamp">
        {t("landing.signIn")}
      </button>
      <p className="text-sm text-muted">{t("landing.scope")}</p>
      <p className="notice">
        <strong>{t("landing.unverifiedTitle")}</strong> {t("landing.unverified")}
      </p>
    </div>
  );
}
