import { type Experiment, timeline } from "../experiments/experiments.ts";
import type { Summary } from "../experiments/score.ts";
import type { Protections } from "../shop/protections.ts";
import { demoSeed } from "../sim/compare.ts";
import { createSimulation, settleSeconds, type Simulation } from "../sim/run.ts";
import { createSettle } from "../sim/virtual-clock.ts";
import type { Crowd } from "./crowd.ts";
import { calm, countLive, finalScore, type LiveCounts, type Phase, phaseAt } from "./live.ts";

export interface Snapshot {
  experiment: Experiment;
  isCalm: boolean;
  seconds: number;
  phase: Phase;
  shops: { live: LiveCounts; result: Summary | null }[];
}

/** Runs start here, so that both shops already have visitors. */
const warmStart = 3.5;
const settle = createSettle();

/** Plays one simulation in real time, draws it, and reports the numbers a few times a second. */
export class Stage {
  readonly #crowds: readonly Crowd[];
  readonly #report: (snapshot: Snapshot) => void;
  readonly #still: boolean;
  #simulation: Simulation | null = null;
  #experiment: Experiment = calm;
  #seconds = 0;
  #finished = false;
  #frame = 0;
  #lastFrame = 0;
  #lastReport = 0;
  /** Counts starts, so that a slow frame of an old run cannot touch a new one. */
  #run = 0;

  constructor(crowds: readonly Crowd[], still: boolean, report: (snapshot: Snapshot) => void) {
    this.#crowds = crowds;
    this.#still = still;
    this.#report = report;
  }

  async start(experiment: Experiment, shops: readonly Protections[]): Promise<void> {
    this.stop();
    const run = this.#run;
    const simulation = createSimulation(experiment, shops, demoSeed, settle);
    await simulation.advanceTo(warmStart);
    if (run !== this.#run) return;
    this.#simulation = simulation;
    this.#experiment = experiment;
    this.#seconds = warmStart;
    this.#finished = false;
    this.#lastFrame = performance.now();
    this.#show(0, true);
    // With reduced motion the calm scene is a still picture.
    if (!(this.#still && experiment === calm)) this.#next(run);
  }

  /** Jumps to the result. */
  async finish(): Promise<void> {
    const simulation = this.#simulation;
    if (!simulation || this.#finished) return;
    this.#run += 1;
    const run = this.#run;
    cancelAnimationFrame(this.#frame);
    await this.#complete(simulation, run);
  }

  stop(): void {
    this.#run += 1;
    cancelAnimationFrame(this.#frame);
  }

  #next(run: number): void {
    this.#frame = requestAnimationFrame((time) => void this.#tick(time, run));
  }

  async #tick(time: number, run: number): Promise<void> {
    const simulation = this.#simulation;
    if (!simulation || run !== this.#run) return;
    // After a pause, such as a hidden tab, carry on instead of catching up.
    const elapsed = Math.min(0.1, Math.max(0, (time - this.#lastFrame) / 1000));
    this.#lastFrame = time;
    this.#seconds = Math.min(timeline.end, this.#seconds + elapsed);
    await simulation.advanceTo(this.#seconds);
    if (run !== this.#run) return;
    if (this.#seconds >= timeline.end) {
      if (this.#experiment === calm) await this.start(calm, simulation.worlds.map((world) => world.protections));
      else await this.#complete(simulation, run);
      return;
    }
    this.#show(elapsed, time - this.#lastReport > 125);
    this.#next(run);
  }

  async #complete(simulation: Simulation, run: number): Promise<void> {
    await simulation.advanceTo(timeline.end);
    if (run !== this.#run) return;
    this.#seconds = timeline.end;
    this.#show(1, false);
    await simulation.advanceTo(timeline.end + settleSeconds);
    if (run !== this.#run) return;
    this.#finished = true;
    this.#show(0, true);
  }

  #show(elapsed: number, report: boolean): void {
    const simulation = this.#simulation;
    if (!simulation) return;
    const now = simulation.clock.now();
    for (const [index, world] of simulation.worlds.entries()) {
      if (!this.#finished) this.#crowds[index]?.draw(world, now, elapsed);
    }
    if (!report) return;
    this.#lastReport = performance.now();
    this.#report({
      experiment: this.#experiment,
      isCalm: this.#experiment === calm,
      seconds: this.#seconds,
      phase: phaseAt(this.#seconds, this.#finished),
      shops: simulation.worlds.map((world) => ({
        live: countLive(world, now),
        result: this.#finished ? finalScore(this.#experiment, world) : null,
      })),
    });
  }
}
