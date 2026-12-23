import { describe, expect, it } from "vitest";
import { experiments, normalRate, timeline } from "../experiments/experiments.ts";
import { verdict } from "../experiments/score.ts";
import { allProtections, noProtections } from "../shop/protections.ts";
import { compareAll, protectionNames } from "./compare.ts";
import { runSimulation } from "./run.ts";
import { createSettle, VirtualClock } from "./virtual-clock.ts";
import { planArrivals } from "./world.ts";

describe("virtual clock", () => {
  it("REQ-SIM-001: runs timers in order, including new ones, and skips cancelled ones", async () => {
    const clock = new VirtualClock(createSettle());
    const seen: string[] = [];
    const note = (name: string) => () => seen.push(`${name}@${clock.now()}`);
    clock.after(30, note("c"));
    clock.after(10, () => {
      note("a")();
      clock.after(5, note("b"));
    });
    clock.after(20, note("never"))();
    await clock.advanceTo(29);
    expect(seen).toEqual(["a@10", "b@15"]);
    expect(clock.now()).toBe(29);
    await clock.advanceTo(100);
    expect(seen).toEqual(["a@10", "b@15", "c@30"]);
  });

  it("REQ-SIM-001: keeps many timers in order", async () => {
    const clock = new VirtualClock(createSettle());
    const seen: number[] = [];
    const delays = Array.from({ length: 500 }, (_, index) => ((index * 7919) % 997) + 1);
    for (const delay of delays) clock.after(delay, () => seen.push(delay));
    await clock.advanceTo(1000);
    expect(seen).toEqual([...delays].sort((a, b) => a - b));
  });
});

describe("experiments in the simulator", () => {
  it("REQ-EXP-001: plans the visitors, with more of them in the rush", () => {
    for (const experiment of experiments) {
      const arrivals = planArrivals(experiment, 1);
      const during = arrivals.filter(({ at }) => at >= timeline.faultStart * 1000 && at < timeline.faultEnd * 1000).length;
      expect(during / 15 / experiment.rate).toBeCloseTo(1, 1);
      expect(arrivals.filter(({ at }) => at < timeline.faultStart * 1000).length / 5).toBeCloseTo(normalRate, 0);
    }
  });

  it("REQ-SIM-002: gives the same result for the same seed", async () => {
    const [experiment] = experiments;
    if (!experiment) throw new Error("no experiments");
    const once = await runSimulation(experiment, [noProtections], 3);
    const again = await runSimulation(experiment, [noProtections], 3);
    expect(again).toEqual(once);
  });

  it.each(experiments)("REQ-SCORE-005: $id holds for ten different crowds", async (experiment) => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const [without, withAll] = await runSimulation(experiment, [noProtections, allProtections], seed);
      if (!without || !withAll) throw new Error("no result");
      expect({ seed, problems: verdict(experiment, without.summary, withAll.summary) }).toEqual({ seed, problems: [] });
    }
  });

  it("REQ-SIM-004: every protection is needed by at least one experiment", async () => {
    const comparison = await compareAll();
    for (const name of protectionNames) {
      expect({ name, needed: comparison.some((entry) => entry.missing[name].length > 0) }).toEqual({ name, needed: true });
    }
  });
});
