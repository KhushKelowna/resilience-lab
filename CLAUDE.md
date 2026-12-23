# resilience-lab

A demo of load and failure testing, written with Claude Code: a small ticket shop with and without
protections, five faults, a simulator that runs in the browser, and the same experiments on real
servers with k6.

## Source of truth

- `docs/requirements.md` holds the requirements. Update it first when behaviour changes, and
  reference the IDs in test names, e.g. `it("REQ-PROT-003: ...")`.
- `src/experiments/experiments.ts` holds the faults, rates and which checks apply.

## Rules

- Never aim load or faults at anything but the demo shop on `127.0.0.1` (REQ-SAFE-001). Do not add a
  way to configure a target address.
- Never change a check, a limit or an experiment to make a run pass. Fix the shop.
- `data/results/` is written by `npm run experiment -- --save` only, never by hand.
- The shop in `src/shop/` and `src/lib/` takes its clock, random numbers and network as arguments. No
  timers, `Date` or `Math.random` there, or the simulator stops matching the real servers.

## Stack

- TypeScript (strict, ES modules, `tsx`), Preact, Vite, Vitest, Playwright, axe-core, ESLint, `zod`,
  k6 (a separate program, not an npm package). Node 22+.
- No `any`. Validate external input (HTTP bodies, k6 output, result files, arguments) with zod.

## Commands

- `npm run lint` / `npm run typecheck` / `npm test` / `npm run build` / `npm run e2e` (needs a build)
- `npm run simulate -- [seed]` runs all experiments in the simulator in under a second.
- `npm run experiment -- [id…] [--save]` runs them on real servers, about 80 seconds each. `K6` is the
  path to k6, `PORT` the first of four ports.
- `CHROMIUM_PATH=/path/to/chrome` uses an installed Chromium instead of `npx playwright install`.
- Run lint, typecheck, tests and e2e before every commit. Never merge with CI red or running.

## Git workflow

- Small Conventional Commits. Keep the `Co-Authored-By: Claude` trailer. PR descriptions list the
  requirement IDs covered and how the change was verified.

## Where Claude should ask instead of guessing

- New dependencies, looser checks, or anything that needs a paid service.
