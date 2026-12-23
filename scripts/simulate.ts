/** Runs every experiment in the simulator and prints the scores. `npm run simulate -- <seed>` */
import { z } from "zod";
import { experiments } from "../src/experiments/experiments.ts";
import { checkNames, verdict } from "../src/experiments/score.ts";
import { allProtections, noProtections } from "../src/shop/protections.ts";
import { runSimulation } from "../src/sim/run.ts";

const seed = z.coerce.number().int().positive().parse(process.argv[2] ?? "7");
for (const experiment of experiments) {
  const [without, withAll] = await runSimulation(experiment, [noProtections, allProtections], seed);
  if (!without || !withAll) throw new Error("The simulator returned no result.");
  console.log(`\n${experiment.name}`);
  for (const [index, check] of withAll.summary.checks.entries()) {
    const other = without.summary.checks[index];
    console.log(`  ${checkNames[check.id].padEnd(52)} ${other?.passed ? "pass" : "FAIL"} ${(other?.measured ?? "").padEnd(12)} ${check.passed ? "pass" : "FAIL"} ${check.measured}`);
  }
  console.log("  during the fault:", JSON.stringify(without.summary.duringFault), JSON.stringify(withAll.summary.duringFault));
  for (const problem of verdict(experiment, without.summary, withAll.summary)) {
    console.log(`  PROBLEM: ${problem}`);
    process.exitCode = 1;
  }
}
