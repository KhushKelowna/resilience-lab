import { type Clock, sleep } from "../lib/clock.ts";
import { type Random, seededRandom } from "../lib/random.ts";
import type { Books, Visit } from "../experiments/score.ts";
import { type Experiment, orderShare, normalRate, patienceMs, seatCapacity, timeline } from "../experiments/experiments.ts";
import { noFault } from "../shop/faults.ts";
import type { Protections } from "../shop/protections.ts";
import { createPayments, createSeats, createSuggestions, type Handlers, type Send } from "../shop/services.ts";
import { createShop, type Shop } from "../shop/shop.ts";

/** One visitor in the simulator, with enough detail to draw them. Times are pretend milliseconds. */
export interface SimVisit {
  id: number;
  kind: "view" | "order";
  arrivedAt: number;
  /** When a worker took the request. */
  startedAt: number | null;
  /** When the visitor got an answer or left. */
  endedAt: number | null;
  /** When the shop finished. It keeps working for visitors who have left. */
  finishedAt: number | null;
  /** The HTTP status, 0 when the visitor left without an answer, null while waiting. */
  status: number | null;
}

export interface World {
  readonly protections: Protections;
  readonly shop: Shop;
  readonly visits: readonly SimVisit[];
  arrive(id: number, kind: SimVisit["kind"]): void;
  setFault(experiment: Experiment, on: boolean): void;
  books(): Books;
}

/** A shop and the services behind it, connected by a pretend network that takes 1 ms each way. */
export function createWorld(clock: Clock, seed: number, protections: Protections): World {
  const random = (salt: number): Random => seededRandom(seed * 31 + salt);
  const services = {
    seats: createSeats(clock, random(1), seatCapacity),
    payments: createPayments(clock, random(2)),
    suggestions: createSuggestions(clock, random(3)),
  };
  const handlers: Handlers = { ...services.seats.handlers, ...services.payments.handlers, ...services.suggestions.handlers };

  const send: Send = async (operation, body, signal) => {
    const handler = handlers[operation];
    if (!handler) throw new Error(`No service handles ${operation}`);
    await sleep(clock, 1, signal);
    // The service keeps working when the caller gives up, as a real one does.
    const reply = handler(body);
    const aborted = new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    });
    const result = await Promise.race([reply, aborted]);
    await sleep(clock, 1, signal);
    return result;
  };

  const shop = createShop(clock, random(4), send, protections);
  const visits: SimVisit[] = [];
  return {
    protections,
    shop,
    visits,
    arrive(id, kind) {
      const visit: SimVisit = { id, kind, arrivedAt: clock.now(), startedAt: null, endedAt: null, finishedAt: null, status: null };
      visits.push(visit);
      const finish = (status: number) => {
        if (visit.endedAt !== null) return;
        visit.endedAt = clock.now();
        visit.status = status;
      };
      const cancelPatience = clock.after(patienceMs, () => finish(0));
      const onStart = () => {
        visit.startedAt = clock.now();
      };
      const reply = kind === "view" ? shop.view(onStart) : shop.order(`order-${id}`, onStart);
      void reply.then(({ status }) => {
        cancelPatience();
        visit.finishedAt = clock.now();
        finish(status);
      });
    },
    setFault({ fault }, on) {
      if (fault) services[fault.service].fault.set(on ? fault.fault : noFault);
    },
    books: () => ({ payments: services.payments.book(), seats: services.seats.book() }),
  };
}

export const toVisit = (visit: SimVisit): Visit => ({
  kind: visit.kind,
  at: visit.arrivedAt / 1000,
  status: visit.status ?? 0,
  ms: (visit.endedAt ?? visit.arrivedAt + patienceMs) - visit.arrivedAt,
});

export interface Arrival {
  at: number;
  id: number;
  kind: SimVisit["kind"];
}

/** The same crowd for every shop: when each visitor arrives and what they want (REQ-SIM-002). */
export function planArrivals(experiment: Experiment, seed: number): Arrival[] {
  const random = seededRandom(seed);
  const arrivals: Arrival[] = [];
  let at = 0;
  while (at < timeline.end * 1000) {
    const inFault = at >= timeline.faultStart * 1000 && at < timeline.faultEnd * 1000;
    arrivals.push({ at, id: arrivals.length + 1, kind: random() < orderShare ? "order" : "view" });
    at += 1000 / (inFault ? experiment.rate : normalRate);
  }
  return arrivals;
}
