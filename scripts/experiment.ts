/**
 * Runs experiments on real servers with k6 and fails when a promise is broken (REQ-EXP).
 *   npm run experiment -- [<experiment id>…] [--save]
 * K6=/path/to/k6 uses a k6 that is not on the PATH. ENVIRONMENT names the machine in the result.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { parseArgs, promisify } from "node:util";
import { z } from "zod";
import { type Experiment, experimentById, experiments, normalRate, orderShare, patienceMs, timeline } from "../src/experiments/experiments.ts";
import { loadProblem, visitsFromK6 } from "../src/experiments/k6.ts";
import { type Result, resultSchema } from "../src/experiments/results.ts";
import { type Books, checkNames, score, type Summary, verdict } from "../src/experiments/score.ts";
import { host } from "../src/server/http.ts";
import { portOf, type ServerName, serverNames } from "../src/server/ports.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { save: { type: "boolean", default: false } } });
const chosen = positionals.length > 0 ? positionals.map(experimentById) : experiments;
const env = z
  .object({ K6: z.string().default("k6"), ENVIRONMENT: z.string().default("a local machine"), PORT: z.coerce.number().int().default(4310) })
  .parse(process.env);
const url = (server: ServerName, path: string) => `http://${host}:${portOf(server, env.PORT)}/${path}`;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const booksSchema = {
  payments: z.object({ charges: z.array(z.object({ order: z.string(), key: z.string() })) }),
  seats: z.object({ tickets: z.array(z.string()), left: z.number() }),
};
const getJson = async (address: string): Promise<unknown> => (await fetch(address)).json();
const readBooks = async (): Promise<Books> => ({
  payments: booksSchema.payments.parse(await getJson(url("payments", "book"))),
  seats: booksSchema.seats.parse(await getJson(url("seats", "book"))),
});

/** Waits until orders and refunds have finished: the books are the same for 5 seconds. */
async function settledBooks(): Promise<Books> {
  let last = "";
  let sameFor = 0;
  for (let second = 0; second < 40; second += 1) {
    const books = await readBooks();
    const now = JSON.stringify(books);
    sameFor = now === last ? sameFor + 1 : 0;
    if (sameFor >= 5) return books;
    last = now;
    await wait(1000);
  }
  throw new Error("The books were still changing 40 seconds after the last visitor.");
}

async function startServers(protections: "with" | "without"): Promise<ChildProcess[]> {
  const servers = serverNames.map((name) =>
    spawn(process.execPath, ["--import", "tsx", "src/server/main.ts", name, String(env.PORT), protections], { stdio: ["ignore", "ignore", "inherit"] }),
  );
  for (const name of serverNames) {
    for (let attempt = 0; ; attempt += 1) {
      if (servers.some((server) => server.exitCode !== null)) throw new Error("A server stopped while starting. Is its port in use?");
      const ready = await fetch(url(name, "health")).then((response) => response.ok, () => false);
      if (ready) break;
      if (attempt >= 100) throw new Error(`The ${name} server did not start.`);
      await wait(100);
    }
  }
  return servers;
}

async function runOnce(experiment: Experiment, protections: "with" | "without"): Promise<Summary> {
  const servers = await startServers(protections);
  const output = `reports/${experiment.id}-${protections}.ndjson`;
  try {
    const plan = {
      timeline,
      normalRate,
      faultRate: experiment.rate,
      orderShare,
      patienceMs,
      shopPort: portOf("shop", env.PORT),
      fault: experiment.fault && { port: portOf(experiment.fault.service, env.PORT), fault: experiment.fault.fault },
    };
    const k6 = spawn(env.K6, ["run", "--quiet", "--no-usage-report", "--log-output=none", "--summary-mode=disabled", "--out", `json=${output}`, "load/visitors.js"], {
      env: { ...process.env, PLAN: JSON.stringify(plan) },
      stdio: ["ignore", "inherit", "inherit"],
    });
    const code = await new Promise<number | null>((resolve, reject) => k6.once("error", reject).once("exit", resolve));
    if (code !== 0) throw new Error(`k6 stopped with exit code ${code}.`);
    const books = await settledBooks();
    const lines: string[] = [];
    for await (const line of createInterface({ input: createReadStream(output) })) if (line.includes("http_req_duration")) lines.push(line);
    const visits = visitsFromK6(lines);
    const problem = loadProblem(experiment, visits.length);
    if (problem) throw new Error(problem);
    return score(experiment, visits, books);
  } finally {
    for (const server of servers) server.kill();
    await rm(output, { force: true });
  }
}

const k6Version = (await promisify(execFile)(env.K6, ["version"])).stdout.trim().split(" ")[1] ?? "unknown";
await mkdir("reports", { recursive: true });
let failed = false;
for (const experiment of chosen) {
  console.log(`\n${experiment.name}`);
  const without = await runOnce(experiment, "without");
  const withAll = await runOnce(experiment, "with");
  for (const check of withAll.checks) {
    const other = without.checks.find(({ id }) => id === check.id);
    console.log(`  ${checkNames[check.id].padEnd(52)} without: ${(other?.measured ?? "").padEnd(12)} with: ${check.measured}`);
  }
  const problems = verdict(experiment, without, withAll);
  for (const problem of problems) console.error(`  PROBLEM: ${problem}`);
  if (problems.length > 0) failed = true;
  const result: Result = resultSchema.parse({
    experiment: experiment.id,
    measuredAt: new Date().toISOString(),
    environment: env.ENVIRONMENT,
    k6: k6Version,
    without,
    with: withAll,
  });
  const folder = values.save ? "data/results" : "reports";
  await mkdir(folder, { recursive: true });
  await writeFile(`${folder}/${experiment.id}.json`, `${JSON.stringify(result, null, 2)}\n`);
}
if (failed) process.exitCode = 1;
