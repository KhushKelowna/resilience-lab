// The crowd, for k6. Visitors keep arriving at the planned rate however slow the shop gets, like real
// people do. k6 also switches the fault on and off, so that the fault and the crowd use one clock.
// Started by scripts/experiment.ts, which passes the plan. It only ever talks to this machine (REQ-SAFE-001).
import exec from "k6/execution";
import http from "k6/http";

const plan = JSON.parse(__ENV.PLAN);
const base = (port) => `http://127.0.0.1:${port}`;
const json = { headers: { "content-type": "application/json" } };

const { faultStart, faultEnd, end } = plan.timeline;
const crowd = (startTime, duration, rate) => ({
  executor: "constant-arrival-rate",
  exec: "visit",
  startTime: `${startTime}s`,
  duration: `${duration}s`,
  rate,
  timeUnit: "1s",
  // Enough visitors for everyone to wait until they lose patience.
  preAllocatedVUs: Math.ceil((rate * plan.patienceMs) / 1000) + 20,
  gracefulStop: `${plan.patienceMs / 1000 + 1}s`,
});
const once = (startTime, name) => ({
  executor: "shared-iterations",
  exec: name,
  startTime: `${startTime}s`,
  vus: 1,
  iterations: 1,
});

export const options = {
  discardResponseBodies: true,
  scenarios: {
    before: crowd(0, faultStart, plan.normalRate),
    during: crowd(faultStart, faultEnd - faultStart, plan.faultRate),
    after: crowd(faultEnd, end - faultEnd, plan.normalRate),
    ...(plan.fault ? { breakIt: once(faultStart, "breakIt"), repairIt: once(faultEnd, "repairIt") } : {}),
  },
};

export function visit() {
  const kind = Math.random() < plan.orderShare ? "order" : "view";
  const body = kind === "order" ? { order: `${exec.scenario.name}-${exec.scenario.iterationInTest}` } : {};
  http.post(`${base(plan.shopPort)}/${kind}`, JSON.stringify(body), {
    ...json,
    timeout: plan.patienceMs,
    tags: { kind },
  });
}

const setFault = (fault) => {
  const { status } = http.post(`${base(plan.fault.port)}/fault`, JSON.stringify(fault), json);
  if (status !== 200) exec.test.abort(`The fault switch answered ${status}.`);
};
export const breakIt = () => setFault(plan.fault.fault);
export const repairIt = () => setFault({ kind: "none" });
