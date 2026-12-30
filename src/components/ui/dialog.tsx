"use client";

import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";

import { useT } from "@/lib/i18n/provider";
import { cn } from "@/lib/utils";

const BACKDROP =
  "fixed inset-0 z-50 bg-ink/60 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0";

/** Question with two answers. Sits at the bottom edge on phones. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  onConfirm,
  busy = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  busy?: boolean;
  /** Extra line above the buttons, e.g. an error. */
  children?: React.ReactNode;
}) {
  const t = useT();
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={BACKDROP} />
        <BaseDialog.Popup
          className={cn(
            "paper paper-taped fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-md flex-col gap-4 p-6 pt-8 shadow-stamp transition duration-200",
            "mb-[env(safe-area-inset-bottom)] sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2",
            "data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0",
          )}
        >
          <BaseDialog.Title className="block-title text-xl leading-tight">
            {title}
          </BaseDialog.Title>
          <BaseDialog.Description className="text-sm text-muted">
            {body}
          </BaseDialog.Description>
          {children}
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <BaseDialog.Close className="stamp stamp-outline" disabled={busy}>
              {t("common.cancel")}
            </BaseDialog.Close>
            <button
              type="button"
              className="stamp stamp-danger"
              onClick={onConfirm}
              disabled={busy}
            >
              {confirmLabel}
            </button>
          </div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** Panel that slides in from the right edge. */
export function Drawer({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={BACKDROP} />
        <BaseDialog.Popup className="fixed inset-y-0 right-0 z-50 flex w-72 max-w-[85vw] flex-col border-l-3 border-ink bg-paper pt-[env(safe-area-inset-top)] transition-transform duration-200 data-ending-style:translate-x-full data-starting-style:translate-x-full">
          <div className="flex h-16 items-center justify-between border-b border-line px-5">
            <BaseDialog.Title className="block-title text-base">
              {title}
            </BaseDialog.Title>
            <BaseDialog.Close
              className="icon-button -mr-2"
              aria-label={t("common.close")}
            >
              <X className="size-5" strokeWidth={3} aria-hidden="true" />
            </BaseDialog.Close>
          </div>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
