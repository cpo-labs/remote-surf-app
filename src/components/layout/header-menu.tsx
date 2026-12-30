"use client";

import { CodeXml, LogOut, Menu, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog, Drawer } from "@/components/ui/dialog";
import { resetAccountAction } from "@/lib/account/actions";
import { signOut } from "@/lib/auth-client";
import { useT } from "@/lib/i18n/provider";

import { REPOSITORY_URL } from "./footer";

const ITEM =
  "flex w-full items-center gap-3 px-5 py-3.5 text-left text-sm font-medium hover:bg-sun/25";

export function HeaderMenu({ isSignedIn }: { isSignedIn: boolean }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="icon-button -mr-2 text-ink"
        aria-label={t("header.openMenu")}
        onClick={() => setOpen(true)}
      >
        <Menu className="size-6" strokeWidth={2.5} aria-hidden="true" />
      </button>

      <Drawer open={open} onOpenChange={setOpen} title={t("header.menu")}>
        <nav className="flex flex-col py-2">
          <a
            href={REPOSITORY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={ITEM}
          >
            <CodeXml className="size-4" aria-hidden="true" />
            {t("header.sourceCode")}
          </a>
          {isSignedIn ? (
            <>
              <button
                type="button"
                className={ITEM}
                onClick={() => {
                  setOpen(false);
                  void signOut().then(() => router.refresh());
                }}
              >
                <LogOut className="size-4" aria-hidden="true" />
                {t("header.signOut")}
              </button>
              <button
                type="button"
                className={`${ITEM} mt-2 border-t border-line text-danger`}
                onClick={() => {
                  setOpen(false);
                  setResetOpen(true);
                }}
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                {t("header.reset")}
              </button>
            </>
          ) : null}
        </nav>
      </Drawer>

      <ResetDialog open={resetOpen} onOpenChange={setResetOpen} />
    </>
  );
}

function ResetDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function reset() {
    startTransition(async () => {
      const result = await resetAccountAction();
      if (!result.ok) {
        setMessage(t("common.error", { error: result.error }));
      } else if (result.data.eventsFailed > 0) {
        setMessage(t("reset.leftovers", { count: result.data.eventsFailed }));
      } else {
        onOpenChange(false);
      }
    });
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("reset.title")}
      body={t("reset.body")}
      confirmLabel={isPending ? t("reset.running") : t("reset.confirm")}
      onConfirm={reset}
      busy={isPending}
    >
      {message ? (
        <p className="notice notice-error" role="alert">
          {message}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}
