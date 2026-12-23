import type { Clock } from "./clock.ts";
import { TimeLimitReached } from "./errors.ts";

/** Runs a call and gives up on it after `ms`. The signal tells the call to stop (REQ-PROT-001). */
export function withTimeLimit<T>(clock: Clock, ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const cancel = clock.after(ms, () => {
      const error = new TimeLimitReached(ms);
      reject(error);
      controller.abort(error);
    });
    run(controller.signal).then(resolve, reject).finally(cancel);
  });
}
