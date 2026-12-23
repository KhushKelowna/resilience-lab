/** Starts one server: `tsx src/server/main.ts <shop|seats|payments|suggestions> <first port> [with|without]`. */
import { z } from "zod";
import { seatCapacity } from "../experiments/experiments.ts";
import { systemClock } from "../lib/clock.ts";
import { allProtections, noProtections } from "../shop/protections.ts";
import { createPayments, createSeats, createSuggestions } from "../shop/services.ts";
import { createShop } from "../shop/shop.ts";
import { host, httpSend, type Route, serveJson, serviceRoutes } from "./http.ts";
import { portOf, serverNames } from "./ports.ts";

const name = z.enum(serverNames).parse(process.argv[2]);
const firstPort = z.coerce.number().int().min(1024).max(65_000).parse(process.argv[3]);
const url = (server: (typeof serverNames)[number]) => `http://${host}:${portOf(server, firstPort)}`;

function routes(): (path: string) => Route | undefined {
  switch (name) {
    case "seats":
      return serviceRoutes(createSeats(systemClock, Math.random, seatCapacity));
    case "payments":
      return serviceRoutes(createPayments(systemClock, Math.random));
    case "suggestions":
      return serviceRoutes(createSuggestions(systemClock, Math.random));
    case "shop": {
      const protections = z.enum(["with", "without"]).parse(process.argv[4]) === "with" ? allProtections : noProtections;
      const send = httpSend({ seats: url("seats"), payments: url("payments"), suggestions: url("suggestions") });
      const shop = createShop(systemClock, Math.random, send, protections);
      const pages: Record<string, Route> = {
        "/health": () => ({ status: 200, body: { ok: true } }),
        "/view": async () => {
          const { status, message } = await shop.view();
          return { status, body: { message } };
        },
        "/order": async (body) => {
          const { order } = z.object({ order: z.string().min(1).max(80) }).parse(body);
          const { status, message } = await shop.order(order);
          return { status, body: { message } };
        },
      };
      return (path) => pages[path];
    }
  }
}

serveJson(routes()).listen(portOf(name, firstPort), host);
