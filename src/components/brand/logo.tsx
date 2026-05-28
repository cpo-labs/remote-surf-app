/**
 * remote-surf Logo — Brush-Wordmark + Wave-Diamond.
 *
 * Konzept (Volcom-Brand-Hommage):
 *   Wortmarke "remote·surf" in handwritten Brush-Schrift (Permanent
 *   Marker) — "Paradise Utopias"-Vibe. Trennzeichen = Volcom-Stone-
 *   Diamond (kleiner um 45° gedrehter gelber Square). Rechts daneben
 *   sitzt das kleinere Wave-Diamond-Mark als Sticker-Stempel.
 *
 *   LogoMark (standalone):
 *   Diamond = Outline mit "chipped"-Ecke unten-rechts (Skate-Grunge),
 *   verstaerkter Lueckenabstand fuer mehr "abgenutzten" Stempel-Look.
 *   Wave-Crest = zwei rhythmische Bezier-Linien.
 *   Stone-Dot = kleiner gelber Punkt im Zentrum — Hi-Vis-Spotlight.
 */

import { cn } from "@/lib/utils";

type LogoMarkProps = {
  /** Pixelgrosse der SVG-Box. Default: 40. */
  size?: number;
  /** stroke / fill color — uebergibt einen Tailwind-color-token via className,
   *  oder per `color` prop fuer raw CSS-color. */
  color?: string;
  /** Optional: Stone-Dot in der Mitte einfaerben. Default: Volcom-Yellow. */
  accentColor?: string;
  /** Stone-Dot sichtbar? Default: true. */
  showStoneDot?: boolean;
  className?: string;
  ariaLabel?: string;
};

/**
 * Reines Bildmark (Diamond + Wave + Stone-Dot). Standalone nutzbar oder neben Wortmarke.
 */
export function LogoMark({
  size = 40,
  color = "currentColor",
  accentColor = "var(--volcom-yellow)",
  showStoneDot = true,
  className,
  ariaLabel = "remote-surf",
}: LogoMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={ariaLabel}
      className={className}
    >
      {/* Diamond mit "chipped" Ecke unten-rechts — Skate-Grunge-Vibe.
          Verstaerkt: zwei groessere Luecken (bei rechter und unterer Ecke),
          das wirkt deutlich abgeplatzter und sticker-haft. */}
      <path
        d="M20 3 L37 20 L33.5 23.5"
        fill="none"
        stroke={color}
        strokeWidth={3}
        strokeLinejoin="miter"
        strokeLinecap="square"
      />
      <path
        d="M31 26 L22 35"
        fill="none"
        stroke={color}
        strokeWidth={3}
        strokeLinejoin="miter"
        strokeLinecap="square"
      />
      <path
        d="M18.5 36 L3 20 L20 3"
        fill="none"
        stroke={color}
        strokeWidth={3}
        strokeLinejoin="miter"
        strokeLinecap="square"
      />
      {/* Wave-Crest — primary line, mit slight bezier fuer mehr Bewegung. */}
      <path
        d="M8.5 21.5 C12 17, 16.5 17, 20 21.5 S27 26, 31.5 21.5"
        fill="none"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      {/* Trailing wave — secondary energy line, etwas schmaler. */}
      <path
        d="M11 26 C14 22.5, 17 22.5, 20 26 S25.5 29, 29 26"
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        opacity={0.55}
      />
      {/* Stone-Dot — kleiner gelber Punkt als Volcom-Hommage,
          innen im Diamond ueber der Welle positioniert. */}
      {showStoneDot && (
        <circle cx={20} cy={11} r={1.6} fill={accentColor} />
      )}
    </svg>
  );
}

type LogoLockupProps = {
  /** Display-size der Wortmarke (font-size). Default: text-base. */
  size?: "sm" | "md" | "lg" | "xl";
  /** Optional override color fuer mark + wortmarke. */
  color?: string;
  className?: string;
};

const SIZE_MAP: Record<
  NonNullable<LogoLockupProps["size"]>,
  { mark: number; word: string; stoneSize: string }
> = {
  sm: { mark: 16, word: "text-lg", stoneSize: "size-1.5" },
  md: { mark: 20, word: "text-2xl", stoneSize: "size-2" },
  lg: { mark: 26, word: "text-3xl", stoneSize: "size-2.5" },
  xl: { mark: 40, word: "text-5xl", stoneSize: "size-3.5" },
};

/**
 * Lockup = Brush-Wordmark + Stone-Diamond + Wave-Mark.
 *
 * Volcom-Brand-Hommage:
 *   "remote" und "surf" beide in Brush (Permanent Marker), beide leicht
 *   schraeg in unterschiedlichen Winkeln — wirkt von Hand geschrieben.
 *   Dazwischen ein kleiner gelber Square um 45° rotiert = Stone-Diamond.
 *   Rechts daneben das LogoMark (Wave-Diamond) als kleiner Sticker.
 *
 * Logo-Mark sitzt in einem .wiggle-target span — parent kann .hover-wiggle
 * setzen damit das Mark beim hover kurz wackelt.
 */
export function LogoLockup({
  size = "md",
  color = "currentColor",
  className,
}: LogoLockupProps) {
  const cfg = SIZE_MAP[size];
  return (
    <div className={cn("inline-flex items-center gap-2.5", className)}>
      <span
        className={cn(
          "font-brush leading-none flex items-center gap-1.5",
          cfg.word,
        )}
        style={{ color }}
      >
        <span className="inline-block -rotate-2 translate-y-[-1px]">
          remote
        </span>
        {/* Volcom-Stone-Diamond — kleines Square 45° rotiert, gelb */}
        <span
          aria-hidden="true"
          className={cn(
            "inline-block bg-[var(--volcom-yellow)] rotate-45 shrink-0",
            cfg.stoneSize,
          )}
        />
        <span className="inline-block rotate-1 translate-y-[1px]">surf</span>
      </span>
      <span className="wiggle-target inline-flex">
        <LogoMark size={cfg.mark} color={color} ariaLabel="remote-surf" />
      </span>
    </div>
  );
}
