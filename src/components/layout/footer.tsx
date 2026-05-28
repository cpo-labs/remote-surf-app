import { type Locale } from "@/lib/i18n";

/**
 * Globaler Footer. Self-hosted instances should add their own legal pages
 * (imprint/privacy) and link them here as required by their jurisdiction.
 */
export function Footer({ locale: _locale }: { locale: Locale }) {
  return (
    <footer className="border-t-[3px] border-[var(--stone)] dark:border-white/20 mt-12 py-6 text-sm text-zinc-600 dark:text-zinc-400">
      <div className="max-w-6xl mx-auto px-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
        <a
          href="https://github.com/cpo-labs/remote-surf-app"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-[var(--surf-deep)] dark:hover:text-white"
        >
          GitHub
        </a>
        <span className="text-xs opacity-70">
          remote-surf · MIT License
        </span>
      </div>
    </footer>
  );
}
