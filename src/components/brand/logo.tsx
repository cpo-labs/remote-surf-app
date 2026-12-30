/** Two waves in a chipped diamond. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="square"
      aria-hidden="true"
    >
      <path d="M20 3 37 20l-3.5 3.5M31 26l-9 9M18.5 36 3 20 20 3" />
      <g strokeLinecap="round">
        <path strokeWidth={2.5} d="M8.5 21.5C12 17 16.5 17 20 21.5s7 4.5 11.5 0" />
        <path
          strokeWidth={1.5}
          opacity={0.6}
          d="M11 26c3-3.5 6-3.5 9 0s5.5 3 9 0"
        />
      </g>
      <circle cx={20} cy={11} r={2} fill="var(--color-sun)" stroke="none" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="flex items-center gap-1.5 font-brush text-xl leading-none sm:text-2xl">
        <span className="-rotate-2">remote</span>
        <span className="size-2 rotate-45 bg-sun" />
        <span className="rotate-1">surf</span>
      </span>
      <LogoMark className="size-5 sm:size-6" />
    </span>
  );
}
