import type { Fault } from "../shop/faults.ts";
import type { ServiceName } from "../shop/services.ts";

/** When things happen in every experiment, in seconds from the start (REQ-EXP-001). */
export const timeline = { faultStart: 5, faultEnd: 20, end: 32 } as const;
/** Visitors per second on a normal day. */
export const normalRate = 30;
/** The share of visitors who buy a ticket. The rest look at the page. */
export const orderShare = 0.2;
/** A visitor leaves when nothing has happened for this long. */
export const patienceMs = 8000;
/** An answer within this time counts as good. */
export const goodMs = 1000;
/** More seats than any experiment can sell. */
export const seatCapacity = 5000;

export type ExperimentId =
  | "slow-suggestions"
  | "lost-payment-replies"
  | "payments-hang"
  | "seats-crash"
  | "rush";

export type CheckId = "browsing" | "orders" | "served" | "refusals" | "charged-once" | "no-ticket-unpaid" | "charged-with-ticket" | "recovery";

export interface Experiment {
  id: ExperimentId;
  name: string;
  /** What goes wrong, in one sentence. */
  what: string;
  fault: { service: ServiceName; fault: Fault } | null;
  /** Visitors per second while the fault is on. */
  rate: number;
  /** The checks the protected shop must pass. */
  checks: readonly CheckId[];
  /** The checks the unprotected shop must fail. If it passes them, the experiment proves nothing. */
  breaks: readonly CheckId[];
}

const always = ["charged-once", "charged-with-ticket", "no-ticket-unpaid", "recovery"] as const;

export const experiments: readonly Experiment[] = [
  {
    id: "slow-suggestions",
    name: "Suggestions get slow",
    what: "“You may also like” takes 4 seconds longer. The shop doesn’t even need it.",
    fault: { service: "suggestions", fault: { kind: "slow", ms: 4000 } },
    rate: normalRate,
    checks: ["browsing", "orders", ...always],
    breaks: ["browsing", "orders"],
  },
  {
    id: "lost-payment-replies",
    name: "Payment replies get lost",
    what: "The card is charged, but one reply in four never arrives.",
    fault: { service: "payments", fault: { kind: "lose-replies", share: 0.25 } },
    rate: normalRate,
    checks: ["browsing", "orders", ...always],
    breaks: ["charged-once"],
  },
  {
    id: "payments-hang",
    name: "Payments stop answering",
    what: "The payment service takes requests and never replies. Nobody can buy, but people should still be able to look.",
    fault: { service: "payments", fault: { kind: "hang" } },
    rate: normalRate,
    checks: ["browsing", ...always],
    breaks: ["browsing"],
  },
  {
    id: "seats-crash",
    name: "Seat service keeps crashing",
    what: "The service that knows which seats are free crashes every 3 seconds.",
    fault: { service: "seats", fault: { kind: "crash-loop", downMs: 1000, upMs: 2000 } },
    rate: normalRate,
    checks: ["browsing", "orders", ...always],
    breaks: ["browsing"],
  },
  {
    id: "rush",
    name: "Everyone arrives at once",
    what: "Tickets go on sale and 15 times the usual crowd turns up. It is more than the shop can serve.",
    fault: null,
    rate: normalRate * 15,
    checks: ["served", "refusals", ...always],
    breaks: ["served"],
  },
];

export function experimentById(id: string): Experiment {
  const found = experiments.find((experiment) => experiment.id === id);
  if (!found) throw new Error(`There is no experiment "${id}". Use one of: ${experiments.map((e) => e.id).join(", ")}`);
  return found;
}
