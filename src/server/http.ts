import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { z } from "zod";
import { Declined, Disconnected } from "../lib/errors.ts";
import type { Fault } from "../shop/faults.ts";
import type { Handlers, Operation, Send, ServiceName } from "../shop/services.ts";

/** Everything listens on this address only, so nothing outside the machine can reach it (REQ-SAFE-002). */
export const host = "127.0.0.1";

const order = z.string().min(1).max(100);
const bodies: Record<Operation, z.ZodType> = {
  "seats/count": z.object({}),
  "seats/hold": z.object({ order }),
  "seats/confirm": z.object({ order }),
  "seats/release": z.object({ order }),
  "payments/charge": z.object({ order, key: order }),
  "payments/cancel": z.object({ key: order }),
  "suggestions/list": z.object({}),
};

const milliseconds = z.number().int().min(1).max(60_000);
export const faultSchema: z.ZodType<Fault> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("slow"), ms: milliseconds }),
  z.object({ kind: z.literal("hang") }),
  z.object({ kind: z.literal("lose-replies"), share: z.number().min(0).max(1) }),
  z.object({ kind: z.literal("crash-loop"), downMs: milliseconds, upMs: milliseconds }),
]);

const isOperation = (value: string): value is Operation => value in bodies;

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text === "" ? {} : (JSON.parse(text) as unknown);
}

export type Route = (body: unknown) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown };

/** A small JSON server. A `Disconnected` error closes the connection without a reply. */
export function serveJson(routes: (path: string) => Route | undefined): Server {
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    try {
      const route = routes(request.url ?? "/");
      if (!route) {
        reply(404, { error: "There is nothing here." });
        return;
      }
      const result = await route(await readJson(request));
      reply(result.status, result.body);
    } catch (error) {
      if (error instanceof Disconnected) request.socket.destroy();
      else if (error instanceof Declined) reply(409, { error: error.message });
      else if (error instanceof z.ZodError || error instanceof SyntaxError) reply(400, { error: "The request is not valid." });
      else reply(500, { error: "The server failed." });
    }
  };
  const server = createServer((request, response) => void answer(request, response));
  // Longer than any experiment, so that an idle connection is never closed just as it is used again.
  server.keepAliveTimeout = 120_000;
  return server;
}

/** The routes of a service: its operations, the fault switch, its book and a health check. */
export function serviceRoutes(service: { handlers: Handlers; book: () => unknown; fault: { set: (fault: Fault) => void } }) {
  return (path: string): Route | undefined => {
    const name = path.slice(1);
    if (name === "health") return () => ({ status: 200, body: { ok: true } });
    if (name === "book") return () => ({ status: 200, body: service.book() });
    if (name === "fault")
      return (body) => {
        service.fault.set(faultSchema.parse(body));
        return { status: 200, body: { ok: true } };
      };
    if (!isOperation(name)) return undefined;
    const handler = service.handlers[name] as ((body: unknown) => Promise<unknown>) | undefined;
    if (!handler) return undefined;
    return async (body) => ({ status: 200, body: await handler(bodies[name].parse(body)) });
  };
}

/** Sends requests to the real services over HTTP. */
export function httpSend(urls: Record<ServiceName, string>): Send {
  return async (operation, body, signal) => {
    let response: Response;
    let reply: unknown;
    try {
      response = await fetch(`${urls[operation.split("/")[0] as ServiceName]}/${operation}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
      reply = await response.json();
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw error instanceof TypeError ? new Disconnected() : error;
    }
    if (response.status === 409) throw new Declined(z.object({ error: z.string() }).parse(reply).error);
    if (!response.ok) throw new Error(`${operation} answered ${response.status}`);
    return reply as Awaited<ReturnType<Send>> as never;
  };
}
