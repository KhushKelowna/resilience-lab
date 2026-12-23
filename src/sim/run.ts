import type { Experiment } from "../experiments/experiments.ts";
import { timeline } from "../experiments/experiments.ts";
import { type Books, score, type Summary, type Visit } from "../experiments/score.ts";
import type { Protections } from "../shop/protections.ts";
import { createSettle, type Settle, VirtualClock } from "./virtual-clock.ts";
import { createWorld, planArrivals, toVisit, type World } from "./world.ts";

/** Time after the last visitor for orders to finish and money to be returned, in seconds. */
export const settleSeconds = 12;

export interface Simulation {
  readonly clock: VirtualClock;
  readonly worlds: readonly World[];
  /** Moves every shop to this time, in seconds. */
  advanceTo(seconds: number): Promise<void>;
}

/** Puts one crowd through several shops at once, so that only the protections differ. */
export function createSimulation(experiment: Experiment, shops: readonly Protections[], seed: number, settle: Settle = createSettle()): Simulation {
  const clock = new VirtualClock(settle);
  const worlds = shops.map((protections) => createWorld(clock, seed, protections));
  for (const { at, id, kind } of planArrivals(experiment, seed)) {
    clock.after(at, () => {
      for (const world of worlds) world.arrive(id, kind);
    });
  }
  clock.after(timeline.faultStart * 1000, () => {
    for (const world of worlds) world.setFault(experiment, true);
  });
  clock.after(timeline.faultEnd * 1000, () => {
    for (const world of worlds) world.setFault(experiment, false);
  });
  return { clock, worlds, advanceTo: (seconds) => clock.advanceTo(seconds * 1000) };
}

export interface RunResult {
  visits: Visit[];
  books: Books;
  summary: Summary;
}

/** Runs a whole experiment as fast as it can. */
export async function runSimulation(experiment: Experiment, shops: readonly Protections[], seed: number): Promise<RunResult[]> {
  const simulation = createSimulation(experiment, shops, seed);
  await simulation.advanceTo(timeline.end + settleSeconds);
  return simulation.worlds.map((world) => {
    const visits = world.visits.map(toVisit);
    const books = world.books();
    return { visits, books, summary: score(experiment, visits, books) };
  });
}
