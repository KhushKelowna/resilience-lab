import { type Experiment, goodMs, normalRate, timeline } from "../experiments/experiments.ts";
import { auditBooks, goodPerSecond, score, type Summary } from "../experiments/score.ts";
import type { BreakerState } from "../lib/breaker.ts";
import type { ServiceName } from "../shop/services.ts";
import type { World } from "../sim/world.ts";
import { toVisit } from "../sim/world.ts";

/** Normal traffic with nothing broken, shown before anyone presses a button. */
export const calm: Experiment = {
  id: "rush",
  name: "A normal day",
  what: "30 visitors a second. Both shops are fine.",
  fault: null,
  rate: normalRate,
  checks: [],
  breaks: [],
};

export interface LiveCounts {
  served: number;
  waiting: number;
  refused: number;
  /** Failed, or left without an answer. */
  lost: number;
  /** People charged twice, or charged with no ticket. */
  overcharged: number;
  goodPerSecond: (number | null)[];
  breakers: Record<ServiceName, BreakerState>;
}

/** Orders younger than this may still be on their way to a ticket or a refund. */
const settledMs = 4000;

/** The numbers under a shop while it runs. */
export function countLive(world: World, now: number): LiveCounts {
  const counts = { served: 0, waiting: 0, refused: 0, lost: 0 };
  const open = new Set<string>();
  const answered = [];
  for (const visit of world.visits) {
    if (visit.kind === "order" && (visit.finishedAt === null || now - visit.finishedAt < settledMs)) open.add(`order-${visit.id}`);
    if (visit.status === null) counts.waiting += 1;
    else if (visit.status === 200) counts.served += 1;
    else if (visit.status === 503) counts.refused += 1;
    else counts.lost += 1;
    // A second counts once everyone who arrived in it has an answer or has waited too long for a good one.
    if (visit.status !== null || now - visit.arrivedAt > goodMs) answered.push(toVisit(visit));
  }
  const books = world.books();
  const audit = auditBooks({
    seats: books.seats,
    payments: { charges: books.payments.charges.filter(({ order }) => !open.has(order)) },
  });
  return {
    ...counts,
    overcharged: audit.chargedTwice + audit.chargedWithoutTicket,
    goodPerSecond: goodPerSecond(answered, timeline.end),
    breakers: world.shop.state().breakers,
  };
}

export const finalScore = (experiment: Experiment, world: World): Summary =>
  score(experiment, world.visits.map(toVisit), world.books());

export type Phase = "calm" | "broken" | "recovering" | "done";

export function phaseAt(seconds: number, finished: boolean): Phase {
  if (finished) return "done";
  if (seconds < timeline.faultStart) return "calm";
  return seconds < timeline.faultEnd ? "broken" : "recovering";
}
