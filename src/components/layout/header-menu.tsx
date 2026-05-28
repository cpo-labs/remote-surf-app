"use client";

import { Menu, X, LogOut, RotateCcw, GitFork } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { resetAccountAction } from "@/lib/account/actions";
import { signOut } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";

type ResetFeedback =
  | { kind: "idle" }
  | { kind: "success"; message: string }
  | { kind: "error"; message: string };

interface HeaderMenuProps {
  /** Wenn false, zeigt das Menü keinen eingeloggten Bereich. */
  isLoggedIn: boolean;
}

/**
 * Hamburger-Menü-Button + Slide-in-Drawer (von rechts, Mobile-first).
 *
 * Enthält: Sprache-Toggle, GitHub und — nur eingeloggt — Account-Reset
 * (destruktiv) + Logout.
 *
 * WICHTIG — Portal: Backdrop und Drawer werden per `createPortal` direkt nach
 * `document.body` gerendert, NICHT in den `<header>`. Der Header hat
 * `backdrop-blur` (= `backdrop-filter`), was ihn zum Containing-Block für
 * `position: fixed`-Nachkommen macht — ein im Header gerenderter Drawer mit
 * `h-full` würde dann nur header-hoch (~56px) statt viewport-hoch. Der Portal
 * hebt Drawer + Backdrop aus diesem Containing-Block heraus.
 *
 * Fokus-Handling: beim Öffnen Fokus auf Close-Button, Escape schließt, Tab
 * bleibt im Drawer gefangen (Fokus-Trap), beim Schließen Fokus zurück auf
 * den Hamburger-Button.
 */
export function HeaderMenu({ isLoggedIn }: HeaderMenuProps) {
  const t = useT();
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  // Drawer schließen + Fokus zurück auf Hamburger
  function closeDrawer() {
    setDrawerOpen(false);
    // Fokus zurück zum Auslöser — kurze Verzögerung, damit der Button
    // wieder im DOM/erreichbar ist
    requestAnimationFrame(() => {
      hamburgerRef.current?.focus();
    });
  }

  // Fokus auf den Close-Button wenn Drawer aufgeht
  useEffect(() => {
    if (drawerOpen) {
      requestAnimationFrame(() => {
        closeButtonRef.current?.focus();
      });
    }
  }, [drawerOpen]);

  // Escape-Taste schließt Drawer
  useEffect(() => {
    if (!drawerOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        closeDrawer();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen]);

  // Body-Scroll sperren wenn Drawer offen
  useEffect(() => {
    if (drawerOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  // Drawer bei jedem Routenwechsel schliessen. Pathname-Wechsel ist das
  // zuverlaessige Signal: neue Route -> Drawer zu. (Historisch begruendet: bei
  // internen Links wuerde ein onClick-closeDrawer den Link-Knoten mitten in
  // der Navigation aus dem Portal unmounten und die Navigation abbrechen.)
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  /**
   * Fokus-Trap: hält Tab/Shift+Tab innerhalb des Drawers. Der Drawer ist ein
   * `aria-modal`-Dialog — der Fokus darf nicht auf den dahinterliegenden
   * Page-Content wandern.
   */
  function handleDrawerKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab") return;
    const root = drawerRef.current;
    if (!root) return;
    const focusables = root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      {/* Hamburger-Button — bleibt im Header */}
      <button
        ref={hamburgerRef}
        type="button"
        aria-label={t("header.menu.openAriaLabel")}
        aria-expanded={drawerOpen}
        aria-controls="header-menu-drawer"
        onClick={() => setDrawerOpen(true)}
        className="flex items-center justify-center size-9 rounded-sm text-[var(--surf-deep)] dark:text-white hover:bg-[var(--volcom-yellow)]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] transition-colors"
      >
        <Menu strokeWidth={2.5} className="size-5" />
      </button>

      {/* Backdrop + Drawer — per Portal nach document.body (siehe Doc-Kommentar
          oben: der Header-`backdrop-blur` würde sonst `fixed` brechen). */}
      {drawerOpen &&
        createPortal(
          <>
            {/* Backdrop */}
            <div
              aria-hidden="true"
              onClick={closeDrawer}
              className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[2px] animate-in fade-in-0 duration-200"
            />

            {/* Drawer — inset-y-0 spannt ihn von oben bis unten (Viewport-hoch,
                ohne auf vh/dvh angewiesen zu sein) */}
            <div
              id="header-menu-drawer"
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-label={t("header.menu.drawerAriaLabel")}
              onKeyDown={handleDrawerKeyDown}
              className="fixed inset-y-0 right-0 z-[61] w-72 max-w-[85vw] bg-white dark:bg-zinc-950 border-l-[3px] border-[var(--stone)] dark:border-white/20 shadow-[-8px_0_24px_-8px_rgba(10,10,10,0.35)] flex flex-col animate-in slide-in-from-right duration-200"
            >
              {/* Drawer-Header mit Tape-Streifen oben */}
              <div className="relative flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 border-b-2 border-[var(--stone)] dark:border-white/20">
                {/* Tape-Strip links */}
                <span
                  aria-hidden="true"
                  className="absolute -top-2 left-4 w-14 h-3.5 bg-[var(--volcom-yellow)]/80 -rotate-2 shadow-[1px_1px_2px_rgba(0,0,0,0.12)]"
                />
                {/* Tape-Strip rechts */}
                <span
                  aria-hidden="true"
                  className="absolute -top-2 right-10 w-14 h-3.5 bg-[var(--volcom-yellow)]/80 rotate-2 shadow-[1px_1px_2px_rgba(0,0,0,0.12)]"
                />

                <span className="font-stencil text-sm tracking-widest text-[var(--surf-deep)] dark:text-white">
                  {t("header.menu.title")}
                </span>

                <button
                  ref={closeButtonRef}
                  type="button"
                  aria-label={t("header.menu.closeAriaLabel")}
                  onClick={closeDrawer}
                  className="flex items-center justify-center size-9 rounded-sm text-[var(--surf-deep)] dark:text-white hover:bg-[var(--volcom-yellow)]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] transition-colors"
                >
                  <X strokeWidth={2.5} className="size-5" />
                </button>
              </div>

              {/* Drawer-Body */}
              <nav
                className="flex-1 overflow-y-auto py-2"
                aria-label={t("header.menu.navAriaLabel")}
              >
                {/* Info / Links */}
                <DrawerSection label={t("header.menu.sectionInfo")}>
                  <DrawerExternalLinkItem
                    href="https://github.com/cpo-labs/remote-surf-app"
                    onAction={closeDrawer}
                  >
                    <GitFork className="size-4 shrink-0" />
                    <span>GitHub</span>
                  </DrawerExternalLinkItem>
                </DrawerSection>

                {/* Eingeloggt-Bereich: Reset + Logout */}
                {isLoggedIn && (
                  <DrawerSection label={t("header.menu.sectionAccount")}>
                    {/* Reset: destruktive Aktion — explizit in Coral hervorgehoben */}
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        // Verzögerung, damit der Drawer fertig rausgeslidet
                        // ist, bevor der Modal-Dialog aufpoppt. Dieser Wert
                        // MUSS groesser als die Drawer-Slide-Transition
                        // (`duration-200` in der Drawer-className) bleiben —
                        // wer die Transition aendert, muss ihn mit anpassen.
                        setTimeout(() => setResetDialogOpen(true), 220);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-[var(--surf-coral)] dark:text-[var(--surf-coral)] hover:bg-[var(--surf-coral)]/10 transition-colors text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] focus-visible:ring-inset"
                    >
                      <RotateCcw className="size-4 shrink-0" />
                      <span>{t("header.menu.resetAccount")}</span>
                      {/* Warnhinweis: destruktive Aktion */}
                      <span className="ml-auto font-stencil text-[9px] tracking-wider bg-[var(--surf-coral)] text-white px-1.5 py-0.5 rounded-[2px]">
                        {t("header.menu.resetWarningBadge")}
                      </span>
                    </button>

                    <DrawerActionItem
                      onClick={() => {
                        closeDrawer();
                        void signOut();
                      }}
                    >
                      <LogOut className="size-4 shrink-0" />
                      <span>{t("header.logout")}</span>
                    </DrawerActionItem>
                  </DrawerSection>
                )}
              </nav>

              {/* Drawer-Footer: dezente Marken-Note */}
              <div className="px-4 py-3 border-t border-[var(--stone)]/20 dark:border-white/10 pb-[calc(env(safe-area-inset-bottom)+12px)]">
                <span className="font-brush text-xs text-zinc-400 dark:text-zinc-600 -rotate-1 inline-block">
                  remote·surf beta
                </span>
              </div>
            </div>
          </>,
          document.body,
        )}

      {/* Reset-Dialog — base-ui Dialog rendert selbst per Portal */}
      <ResetDialog
        open={resetDialogOpen}
        onOpenChange={(open) => {
          setResetDialogOpen(open);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Drawer-Hilfskomponenten                                              */
/* ------------------------------------------------------------------ */

/** Abschnitt mit Label-Trenner im Drawer */
function DrawerSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-1">
      <div className="px-4 pt-3 pb-1">
        <span className="font-stencil text-[9px] tracking-[0.18em] text-zinc-400 dark:text-zinc-500">
          {label.toUpperCase()}
        </span>
      </div>
      {children}
    </div>
  );
}

/** Externer Link-Menüpunkt */
function DrawerExternalLinkItem({
  href,
  onAction,
  children,
}: {
  href: string;
  onAction: () => void;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onAction}
      className="flex items-center gap-3 px-4 py-3 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-[var(--volcom-yellow)]/15 hover:text-[var(--surf-deep)] dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] focus-visible:ring-inset"
    >
      {children}
    </a>
  );
}

/** Action-Menüpunkt (Button) */
function DrawerActionItem({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-[var(--volcom-yellow)]/15 hover:text-[var(--surf-deep)] dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] focus-visible:ring-inset"
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Reset-Dialog (vollständige Logik aus header.tsx übernommen)         */
/* ------------------------------------------------------------------ */

function ResetDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const [isResetting, startReset] = useTransition();
  const [feedback, setFeedback] = useState<ResetFeedback>({ kind: "idle" });

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (!next) setFeedback({ kind: "idle" });
  }

  function handleReset() {
    setFeedback({ kind: "idle" });
    startReset(async () => {
      const result = await resetAccountAction();
      if (!result.ok) {
        setFeedback({ kind: "error", message: result.error });
        return;
      }
      const { eventsDeleted, eventsFailed, spotsDeleted } = result.data;
      const message =
        eventsFailed > 0
          ? t("header.resetDialog.successWithFailedSuffix", {
              eventsDeleted,
              spotsDeleted,
              eventsFailed,
            })
          : t("header.resetDialog.successPlain", {
              eventsDeleted,
              spotsDeleted,
            });
      setFeedback({ kind: "success", message });
      // Nach kurzer Anzeige Dialog schliessen + Page neu laden
      setTimeout(() => {
        onOpenChange(false);
        window.location.reload();
      }, 900);
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="rounded-sm border-2 border-[var(--stone)] bg-white dark:bg-zinc-900 shadow-[6px_6px_0_var(--stone)] before:content-[''] before:absolute before:-top-2 before:left-6 before:w-14 before:h-4 before:bg-[var(--volcom-yellow)]/85 before:rotate-[-4deg] before:shadow-[1px_1px_2px_rgba(0,0,0,0.12)] after:content-[''] after:absolute after:-top-2 after:right-6 after:w-14 after:h-4 after:bg-[var(--volcom-yellow)]/85 after:rotate-[3deg] after:shadow-[1px_1px_2px_rgba(0,0,0,0.12)]">
        <DialogHeader>
          <DialogTitle className="font-stencil text-xl text-[var(--surf-deep)] dark:text-white tracking-wide">
            {t("header.resetDialog.title")}
          </DialogTitle>
          <DialogDescription>
            {t("header.resetDialog.description")}
          </DialogDescription>
        </DialogHeader>

        {feedback.kind === "success" ? (
          <p className="font-brush text-base text-emerald-700 dark:text-emerald-400">
            {feedback.message}
          </p>
        ) : null}
        {feedback.kind === "error" ? (
          <p className="text-xs text-red-600 dark:text-red-400">
            {t("header.resetDialog.errorPrefix")}: {feedback.message}
          </p>
        ) : null}

        <DialogFooter>
          <DialogClose
            render={
              <Button variant="outline" size="sm" disabled={isResetting} />
            }
          >
            {t("header.resetDialog.cancel")}
          </DialogClose>
          <button
            type="button"
            onClick={handleReset}
            disabled={isResetting || feedback.kind === "success"}
            className="ink-stamp ink-stamp-sm bg-[var(--surf-coral)] text-white"
          >
            {isResetting
              ? t("header.resetDialog.confirming")
              : t("header.resetDialog.confirm")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
