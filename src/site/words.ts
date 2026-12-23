import type { CheckId, ExperimentId } from "../experiments/experiments.ts";
import type { Summary } from "../experiments/score.ts";
import type { ProtectionName } from "../shop/protections.ts";

export const protectionWords: Record<ProtectionName, { name: string; what: string }> = {
  timeLimits: { name: "Time limits", what: "Stop waiting for a service that is too slow." },
  safeRetries: { name: "Safe retries", what: "Try again without charging again. If unsure, return the money." },
  circuitBreakers: { name: "Circuit breakers", what: "Stop calling a service that keeps failing, and check now and then." },
  fallbacks: { name: "Fallbacks", what: "Show the page without the part that is missing." },
  lineLimit: { name: "A line limit", what: "When it is full, say “try again soon” at once." },
};

/** Short names for the grid. */
export const breakageWords: Record<CheckId, string> = {
  browsing: "page views fail",
  orders: "orders fail",
  served: "almost nobody gets served",
  refusals: "people wait for nothing",
  "charged-once": "people pay twice",
  "charged-with-ticket": "people pay for no ticket",
  "no-ticket-unpaid": "tickets go out unpaid",
  recovery: "it stays broken after",
};

/** The one number that tells the story of each experiment. */
export const headline: Record<ExperimentId, { label: string; read: (summary: Summary) => string }> = {
  "slow-suggestions": { label: "Page views within 1 second", read: (summary) => shareOf(summary, "browsing") },
  "lost-payment-replies": { label: "People charged twice", read: (summary) => String(summary.chargedTwice) },
  "payments-hang": { label: "Page views within 1 second", read: (summary) => shareOf(summary, "browsing") },
  "seats-crash": { label: "People charged with no ticket", read: (summary) => String(summary.chargedWithoutTicket) },
  rush: { label: "Visitors served within 1 second", read: (summary) => shareOf(summary, "served") },
};

function shareOf(summary: Summary, id: CheckId): string {
  const value = summary.checks.find((check) => check.id === id)?.value;
  return value === undefined || value === null ? "not measured" : `${Math.floor(value * 100)}%`;
}

export const list = (words: readonly string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
