import { type CheckId, type ExperimentId, experiments } from "../experiments/experiments.ts";
import type { Summary } from "../experiments/score.ts";
import { allProtections, noProtections, type ProtectionName } from "../shop/protections.ts";
import { runSimulation } from "./run.ts";

/** The crowd the page uses. Every visitor of the page sees the same numbers. */
export const demoSeed = 7;

export interface Comparison {
  experiment: ExperimentId;
  without: Summary;
  with: Summary;
  /** The checks that fail when one protection is switched off and the other four stay on. */
  missing: Record<ProtectionName, CheckId[]>;
}

export const protectionNames = Object.keys(allProtections) as ProtectionName[];

/** Every experiment with no protections, all of them, and all but one (REQ-SIM-004). */
export function compareAll(seed: number = demoSeed): Promise<Comparison[]> {
  return Promise.all(
    experiments.map(async (experiment) => {
      const shops = [noProtections, allProtections, ...protectionNames.map((name) => ({ ...allProtections, [name]: false }))];
      const [without, withAll, ...missing] = (await runSimulation(experiment, shops, seed)).map((run) => run.summary);
      if (!without || !withAll) throw new Error("The simulator returned no result.");
      return {
        experiment: experiment.id,
        without,
        with: withAll,
        missing: Object.fromEntries(
          protectionNames.map((name, index) => [name, missing[index]?.checks.filter((check) => !check.passed).map((check) => check.id) ?? []]),
        ) as Record<ProtectionName, CheckId[]>,
      };
    }),
  );
}
