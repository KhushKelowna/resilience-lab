import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { systemClock } from "../lib/clock.ts";
import { Declined, Disconnected } from "../lib/errors.ts";
import { createSeats } from "../shop/services.ts";
import { faultSchema, host, httpSend, serveJson, serviceRoutes } from "./http.ts";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function start() {
  const server = serveJson(serviceRoutes(createSeats(systemClock, Math.random, 1)));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port, address } = server.address() as AddressInfo;
  const url = `http://${host}:${port}`;
  return { url, address, send: httpSend({ seats: url, payments: url, suggestions: url }) };
}
const post = (url: string, body: string) => fetch(url, { method: "POST", body });

describe("real servers", () => {
  it("REQ-SAFE-002: listens on this machine only", async () => {
    expect((await start()).address).toBe("127.0.0.1");
  });

  it("REQ-SIM-003: serves the same operations over HTTP", async () => {
    const { send } = await start();
    expect(await send("seats/count", {})).toEqual({ left: 1 });
    expect(await send("seats/hold", { order: "a" })).toEqual({ held: true });
    await expect(send("seats/hold", { order: "b" })).rejects.toEqual(new Declined("sold out"));
  });

  it("REQ-FAULT-001: closes the connection when a reply is lost", async () => {
    const { url, send } = await start();
    expect((await post(`${url}/fault`, '{"kind":"lose-replies","share":1}')).status).toBe(200);
    await expect(send("seats/hold", { order: "a" })).rejects.toBeInstanceOf(Disconnected);
    await post(`${url}/fault`, '{"kind":"none"}');
    expect(await send("seats/count", {})).toEqual({ left: 0 });
  });

  it("rejects requests that are not valid", async () => {
    const { url } = await start();
    expect((await post(`${url}/seats/hold`, "{}")).status).toBe(400);
    expect((await post(`${url}/seats/hold`, "{")).status).toBe(400);
    expect((await post(`${url}/payments/charge`, "{}")).status).toBe(404);
    expect(faultSchema.safeParse({ kind: "lose-replies", share: 2 }).success).toBe(false);
  });
});
