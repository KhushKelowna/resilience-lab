import { CircuitBreaker, type BreakerState } from "../lib/breaker.ts";
import { type Clock, sleep } from "../lib/clock.ts";
import { CircuitOpen, Declined, LineFull } from "../lib/errors.ts";
import type { Random } from "../lib/random.ts";
import { withRetry } from "../lib/retry.ts";
import { withTimeLimit } from "../lib/time-limit.ts";
import { WorkerPool } from "../lib/worker-pool.ts";
import type { Protections } from "./protections.ts";
import { type Operation, type Operations, type Send, serviceNames, type ServiceName, serviceOf } from "./services.ts";

/** How many requests the shop can work on at the same time, like threads or database connections. */
export const workers = 24;
/** The longest line when there is a limit. */
export const lineLimit = 24;
const timeLimitMs: Record<ServiceName, number> = { seats: 400, payments: 1000, suggestions: 200 };
const breakerOptions = { window: 20, failures: 14, pauseMs: 1000 };

export interface ShopReply {
  /** 200 worked, 409 a clear no, 502 something behind the shop failed, 503 too busy. */
  status: 200 | 409 | 502 | 503;
  message: string;
}

export interface Shop {
  /** Shows the page with the seats that are left and other shows. */
  view(onStart?: () => void): Promise<ShopReply>;
  /** Holds a seat, takes the payment, and hands over the ticket. */
  order(order: string, onStart?: () => void): Promise<ShopReply>;
  state(): { active: number; waiting: number; breakers: Record<ServiceName, BreakerState> };
}

export function createShop(clock: Clock, random: Random, send: Send, protections: Protections): Shop {
  const pool = new WorkerPool(workers, protections.lineLimit ? lineLimit : undefined);
  const breakers: Record<ServiceName, CircuitBreaker> = {
    seats: new CircuitBreaker(clock, breakerOptions),
    payments: new CircuitBreaker(clock, breakerOptions),
    suggestions: new CircuitBreaker(clock, breakerOptions),
  };
  let lastSeatCount: number | null = null;

  /** One request to a service, with the time limit and the circuit breaker if they are on. */
  const call = <O extends Operation>(operation: O, body: Operations[O]["body"]): Promise<Operations[O]["reply"]> => {
    const service = serviceOf(operation);
    const limited = () =>
      protections.timeLimits
        ? withTimeLimit(clock, timeLimitMs[service], (signal) => send(operation, body, signal))
        : send(operation, body);
    return protections.circuitBreakers ? breakers[service].run(limited) : limited();
  };

  /** A step of an order. Without safe retries it is tried three times at once, like many shops do. */
  const step = <T>(run: (attempt: number) => Promise<T>, waitForBreaker: boolean): Promise<T> =>
    withRetry(
      clock,
      random,
      {
        attempts: protections.safeRetries ? 5 : 3,
        waitMs: protections.safeRetries ? 160 : 0,
        shouldRetry: (error) => !(error instanceof Declined) && (waitForBreaker || !(error instanceof CircuitOpen)),
      },
      run,
    );

  /** Undoes an order whose outcome is unknown, and keeps trying until both services agree (REQ-SHOP-003). */
  const undo = (order: string): void => {
    const until = async (run: () => Promise<unknown>) => {
      for (let wait = 250; ; wait = Math.min(wait * 2, 2000)) {
        try {
          await run();
          return;
        } catch {
          await sleep(clock, wait);
        }
      }
    };
    void until(() => call("payments/cancel", { key: order }));
    void until(() => call("seats/release", { order }));
  };

  const inPool = async (onStart: (() => void) | undefined, work: () => Promise<ShopReply>): Promise<ShopReply> => {
    try {
      return await pool.run(() => {
        onStart?.();
        return work();
      });
    } catch (error) {
      if (error instanceof LineFull) return { status: 503, message: "It is very busy. Please try again in a moment." };
      if (error instanceof Declined) return { status: 409, message: error.message };
      return { status: 502, message: "Something went wrong." };
    }
  };

  return {
    view: (onStart) =>
      inPool(onStart, async () => {
        try {
          lastSeatCount = (await call("seats/count", {})).left;
        } catch (error) {
          // The last known number is better than no page.
          if (!protections.fallbacks || lastSeatCount === null) throw error;
        }
        try {
          await call("suggestions/list", {});
        } catch (error) {
          if (!protections.fallbacks) throw error;
        }
        return { status: 200, message: `${lastSeatCount} seats left` };
      }),

    order: (order, onStart) =>
      inPool(onStart, async () => {
        let mustUndo = false;
        try {
          await step(() => call("seats/hold", { order }), true);
          mustUndo = true;
          await step(
            (attempt) =>
              call("payments/charge", { order, key: protections.safeRetries ? order : `${order}-try-${attempt}` }),
            false,
          );
          const { ticket } = await step(() => call("seats/confirm", { order }), true);
          return { status: 200, message: ticket };
        } catch (error) {
          if (protections.safeRetries && (mustUndo || !(error instanceof Declined))) undo(order);
          throw error;
        }
      }),

    state: () => ({
      active: pool.active,
      waiting: pool.waiting,
      breakers: Object.fromEntries(serviceNames.map((name) => [name, breakers[name].state])) as Record<
        ServiceName,
        BreakerState
      >,
    }),
  };
}
