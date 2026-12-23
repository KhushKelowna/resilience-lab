import { describe, expect, it } from "vitest";
import { Declined, Disconnected } from "../lib/errors.ts";
import { seededRandom } from "../lib/random.ts";
import { createSettle, VirtualClock } from "../sim/virtual-clock.ts";
import type { Fault } from "./faults.ts";
import { allProtections, noProtections, type Protections } from "./protections.ts";
import { createPayments, createSeats, createSuggestions, type Handlers, type Send } from "./services.ts";
import { createShop, type ShopReply } from "./shop.ts";

function setUp(protections: Protections, capacity = 100) {
  const clock = new VirtualClock(createSettle());
  const random = seededRandom(1);
  const seats = createSeats(clock, random, capacity);
  const payments = createPayments(clock, random);
  const suggestions = createSuggestions(clock, random);
  const handlers: Handlers = { ...seats.handlers, ...payments.handlers, ...suggestions.handlers };
  const send: Send = (operation, body, signal) => {
    const handler = handlers[operation];
    if (!handler) throw new Error(operation);
    return new Promise((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason as Error));
      handler(body).then(resolve, reject);
    });
  };
  const shop = createShop(clock, random, send, protections);
  /** Runs one request and returns the reply with the time it took. */
  const finish = async (reply: Promise<ShopReply>, limit = 20_000) => {
    const start = clock.now();
    let result: (ShopReply & { ms: number }) | null = null;
    void reply.then((value) => (result = { ...value, ms: clock.now() - start }));
    await clock.advanceTo(start + limit);
    return result as (ShopReply & { ms: number }) | null;
  };
  return { clock, seats, payments, suggestions, shop, finish };
}

describe("services", () => {
  it("REQ-SHOP-003: charges a key once, and never after it was cancelled", async () => {
    const { clock, payments } = setUp(noProtections);
    const { "payments/charge": charge, "payments/cancel": cancel } = payments.handlers;
    const both = Promise.all([charge?.({ order: "a", key: "k" }), charge?.({ order: "a", key: "k" })]);
    await clock.advanceTo(1000);
    await both;
    expect(payments.book().charges).toHaveLength(1);
    const cancelled = cancel?.({ key: "k" });
    await clock.advanceTo(2000);
    await cancelled;
    const late = expect(charge?.({ order: "a", key: "k" })).rejects.toBeInstanceOf(Declined);
    await clock.advanceTo(3000);
    await late;
    expect(payments.book().charges).toHaveLength(0);
  });

  it("REQ-SHOP-005: never sells more seats than there are", async () => {
    const { clock, shop, seats, payments } = setUp(allProtections, 3);
    const replies = Promise.all(["a", "b", "c", "d", "e"].map((order) => shop.order(order)));
    await clock.advanceTo(10_000);
    expect((await replies).map(({ status }) => status).sort()).toEqual([200, 200, 200, 409, 409]);
    expect(seats.book()).toMatchObject({ left: 0 });
    expect(payments.book().charges).toHaveLength(3);
  });

  it("REQ-FAULT-001: does the work but loses the reply", async () => {
    const { clock, payments } = setUp(noProtections);
    payments.fault.set({ kind: "lose-replies", share: 1 });
    const lost = expect(payments.handlers["payments/charge"]?.({ order: "a", key: "k" })).rejects.toBeInstanceOf(Disconnected);
    await clock.advanceTo(1000);
    await lost;
    expect(payments.book().charges).toHaveLength(1);
  });

  it("REQ-FAULT-001: loses the work in progress when it crashes", async () => {
    const { clock, payments } = setUp(noProtections);
    payments.fault.set({ kind: "crash-loop", downMs: 100, upMs: 200 });
    await clock.advanceTo(150);
    const lost = expect(payments.handlers["payments/charge"]?.({ order: "a", key: "k" })).rejects.toBeInstanceOf(Disconnected);
    await clock.advanceTo(1000);
    await lost;
    expect(payments.book().charges).toHaveLength(0);
  });

  it("REQ-FAULT-002: disconnects stuck requests when the fault ends", async () => {
    const { clock, payments } = setUp(noProtections);
    payments.fault.set({ kind: "hang" });
    const stuck = expect(payments.handlers["payments/charge"]?.({ order: "a", key: "k" })).rejects.toBeInstanceOf(Disconnected);
    await clock.advanceTo(5000);
    payments.fault.set({ kind: "none" });
    await stuck;
  });
});

describe("shop", () => {
  it("REQ-SHOP-001: shows the page and sells a ticket", async () => {
    const { shop, finish, seats, payments } = setUp(noProtections);
    expect(await finish(shop.view())).toMatchObject({ status: 200, message: "100 seats left" });
    expect(await finish(shop.order("a"))).toMatchObject({ status: 200, message: "ticket-a" });
    expect(seats.book().tickets).toEqual(["a"]);
    expect(payments.book().charges).toHaveLength(1);
  });

  it("REQ-PROT-004: shows the page without suggestions, and fails without the fallback", async () => {
    const broken: Fault = { kind: "slow", ms: 4000 };
    const sturdy = setUp(allProtections);
    sturdy.suggestions.fault.set(broken);
    const reply = await sturdy.finish(sturdy.shop.view());
    expect(reply?.status).toBe(200);
    expect(reply?.ms).toBeLessThan(300);
    const bare = setUp({ ...allProtections, fallbacks: false });
    bare.suggestions.fault.set(broken);
    expect((await bare.finish(bare.shop.view()))?.status).toBe(502);
  });

  it("REQ-PROT-004: shows the last known number of seats", async () => {
    const { shop, finish, seats } = setUp(allProtections);
    seats.fault.set({ kind: "crash-loop", downMs: 60_000, upMs: 1 });
    expect((await finish(shop.view()))?.status).toBe(502);
    seats.fault.set({ kind: "none" });
    await finish(shop.view());
    seats.fault.set({ kind: "crash-loop", downMs: 60_000, upMs: 1 });
    expect(await finish(shop.view())).toMatchObject({ status: 200, message: "100 seats left" });
  });

  it("REQ-PROT-002: takes the money back when a reply never comes", async () => {
    const { shop, finish, seats, payments } = setUp(allProtections);
    payments.fault.set({ kind: "lose-replies", share: 1 });
    expect((await finish(shop.order("a"), 8000))?.status).toBe(502);
    expect(payments.book().charges).toHaveLength(0);
    expect(seats.book()).toEqual({ tickets: [], left: 100 });
  });

  it("REQ-PROT-002: charges three times without safe retries", async () => {
    const { shop, finish, payments } = setUp(noProtections);
    payments.fault.set({ kind: "lose-replies", share: 1 });
    expect((await finish(shop.order("a")))?.status).toBe(502);
    expect(payments.book().charges.map(({ order }) => order)).toEqual(["a", "a", "a"]);
  });

  it("REQ-PROT-001: waits forever without time limits", async () => {
    const { shop, finish, payments } = setUp(noProtections);
    payments.fault.set({ kind: "hang" });
    expect(await finish(shop.order("a"), 60_000)).toBeNull();
  });
});
