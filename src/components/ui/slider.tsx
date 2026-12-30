"use client";

import { Slider as BaseSlider } from "@base-ui/react/slider";

/**
 * Slider with a label and its value in large type. Pass a pair of numbers
 * for a range with two handles.
 */
export function Slider<Value extends number | readonly number[]>({
  label,
  value,
  onChange,
  onCommit,
  format,
  unit,
  min,
  max,
  step,
}: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  /** Called once when the handle is released. */
  onCommit?: (value: Value) => void;
  format: (value: number) => string;
  unit?: string;
  min: number;
  max: number;
  step: number;
}) {
  const values: readonly number[] = typeof value === "number" ? [value] : value;
  return (
    <BaseSlider.Root<Value>
      value={value}
      onValueChange={(next) => onChange(next as Value)}
      onValueCommitted={(next) => onCommit?.(next as Value)}
      min={min}
      max={max}
      step={step}
      thumbAlignment="edge"
      className="flex flex-col gap-1"
    >
      <div className="flex items-baseline justify-between gap-3">
        <BaseSlider.Label className="label">{label}</BaseSlider.Label>
        <span className="font-block text-xl leading-none tabular-nums">
          {values.map(format).join(" – ")}
          {unit ? (
            <span className="ml-1.5 font-sans text-sm font-medium text-muted">
              {unit}
            </span>
          ) : null}
        </span>
      </div>
      <BaseSlider.Control className="flex h-11 touch-none items-center select-none">
        <BaseSlider.Track className="relative h-1 w-full bg-paper ring-2 ring-ink">
          <BaseSlider.Indicator className="bg-sun" />
          {values.map((_, position) => (
            <BaseSlider.Thumb
              key={position}
              index={position}
              className="size-6 border-2 border-ink bg-sun shadow-stamp-sm transition-transform has-focus-visible:scale-115 active:scale-115"
            />
          ))}
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}
