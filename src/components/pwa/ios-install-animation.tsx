"use client";

import type { CSSProperties } from "react";
import { Book, ChevronLeft, ChevronRight, Copy } from "lucide-react";

import { useT } from "@/lib/i18n";

/**
 * Animiertes iPhone-Mockup, das den iOS-"Zum Home-Bildschirm"-Flow als
 * Endlos-Schleife vorspielt: Teilen-Symbol antippen → Share-Sheet faehrt
 * hoch → Optionen-Liste scrollt → "Zum Home-Bildschirm" wird angetippt.
 *
 * Die komplette Choreografie liegt in CSS (globals.css, `iosdemo-*`-
 * Keyframes, eine 9s-Loop, alle Tracks linear synchronisiert).
 *
 * Bei `prefers-reduced-motion` stehen die Keyframes still — das Mockup
 * zeigt dann statisch das offene Sheet mit hervorgehobener Zeile, und die
 * drei Schritt-Labels unter dem Geraet tragen die Anleitung allein.
 *
 * Das Mockup selbst ist rein illustrativ (`aria-hidden`). Die echte,
 * vorlesbare Anleitung sind die drei nummerierten Schritte.
 */
export function IosInstallAnimation() {
  const t = useT();
  return (
    <figure className="m-0 flex flex-col items-center gap-4">
      <PhoneMockup homeRowLabel={t("installHint.iosMockHomeRow")} />
      <figcaption className="w-full">
        <ol className="flex flex-col gap-2">
          <FlowStep n={1} text={t("installHint.iosFlowStep1")} />
          <FlowStep n={2} text={t("installHint.iosFlowStep2")} />
          <FlowStep n={3} text={t("installHint.iosFlowStep3")} />
        </ol>
      </figcaption>
    </figure>
  );
}

// ─── iPhone-Mockup ──────────────────────────────────────────────────────────

/** Wie weit die Optionen-Liste scrollt, damit "Zum Home-Bildschirm" (6. von
 *  8 Zeilen) mittig in den sichtbaren Sheet-Bereich rueckt. Als CSS-Var an die
 *  Liste gehaengt — die `iosdemo-list`-Keyframe liest sie. */
const LIST_SCROLL_PX = "-104px";

function PhoneMockup({ homeRowLabel }: { homeRowLabel: string }) {
  return (
    <div
      aria-hidden="true"
      className="relative h-[372px] w-[190px] select-none rounded-[2.3rem] bg-[var(--surf-deep)] p-[7px] shadow-[0_14px_34px_-10px_rgba(10,30,40,0.5)] ring-1 ring-black/15"
    >
      <div className="relative h-full w-full overflow-hidden rounded-[1.85rem] bg-white">
        {/* Statusbar — Uhrzeit + Akku-Andeutung, macht das Geraet glaubwuerdig */}
        <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between px-5 pt-[7px] text-[9px] font-semibold text-[var(--surf-deep)]">
          <span>9:41</span>
          <span className="h-[8px] w-[16px] rounded-[2px] border border-[var(--surf-deep)]/60" />
        </div>

        {/* Dynamic Island */}
        <div className="absolute left-1/2 top-[8px] z-30 h-[19px] w-[58px] -translate-x-1/2 rounded-full bg-[var(--surf-deep)]" />

        {/* Safari-Webseite im Hintergrund — von Logo + Fake-Content angedeutet,
            wird vom hochfahrenden Sheet ohnehin groesstenteils verdeckt. */}
        <div className="absolute inset-0 z-0 flex flex-col items-center gap-2 px-7 pt-[68px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon-192.png"
            alt=""
            width={46}
            height={46}
            className="size-[46px] rounded-xl"
          />
          <span className="font-stencil text-sm tracking-wide text-[var(--surf-deep)]">
            remote-surf
          </span>
          <span className="mt-1 h-2 w-3/4 rounded-full bg-zinc-200" />
          <span className="h-2 w-full rounded-full bg-zinc-100" />
          <span className="h-2 w-5/6 rounded-full bg-zinc-100" />
        </div>

        {/* Safari-Bottom-Toolbar — das Teilen-Symbol ist das Ziel von Tap 1 */}
        <div className="absolute inset-x-0 bottom-0 z-10 flex h-[44px] items-center justify-between border-t border-black/10 bg-[#f6f6f7] px-5">
          <ChevronLeft className="size-[18px] text-zinc-300" strokeWidth={2.5} />
          <ChevronRight className="size-[18px] text-zinc-300" strokeWidth={2.5} />
          <span className="relative grid size-7 place-items-center">
            <ShareGlyph className="size-[19px] text-[var(--surf-deep)]" />
            <span className="absolute inset-0 grid place-items-center">
              <span className="iosdemo-tap-share size-8 rounded-full border-2 border-[var(--volcom-yellow)]" />
            </span>
          </span>
          <Book className="size-[17px] text-zinc-300" strokeWidth={2.25} />
          <Copy className="size-[16px] text-zinc-300" strokeWidth={2.25} />
        </div>

        {/* Share-Sheet — faehrt von unten hoch (iosdemo-sheet) */}
        <div className="iosdemo-sheet absolute inset-x-0 bottom-0 z-40 flex h-[80%] flex-col rounded-t-[1.4rem] bg-[#ededf0] shadow-[0_-10px_26px_-8px_rgba(0,0,0,0.3)]">
          {/* Griff */}
          <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-black/20" />

          {/* App-Header im Sheet */}
          <div className="flex shrink-0 items-center gap-2.5 px-4 py-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/icon-192.png"
              alt=""
              width={30}
              height={30}
              className="size-[30px] rounded-lg"
            />
            <div className="flex min-w-0 flex-col">
              <span className="font-stencil text-[11px] leading-tight tracking-wide text-[var(--surf-deep)]">
                remote-surf
              </span>
              <span className="text-[8px] text-zinc-400">remote-surf.app</span>
            </div>
          </div>

          {/* Action-Icon-Reihe — reine Andeutung, abstrahierte Platzhalter */}
          <div className="flex shrink-0 gap-2.5 px-4 pb-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col items-center gap-1">
                <div className="size-11 rounded-xl bg-white shadow-sm" />
                <span className="h-1.5 w-7 rounded-full bg-black/10" />
              </div>
            ))}
          </div>

          <div className="h-px shrink-0 bg-black/10" />

          {/* Optionen-Liste — scrollt (iosdemo-list), bis "Zum Home" sichtbar */}
          <div className="relative flex-1 overflow-hidden">
            <ul
              className="iosdemo-list absolute inset-x-0 top-0"
              style={{ "--iosdemo-scroll": LIST_SCROLL_PX } as CSSProperties}
            >
              <FillerRow />
              <FillerRow />
              <FillerRow />
              <FillerRow />
              <FillerRow />
              <HomeRow label={homeRowLabel} />
              <FillerRow />
              <FillerRow />
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Uninteressante Sheet-Zeile — Icon + grauer Balken, nur Scroll-Material. */
function FillerRow() {
  return (
    <li className="flex h-9 items-center gap-3 px-4">
      <span className="size-7 shrink-0 rounded-md bg-white" />
      <span className="h-2 w-1/2 rounded-full bg-black/10" />
    </li>
  );
}

/** Die Ziel-Zeile: "Zum Home-Bildschirm" — bekommt Highlight + Tap-Ring. */
function HomeRow({ label }: { label: string }) {
  return (
    <li className="relative flex h-9 items-center gap-3 px-4">
      {/* Gelb-Highlight, blendet zur Tap-Phase ein (iosdemo-highlight) */}
      <span className="iosdemo-highlight absolute inset-x-2 inset-y-0.5 rounded-lg bg-[var(--volcom-yellow)]/45" />
      <span className="relative grid size-7 shrink-0 place-items-center rounded-md bg-white">
        <AddToHomeGlyph className="size-4 text-[var(--surf-deep)]" />
      </span>
      <span className="relative font-stencil text-[11px] tracking-wide text-[var(--surf-deep)]">
        {label}
      </span>
      {/* Tap-Ring, pulst in der Tap-Phase (iosdemo-tap-add) */}
      <span className="absolute inset-0 grid place-items-center">
        <span className="iosdemo-tap-add size-7 rounded-full border-2 border-[var(--volcom-yellow)]" />
      </span>
    </li>
  );
}

// ─── Schritt-Labels (figcaption) ────────────────────────────────────────────

function FlowStep({ n, text }: { n: number; text: string }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-px grid size-5 shrink-0 place-items-center rounded-sm border border-dashed border-[var(--stone)]/50 bg-[var(--volcom-yellow)] font-stencil text-[10px] text-[var(--stone)]">
        {n}
      </span>
      <span className="text-[12px] leading-snug text-zinc-600 dark:text-zinc-300">
        {text}
      </span>
    </li>
  );
}

// ─── Inline-Glyphen ─────────────────────────────────────────────────────────
// iOS-Teilen-Symbol + "Zum Home-Bildschirm"-Symbol bewusst selbst gezeichnet,
// damit sie exakt den System-Glyphen entsprechen (Wiedererkennung).

function ShareGlyph({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3v12" />
      <path d="M8 7l4-4 4 4" />
      <path d="M7 11H5v9h14v-9h-2" />
    </svg>
  );
}

function AddToHomeGlyph({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}
