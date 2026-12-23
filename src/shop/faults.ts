import { type Clock, sleep } from "../lib/clock.ts";
import { Disconnected } from "../lib/errors.ts";
import type { Random } from "../lib/random.ts";

/** What can be broken on purpose (REQ-FAULT-001). */
export type Fault =
  | { kind: "none" }
  /** Every reply takes this much longer. */
  | { kind: "slow"; ms: number }
  /** Requests are accepted and never answered. */
  | { kind: "hang" }
  /** The work is done, but this share of replies never arrives. */
  | { kind: "lose-replies"; share: number }
  /** The service crashes, restarts after `downMs`, works for `upMs`, and crashes again. */
  | { kind: "crash-loop"; downMs: number; upMs: number };

export const noFault: Fault = { kind: "none" };

export interface FaultSwitch {
  readonly current: Fault;
  set(fault: Fault): void;
  /** Handles one request under the current fault. `work` takes `workMs`, then `apply` changes state. */
  handle<T>(workMs: number, apply: () => T): Promise<T>;
}

export function createFaultSwitch(clock: Clock, random: Random): FaultSwitch {
  let current: Fault = noFault;
  let since = 0;
  let release: (() => void)[] = [];

  /** Counts crashes, and says whether the service is down right now. */
  const crashes = (): { count: number; down: boolean } => {
    if (current.kind !== "crash-loop") return { count: 0, down: false };
    const elapsed = clock.now() - since;
    const cycle = current.downMs + current.upMs;
    return { count: Math.floor(elapsed / cycle) + 1, down: elapsed % cycle < current.downMs };
  };

  return {
    get current() {
      return current;
    },
    set(fault) {
      current = fault;
      since = clock.now();
      const stuck = release;
      release = [];
      for (const letGo of stuck) letGo();
    },
    async handle(workMs, apply) {
      const before = crashes();
      if (before.down) throw new Disconnected();
      if (current.kind === "hang") {
        // The service is restarted when the fault ends, which closes the stuck connections.
        await new Promise<void>((resolve) => release.push(resolve));
        throw new Disconnected();
      }
      await sleep(clock, workMs * (0.8 + random() * 0.4) + (current.kind === "slow" ? current.ms : 0));
      // Work in progress is lost in a crash.
      if (crashes().count > before.count) throw new Disconnected();
      const result = apply();
      if (current.kind === "lose-replies" && random() < current.share) throw new Disconnected();
      return result;
    },
  };
}
