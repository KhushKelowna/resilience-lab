import type { Clock } from "../lib/clock.ts";
import { Declined } from "../lib/errors.ts";
import type { Random } from "../lib/random.ts";
import { createFaultSwitch, type FaultSwitch } from "./faults.ts";

/** Every request the shop can send, with its body and its reply. */
export interface Operations {
  "seats/count": { body: Record<string, never>; reply: { left: number } };
  "seats/hold": { body: { order: string }; reply: { held: true } };
  "seats/confirm": { body: { order: string }; reply: { ticket: string } };
  "seats/release": { body: { order: string }; reply: { released: true } };
  "payments/charge": { body: { order: string; key: string }; reply: { charged: true } };
  "payments/cancel": { body: { key: string }; reply: { cancelled: true } };
  "suggestions/list": { body: Record<string, never>; reply: { shows: string[] } };
}
export type Operation = keyof Operations;
export type ServiceName = "seats" | "payments" | "suggestions";
export const serviceNames: readonly ServiceName[] = ["seats", "payments", "suggestions"];

export const serviceOf = (operation: Operation): ServiceName => operation.split("/")[0] as ServiceName;

/** Sends one request to a service. Real servers use HTTP, the browser demo a pretend network. */
export type Send = <O extends Operation>(
  operation: O,
  body: Operations[O]["body"],
  signal?: AbortSignal,
) => Promise<Operations[O]["reply"]>;

export type Handlers = { [O in Operation]?: (body: Operations[O]["body"]) => Promise<Operations[O]["reply"]> };

export interface SeatsBook {
  tickets: string[];
  left: number;
}
export interface PaymentsBook {
  /** One line for each charge that was not cancelled. */
  charges: { order: string; key: string }[];
}

interface Service<Book> {
  fault: FaultSwitch;
  handlers: Handlers;
  book: () => Book;
}

/** How long each kind of work takes, before any fault (REQ-SHOP-004). */
export const workMs = { seats: 30, payments: 250, suggestions: 40 } as const;

/** Holds, sells and releases seats. Every operation can be repeated safely for the same order. */
export function createSeats(clock: Clock, random: Random, capacity: number): Service<SeatsBook> {
  const fault = createFaultSwitch(clock, random);
  const held = new Set<string>();
  const sold = new Set<string>();
  const left = () => capacity - held.size - sold.size;
  return {
    fault,
    book: () => ({ tickets: [...sold], left: left() }),
    handlers: {
      "seats/count": () => fault.handle(workMs.seats, () => ({ left: left() })),
      "seats/hold": ({ order }) =>
        fault.handle(workMs.seats, () => {
          if (!held.has(order) && !sold.has(order)) {
            if (left() <= 0) throw new Declined("sold out");
            held.add(order);
          }
          return { held: true };
        }),
      "seats/confirm": ({ order }) =>
        fault.handle(workMs.seats, () => {
          if (!held.has(order) && !sold.has(order)) throw new Declined("the seat is not held");
          held.delete(order);
          sold.add(order);
          return { ticket: `ticket-${order}` };
        }),
      "seats/release": ({ order }) =>
        fault.handle(workMs.seats, () => {
          held.delete(order);
          sold.delete(order);
          return { released: true };
        }),
    },
  };
}

/** Charges cards. The same key is charged once, and a cancelled key can never be charged (REQ-SHOP-003). */
export function createPayments(clock: Clock, random: Random): Service<PaymentsBook> {
  const fault = createFaultSwitch(clock, random);
  const charges = new Map<string, string>();
  const cancelled = new Set<string>();
  return {
    fault,
    book: () => ({ charges: [...charges].map(([key, order]) => ({ key, order })) }),
    handlers: {
      "payments/charge": ({ order, key }) =>
        fault.handle(workMs.payments, () => {
          if (cancelled.has(key)) throw new Declined("this payment was cancelled");
          charges.set(key, order);
          return { charged: true };
        }),
      "payments/cancel": ({ key }) =>
        fault.handle(workMs.payments, () => {
          cancelled.add(key);
          charges.delete(key);
          return { cancelled: true };
        }),
    },
  };
}

/** "You may also like". Nice to have: the shop can work without it. */
export function createSuggestions(clock: Clock, random: Random): Service<Record<string, never>> {
  const fault = createFaultSwitch(clock, random);
  return {
    fault,
    book: () => ({}),
    handlers: {
      "suggestions/list": () => fault.handle(workMs.suggestions, () => ({ shows: ["Tin Moon", "The Late Ferries"] })),
    },
  };
}
