# Contributing

Bug reports, ideas and pull requests are welcome. For anything larger than a small fix, please open an issue first, so nobody builds something twice or in the wrong direction.

## Setup

```bash
npm ci
npm run demo
```

The demo is enough for most changes. To work with a real calendar, follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and use `npm run dev`. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains where things are.

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

If you changed the interface, also run `npm run test:e2e`, and look at it at 1280 and 390 pixels width.

- Add a test for new logic. Functions in `src/lib/match` and `src/lib/sync` are easy to test without a database.
- Texts belong into `src/lib/i18n/en.json` and `de.json`. A test checks that both have the same keys.
- Do not silence the compiler with `any` or `@ts-ignore`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), e.g. `fix: keep sessions of spots without a forecast`.

## Forecast sources

New sources are welcome if they have a public API and terms that allow this use. Code that scrapes websites or signs in with a personal account will not be merged.

## Out of scope

- Social features
- A hosted service with accounts and plans
- Our own wave model

By contributing you agree that your work is published under the [MIT License](LICENSE).
