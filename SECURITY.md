# Security Policy

## Reporting a Vulnerability

If you find a security issue in remote-surf, please **do not open a public
GitHub issue**.

Instead, report it privately via GitHub's [Security
Advisories](https://github.com/cpo-labs/remote-surf-app/security/advisories/new)
feature. This lets us triage and fix the issue before it becomes public.

When reporting, please include:

- A description of the issue and its impact
- Steps to reproduce
- The version / commit you tested against
- Any suggested fix if you have one

We'll acknowledge receipt within a few days, agree on a coordinated
disclosure timeline, and credit you (if you want) in the fix.

## Scope

remote-surf is a self-hostable application. The primary security concerns
in scope are:

- Authentication and session handling (Google OAuth flow, session storage)
- Authorization (multi-user isolation, calendar access boundaries)
- Data exposure (forecast data, user preferences, Google tokens)
- Injection vectors in user-supplied input (spot names, preferences)
- Dependency vulnerabilities with concrete exploit paths

Out of scope:

- Issues that require local filesystem access on the host
- Misconfigurations of self-hosted instances (those are operator
  responsibility)
- Reports from automated scanners without a demonstrated impact

## Supported Versions

This project is in alpha. Only the latest commit on `main` is supported for
security fixes. There is no LTS branch yet.
