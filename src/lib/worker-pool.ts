import { LineFull } from "./errors.ts";

/** A fixed number of workers. Extra requests wait in a line, which can have a limit (REQ-PROT-005). */
export class WorkerPool {
  #active = 0;
  readonly #waiting: (() => void)[] = [];
  readonly #workers: number;
  readonly #lineLimit: number;

  constructor(workers: number, lineLimit = Number.POSITIVE_INFINITY) {
    this.#workers = workers;
    this.#lineLimit = lineLimit;
  }

  get active(): number {
    return this.#active;
  }

  get waiting(): number {
    return this.#waiting.length;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.#active < this.#workers) this.#active += 1;
    else if (this.#waiting.length >= this.#lineLimit) throw new LineFull();
    // The finishing request hands its worker over, so `active` does not change.
    else await new Promise<void>((start) => this.#waiting.push(start));
    try {
      return await work();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#active -= 1;
    }
  }
}
