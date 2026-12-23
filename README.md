# resilience-lab

**Break a ticket shop and see if it recovers.** Two shops sell the same concert to the same crowd.
One has five protections, the other has none. Pick what goes wrong and watch both.

**Live demo:** https://khushkelowna.github.io/resilience-lab/

![Payments have stopped answering. The fragile shop is full of people waiting, the sturdy shop is still serving.](docs/images/demo.png)

Most teams find out how their system fails when it fails. This repo shows how to find out earlier:
break one thing on purpose while a crowd is using the system, and check promises that matter to
customers, such as "nobody is charged twice".

## What it found

| What goes wrong | Without protections | With all five |
| --- | --- | --- |
| Suggestions get slow | 0% of page views in time | 100% of page views in time |
| Payment replies get lost | 24 people charged twice | 0 people charged twice |
| Payments stop answering | 17% of page views in time | 100% of page views in time |
| The seat service keeps crashing | 8 people charged with no ticket | 0 people charged with no ticket |
| Everyone arrives at once | 4% served in time, still failing 12 seconds later | 44% served in time, recovers at once |

Measured on real servers with k6 ([`data/results/`](data/results)). "In time" means within
1 second. Two results are worth a closer look:

- **An optional feature can take the whole shop down.** "You may also like" gets slow, every worker
  waits for it, and nobody can buy.
- **A rush can outlast itself.** The shop without a line limit keeps working for people
  who have already left. It is still failing 12 seconds after the crowd is back to normal.

## Two ways to run the same experiments

| | In the browser | On real servers |
| --- | --- | --- |
| Shop code | the same | the same |
| Clock and network | simulated | real, over HTTP |
| Crowd | simulated | k6, at a fixed arrival rate |
| Time for all five | under a second | about 7 minutes |
| Scoring | the same | the same |

The page shows both results side by side. If they disagreed, the simulator would be wrong.

## How the tests are tested

- The fragile shop **must fail**. If it passes, the experiment proves nothing and CI goes red.
- Each protection is removed in turn, and a test requires that something breaks every time.
- If k6 could not send the planned crowd, the run is an error, not a pass.
- Money is checked in the books of the payment and seat services, not in what the shop says it did.

## Limits

The shop is small and made up, all of it runs on one machine, and the faults are the simple kind. The
time limits and the length of the line fit this shop only. Load and faults never go anywhere but this
demo shop on your own machine.

## Run it

Needs Node 22 or newer.

```bash
npm ci
npm run dev                          # the page
npm run simulate                     # all experiments in the simulator
npm run experiment -- payments-hang  # one experiment on real servers, needs k6
```

`src/lib/` has the protections, `src/shop/` the shop and its services, `src/experiments/` the
experiments and the scoring, `src/sim/` the simulator, `src/server/` the real servers and `src/site/`
the page. Every rule is in [`docs/requirements.md`](docs/requirements.md).

Part of an AI-first QA portfolio: [see the other projects](https://github.com/KhushKelowna).
