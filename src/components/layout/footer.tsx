export const REPOSITORY_URL = "https://github.com/cpo-labs/remote-surf-app";

const LINK =
  "underline decoration-sun decoration-2 underline-offset-4 hover:text-ink";

/**
 * If you run a public instance, this is the place to link the legal pages
 * your country asks for. See docs/DEPLOYMENT.md.
 */
export function Footer() {
  return (
    <footer className="mt-auto border-t-3 border-ink bg-paper">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-5 text-sm text-muted lg:px-6">
        <a
          href={REPOSITORY_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK}
        >
          github.com/cpo-labs/remote-surf-app
        </a>
        <span>
          Forecast:{" "}
          <a
            href="https://open-meteo.com"
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            Open-Meteo
          </a>
        </span>
      </div>
    </footer>
  );
}
