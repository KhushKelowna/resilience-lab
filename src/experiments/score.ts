import type { PaymentsBook, SeatsBook } from "../shop/services.ts";
import { type CheckId, type Experiment, goodMs, timeline } from "./experiments.ts";

/** One visitor's request, as the visitor saw it. The simulator and k6 both produce these (REQ-SCORE-001). */
export interface Visit {
  kind: "view" | "order";
  /** Seconds from the start of the experiment. */
  at: number;
  /** The HTTP status, or 0 when the visitor left without an answer. */
  status: number;
  ms: number;
}

export interface Books {
  payments: PaymentsBook;
  seats: SeatsBook;
}

export interface Check {
  id: CheckId;
  passed: boolean;
  /** What was measured, as a number for charts and as words for people. */
  value: number | null;
  measured: string;
}

export interface Summary {
  visits: number;
  /** Requests answered well, refused at once, failed, and abandoned while the fault was on. */
  duringFault: { good: number; slow: number; refused: number; failed: number; left: number; total: number };
  medianMs: number;
  p95Ms: number;
  chargedTwice: number;
  chargedWithoutTicket: number;
  /** Seconds from the end of the fault until the shop was healthy, or null if it never was. */
  recoverySeconds: number | null;
  checks: Check[];
  /** The share of good answers in each second. Null when nobody arrived. */
  goodPerSecond: (number | null)[];
}

export const checkNames: Record<CheckId, string> = {
  browsing: "95% of page views answered within 1 second",
  orders: "90% of orders completed within 4 seconds",
  served: "At least a third of the rush served within 1 second",
  refusals: "Everyone else told to wait within 1 second",
  "charged-once": "Nobody charged twice",
  "charged-with-ticket": "Nobody charged without a ticket",
  "no-ticket-unpaid": "No ticket without a payment",
  recovery: "Healthy again within 5 seconds of the fault ending",
};

const orderGoodMs = 4000;
const recoveryLimit = 5;

export const isGood = (visit: Visit): boolean => visit.status === 200 && visit.ms <= goodMs;

export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

/** The share of good answers among the visitors who arrived in each second. */
export function goodPerSecond(visits: readonly Visit[], seconds: number): (number | null)[] {
  const good = new Array<number>(seconds).fill(0);
  const all = new Array<number>(seconds).fill(0);
  for (const visit of visits) {
    const second = Math.floor(visit.at);
    if (second < 0 || second >= seconds) continue;
    all[second] = (all[second] ?? 0) + 1;
    if (isGood(visit)) good[second] = (good[second] ?? 0) + 1;
  }
  return all.map((count, second) => (count === 0 ? null : (good[second] ?? 0) / count));
}

/** The first of three healthy seconds in a row after the fault, counted from its end (REQ-SCORE-004). */
export function recoverySeconds(perSecond: readonly (number | null)[], faultEnd: number): number | null {
  for (let second = faultEnd; second + 3 <= perSecond.length; second += 1) {
    if (perSecond.slice(second, second + 3).every((share) => share !== null && share >= 0.95)) return second - faultEnd;
  }
  return null;
}

/** Compares the two books: who paid more than once, and who paid and has no ticket (REQ-SCORE-003). */
export function auditBooks(books: Books): { chargedTwice: number; chargedWithoutTicket: number; unpaidTickets: number } {
  const chargesPerOrder = new Map<string, number>();
  for (const { order } of books.payments.charges) chargesPerOrder.set(order, (chargesPerOrder.get(order) ?? 0) + 1);
  const tickets = new Set(books.seats.tickets);
  return {
    chargedTwice: [...chargesPerOrder.values()].filter((count) => count > 1).length,
    chargedWithoutTicket: [...chargesPerOrder.keys()].filter((order) => !tickets.has(order)).length,
    unpaidTickets: [...tickets].filter((order) => !chargesPerOrder.has(order)).length,
  };
}

const share = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole);
const percent = (value: number): string => `${Math.floor(value * 1000) / 10}%`;
const people = (count: number): string => (count === 1 ? "1 person" : `${count} people`);

/** Scores one run of one experiment (REQ-SCORE). */
export function score(experiment: Experiment, visits: readonly Visit[], books: Books): Summary {
  const during = visits.filter((visit) => visit.at >= timeline.faultStart && visit.at < timeline.faultEnd);
  const views = during.filter((visit) => visit.kind === "view");
  const orders = during.filter((visit) => visit.kind === "order");
  const refused = during.filter((visit) => visit.status === 503);
  const perSecond = goodPerSecond(visits, timeline.end);
  const recovery = recoverySeconds(perSecond, timeline.faultEnd);
  const audit = auditBooks(books);
  const good = during.filter(isGood).length;
  const notServed = during.filter((visit) => visit.status !== 200);
  const refusedFast = notServed.filter((visit) => visit.status === 503 && visit.ms <= goodMs);

  const atLeast = (id: CheckId, value: number, limit: number): Check => ({ id, passed: value >= limit, value, measured: percent(value) });
  const none = (id: CheckId, count: number, words: string): Check => ({ id, passed: count === 0, value: count, measured: words });
  const run: Record<CheckId, () => Check> = {
    browsing: () => atLeast("browsing", share(views.filter(isGood).length, views.length), 0.95),
    orders: () => atLeast("orders", share(orders.filter((o) => o.status === 200 && o.ms <= orderGoodMs).length, orders.length), 0.9),
    served: () => atLeast("served", share(good, during.length), 1 / 3),
    refusals: () => atLeast("refusals", notServed.length === 0 ? 1 : share(refusedFast.length, notServed.length), 0.99),
    "charged-once": () => none("charged-once", audit.chargedTwice, people(audit.chargedTwice)),
    "charged-with-ticket": () => none("charged-with-ticket", audit.chargedWithoutTicket, people(audit.chargedWithoutTicket)),
    "no-ticket-unpaid": () =>
      none("no-ticket-unpaid", audit.unpaidTickets, audit.unpaidTickets === 1 ? "1 ticket" : `${audit.unpaidTickets} tickets`),
    recovery: () => ({
      id: "recovery",
      passed: recovery !== null && recovery <= recoveryLimit,
      value: recovery,
      measured: recovery === null ? `not within ${timeline.end - timeline.faultEnd} seconds` : recovery === 1 ? "1 second" : `${recovery} seconds`,
    }),
  };

  return {
    visits: visits.length,
    duringFault: {
      good,
      slow: during.filter((visit) => visit.status === 200 && !isGood(visit)).length,
      refused: refused.length,
      failed: during.filter((visit) => visit.status !== 200 && visit.status !== 503 && visit.status !== 0).length,
      left: during.filter((visit) => visit.status === 0).length,
      total: during.length,
    },
    medianMs: Math.round(percentile(during.map((visit) => visit.ms), 0.5)),
    p95Ms: Math.round(percentile(during.map((visit) => visit.ms), 0.95)),
    chargedTwice: audit.chargedTwice,
    chargedWithoutTicket: audit.chargedWithoutTicket,
    recoverySeconds: recovery,
    checks: experiment.checks.map((id) => run[id]()),
    goodPerSecond: perSecond,
  };
}

/** The experiment holds when the protected shop passes everything and the unprotected one breaks as expected (REQ-SCORE-005). */
export function verdict(experiment: Experiment, unprotectedRun: Summary, protectedRun: Summary): string[] {
  const problems: string[] = [];
  for (const check of protectedRun.checks) {
    if (!check.passed) problems.push(`The protected shop failed "${checkNames[check.id]}": ${check.measured}.`);
  }
  for (const check of unprotectedRun.checks) {
    if (experiment.breaks.includes(check.id) && check.passed)
      problems.push(`The unprotected shop passed "${checkNames[check.id]}" (${check.measured}), so the experiment proves nothing.`);
  }
  return problems;
}
