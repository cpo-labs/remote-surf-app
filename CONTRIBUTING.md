# Contributing to remote-surf

Thanks for considering a contribution.

## Before you start

- For anything beyond a small fix, **open an issue first** so we can talk
  about the approach before you spend time on a PR. The internal architecture
  is still moving and some areas have planned changes that aren't visible
  from the outside.
- Bug reports should include: what you did, what happened, what you expected,
  and ideally a minimal reproduction (or a failing test).

## Development setup

```bash
git clone https://github.com/cpo-labs/remote-surf-app.git
cd remote-surf-app
npm install
cp .env.example .env.local
# fill in env vars (see README for what's needed)
npm run db:push
npm run dev
```

## Code style

- TypeScript strict mode is on. Don't widen types with `any` or `as unknown`
  to silence the compiler — fix the underlying issue.
- ESLint runs on commit. `npm run lint` should pass before you push.
- Match the existing style in the file you're editing. We don't have a hard
  formatter convention beyond what ESLint enforces.
- Don't reformat unrelated code in the same PR.

## Tests

- New features should ship with tests. Unit tests via Vitest for logic,
  Playwright for user-facing flows.
- `npm run test:unit` and `npm run test:e2e` should pass before you open a
  PR.

## Commit messages

Conventional Commits format:

```
feat: add multi-source forecast divergence detection
fix: handle missing tide data in match engine
docs: update setup instructions for Google OAuth
refactor: extract spot-enrichment from sync module
test: add coverage for idempotent calendar sync
chore: bump drizzle-kit to 0.31
```

One concern per commit. Squash on merge.

## What's in scope

- Forecast sources, match logic, sync robustness
- UI improvements (the dashboard and map have a lot of room)
- Self-hosting documentation
- New regions / spot enrichment

## What's out of scope (for now)

- A hosted multi-tenant version. This is a self-hostable project.
- Native mobile apps. PWA enhancements are welcome.
- Replacing core dependencies (Next.js, Drizzle, better-auth) — too much
  churn for an alpha project.

## License

By contributing, you agree your contributions will be licensed under the MIT
License (see [LICENSE](LICENSE)).
