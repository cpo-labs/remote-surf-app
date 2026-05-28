"use client";

import { Info } from "lucide-react";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { useT } from "@/lib/i18n/provider";

// ─── Shared layout + slider helpers ─────────────────────────────────────────
//
// Aus stages.tsx extrahiert damit die Stage-Dateien auf ihren Inhalt fokussiert
// bleiben. Alle Helpers sind presentational und (bis auf den Info-Toggle)
// zustandslos.

/**
 * Stage-Grundgeruest: kurze Frage (`headline`) + der eigentliche Bedien-Inhalt
 * (`children` — Regler / Auswahl). Die ausfuehrliche Erklaerung (`info`) ist
 * standardmaessig AUSGEBLENDET und wird nur ueber den "i"-Button neben der
 * Headline eingeblendet.
 *
 * Hintergrund: Auf den Karten-Stages teilt sich der Bildschirm Karte + Stage-
 * Inhalt. Lange Erklaer-Texte vor dem Regler draengen den Regler nach unten —
 * der User soll aber zuerst das sehen, was er bedient. Wer eine Erklaerung
 * braucht, tippt auf "i".
 */
export function StageBody({
  headline,
  info,
  children,
}: {
  headline: string;
  /** Ausfuehrliche Erklaerung — versteckt, per "i"-Button ausklappbar. */
  info?: React.ReactNode;
  children: React.ReactNode;
}) {
  // infoOpen lebt pro Stage: der Wizard re-mountet den Stage-Inhalt bei jedem
  // Schritt-Wechsel (key={stageIdx}), also startet jede Stage mit zu-geklappter
  // Info.
  const [infoOpen, setInfoOpen] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      {/* Kopfzeile: kurze Frage + optionaler Info-Button */}
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight leading-snug text-[var(--surf-deep)] dark:text-white">
          {headline}
        </h2>
        {info ? (
          <InfoToggle
            open={infoOpen}
            onClick={() => setInfoOpen((prev) => !prev)}
          />
        ) : null}
      </div>

      {/* Ausklappbare Erklaerung — nur wenn der User "i" getippt hat */}
      {info && infoOpen ? (
        <div className="rounded-md bg-zinc-50 dark:bg-zinc-900/50 ring-1 ring-zinc-200 dark:ring-zinc-800 px-4 py-3 text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed animate-rs-fade-up">
          {info}
        </div>
      ) : null}

      {children}
    </div>
  );
}

/** Runder "i"-Button — blendet die Stage-Erklaerung ein/aus. */
function InfoToggle({
  open,
  onClick,
}: {
  open: boolean;
  onClick: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={t("wizard.infoToggleAriaLabel")}
      className={`flex shrink-0 items-center justify-center size-9 rounded-full ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] ${
        open
          ? "bg-[var(--surf-deep)] text-white ring-[var(--surf-deep)] dark:bg-white dark:text-[var(--surf-deep)] dark:ring-white"
          : "bg-transparent text-[var(--surf-deep)]/55 dark:text-white/55 ring-zinc-300 dark:ring-zinc-700 hover:text-[var(--surf-deep)] dark:hover:text-white"
      }`}
    >
      <Info className="size-4" strokeWidth={2.5} />
    </button>
  );
}

// ─── SliderValueDisplay ──────────────────────────────────────────────────────
// Grosser, markanter Wert-Display. Die ZAHL steht in der Display-Schrift
// (Stencil/Bungee), die EINHEIT bewusst getrennt daneben in normaler,
// kleinerer Schrift — sonst verschmilzt z.B. das "s" fuer Sekunden mit der
// Zahl und wird als Ziffer fehlgelesen.

function SliderValueDisplay({
  value,
  unit,
}: {
  value: string;
  unit: string;
}) {
  return (
    <div className="flex items-baseline justify-center gap-1.5 py-2">
      <span className="font-stencil text-3xl tracking-wider text-[var(--surf-deep)] dark:text-white">
        {value}
      </span>
      <span className="font-sans text-sm font-medium text-zinc-500 dark:text-zinc-400">
        {unit}
      </span>
    </div>
  );
}

/**
 * Range-Slider mit zwei Griffen. `formatValue` formatiert NUR die Zahl,
 * `unit` ist die separat (klein) gerenderte Einheit.
 */
export function RangeSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  formatValue,
  unit,
}: {
  label?: string;
  value: [number, number];
  min: number;
  max: number;
  step: number;
  onChange: (v: [number, number]) => void;
  formatValue: (v: number) => string;
  unit: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      {label && (
        <Label className="text-xs uppercase tracking-wider text-zinc-500">
          {label}
        </Label>
      )}
      {/* Wert-Anzeige — gross und mittig fuer gut lesbare Touch-Interaktion */}
      <SliderValueDisplay
        value={`${formatValue(value[0])} – ${formatValue(value[1])}`}
        unit={unit}
      />
      {/* Slider mit vergroesserter Touch-Flaeche (py-3 gibt ~44px hit area) */}
      <div className="py-3 px-1">
        <Slider
          value={value}
          min={min}
          max={max}
          step={step}
          onValueChange={(v) => {
            const arr = Array.isArray(v) ? v : [v];
            onChange([arr[0] ?? min, arr[1] ?? max]);
          }}
        />
      </div>
    </div>
  );
}

/**
 * Single-Slider mit einem Griff. `formatValue` formatiert NUR die Zahl,
 * `unit` ist die separat gerenderte Einheit.
 */
export function SingleSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  formatValue,
  unit,
}: {
  label?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  formatValue: (v: number) => string;
  unit: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      {label && (
        <Label className="text-xs uppercase tracking-wider text-zinc-500">
          {label}
        </Label>
      )}
      {/* Wert-Anzeige — gross und mittig */}
      <SliderValueDisplay value={formatValue(value)} unit={unit} />
      {/* Slider mit vergroesserter Touch-Flaeche */}
      <div className="py-3 px-1">
        <Slider
          value={[value]}
          min={min}
          max={max}
          step={step}
          onValueChange={(v) => {
            const arr = Array.isArray(v) ? v : [v];
            onChange(arr[0] ?? value);
          }}
        />
      </div>
    </div>
  );
}

export function HourInput({
  label,
  value,
  min,
  max,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  /**
   * Read-only-Modus. Wird vom Spot-Wizard genutzt, seit die globalen
   * Time-Windows in den Kalender-Settings statt pro Spot gepflegt werden.
   */
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-[10px] uppercase tracking-wider text-zinc-500">
        {label}
      </Label>
      <Input
        type="number"
        inputMode="numeric"
        value={value}
        min={min}
        max={max}
        step={1}
        disabled={disabled}
        onChange={(e) => {
          if (disabled) return;
          const raw = Number.parseInt(e.target.value, 10);
          if (Number.isNaN(raw)) return;
          const clamped = Math.min(Math.max(raw, min), max);
          onChange(clamped);
        }}
        className={`h-11 text-sm font-mono ${disabled ? "opacity-60 cursor-not-allowed" : ""}`}
      />
    </div>
  );
}
