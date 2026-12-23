import type { Clock } from "../lib/clock.ts";

interface Timer {
  at: number;
  order: number;
  callback: () => void;
  cancelled: boolean;
}

/** Lets every promise that is ready run before pretend time moves on. */
export type Settle = () => Promise<void>;

/** A clock that moves only when told to, in steps of one millisecond (REQ-SIM-001). */
export class VirtualClock implements Clock {
  #now = 0;
  #order = 0;
  /** A binary heap, earliest timer first. */
  readonly #heap: Timer[] = [];
  readonly #settle: Settle;

  constructor(settle: Settle) {
    this.#settle = settle;
  }

  now(): number {
    return this.#now;
  }

  after(ms: number, callback: () => void): () => void {
    this.#order += 1;
    const timer: Timer = { at: this.#now + Math.max(1, Math.round(ms)), order: this.#order, callback, cancelled: false };
    this.#push(timer);
    return () => {
      timer.cancelled = true;
    };
  }

  /** Moves to `target`, running every timer on the way. */
  async advanceTo(target: number): Promise<void> {
    await this.#settle();
    for (let next = this.#heap[0]; next && next.at <= target; next = this.#heap[0]) {
      this.#now = next.at;
      let ran = false;
      while (this.#heap[0]?.at === this.#now) {
        const timer = this.#pop();
        if (timer.cancelled) continue;
        timer.callback();
        ran = true;
      }
      if (ran) await this.#settle();
    }
    this.#now = Math.max(this.#now, target);
  }

  #before(a: number, b: number): boolean {
    const first = this.#heap[a];
    const second = this.#heap[b];
    if (!first || !second) return false;
    return first.at < second.at || (first.at === second.at && first.order < second.order);
  }

  #swap(a: number, b: number): void {
    const first = this.#heap[a] as Timer;
    this.#heap[a] = this.#heap[b] as Timer;
    this.#heap[b] = first;
  }

  #push(timer: Timer): void {
    let index = this.#heap.push(timer) - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.#before(index, parent)) break;
      this.#swap(index, parent);
      index = parent;
    }
  }

  #pop(): Timer {
    this.#swap(0, this.#heap.length - 1);
    const timer = this.#heap.pop() as Timer;
    let index = 0;
    for (;;) {
      const left = index * 2 + 1;
      const smallest = [left, left + 1].reduce((best, child) => (this.#before(child, best) ? child : best), index);
      if (smallest === index) return timer;
      this.#swap(index, smallest);
      index = smallest;
    }
  }
}

/** Waits for one turn of the event loop, which runs every promise callback that is ready. */
export function createSettle(): Settle {
  const { port1, port2 } = new MessageChannel();
  let done: (() => void) | null = null;
  port1.onmessage = () => {
    const resolve = done;
    done = null;
    resolve?.();
  };
  // In Node an open port keeps the process alive, so it is only held while a turn is pending.
  const port = port1 as { ref?: () => void; unref?: () => void };
  port.unref?.();
  let running: Promise<void> | null = null;
  return () => {
    running ??= new Promise<void>((resolve) => {
      done = () => {
        running = null;
        port.unref?.();
        resolve();
      };
      port.ref?.();
      port2.postMessage(null);
    });
    return running;
  };
}
