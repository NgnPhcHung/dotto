# Contributing to Dotto

Thank you for helping. Bug reports, ideas and pull requests are welcome.

## Before you start

For a large change, [open an issue](https://github.com/NgnPhcHung/dotto/issues) first, so we can agree on it before you write code. Small fixes can go straight to a pull request.

## Setup

You need the Node version in [.nvmrc](.nvmrc) and pnpm.

```
pnpm install
pnpm dev
```

`pnpm dev` runs the web app and the room codes, but the hosted Connect AI link does not work locally. For AI work, see [Local helper (advanced)](README.md#local-helper-advanced) in the README.

## Checks

Run all five before you open a pull request:

```
pnpm lint
pnpm typecheck
pnpm depcruise
pnpm test
pnpm build
```

CI also runs a Lighthouse SEO check, and the score must be at least 0.9 (see [ci.yml](.github/workflows/ci.yml) and [lighthouserc.json](lighthouserc.json)).

## Open a pull request

1. Fork the [repo](https://github.com/NgnPhcHung/dotto) on GitHub and clone your fork.
2. Create a branch from `main`.
3. Make your change and run the five checks.
4. Push the branch and open a pull request against `main`.
5. Say what you changed and why. For a visual change, add a screenshot.
