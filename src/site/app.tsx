import { useEffect, useRef, useState } from "preact/hooks";
import { type Experiment, experiments, timeline } from "../experiments/experiments.ts";
import { checkNames, type Summary } from "../experiments/score.ts";
import { allProtections, noProtections, type ProtectionName } from "../shop/protections.ts";
import { type ServiceName, serviceNames } from "../shop/services.ts";
import { protectionNames } from "../sim/compare.ts";
import { comparison } from "./comparison.ts";
import { Crowd } from "./crowd.ts";
import { calm, type LiveCounts, type Phase } from "./live.ts";
import { realResults } from "./real-results.ts";
import { type Snapshot, Stage } from "./stage.ts";
import { breakageWords, headline, list, protectionWords } from "./words.ts";

const repository = "https://github.com/KhushKelowna/resilience-lab";

const serviceWords: Record<ServiceName, string> = { seats: "Seats", payments: "Payments", suggestions: "Suggestions" };

function statusLine(snapshot: Snapshot): string {
  const { experiment, phase } = snapshot;
  if (snapshot.isCalm) return `A normal day. ${experiment.what}`;
  const line: Record<Phase, string> = {
    calm: `About to break: ${experiment.what}`,
    broken: experiment.what,
    recovering: "The fault is over. Can the shops get back to normal?",
    done: `Done: ${experiment.name.toLowerCase()}. Here is what each shop did.`,
  };
  return line[phase];
}

/** What a service is doing, as seen from one shop. */
function serviceState(name: ServiceName, snapshot: Snapshot, live: LiveCounts): { text: string; tone: "ok" | "bad" | "paused" } {
  if (live.breakers[name] !== "closed") return { text: "paused by the breaker", tone: "paused" };
  const { fault } = snapshot.experiment;
  if (snapshot.phase === "broken" && fault?.service === name) {
    const words = { slow: "slow", hang: "not answering", "lose-replies": "losing replies", "crash-loop": "crashing", none: "working" };
    return { text: words[fault.fault.kind], tone: "bad" };
  }
  return { text: "working", tone: "ok" };
}

/** The share of good answers in each second. It doubles as the clock of the experiment. */
function Timeline({ live, seconds }: { live: LiveCounts; seconds: number }) {
  const width = 100 / timeline.end;
  return (
    <figure class="timeline">
      <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
        <rect class="fault" x={timeline.faultStart * width} width={(timeline.faultEnd - timeline.faultStart) * width} height="24" />
        {live.goodPerSecond.map((share, second) =>
          share === null || second >= seconds ? null : (
            <rect
              key={second}
              class={share >= 0.95 ? "good" : "poor"}
              x={second * width + 0.3}
              width={width - 0.6}
              y={24 - Math.max(1, share * 24)}
              height={Math.max(1, share * 24)}
            />
          ),
        )}
      </svg>
      <figcaption>
        <span>Good answers each second</span>
        <span>Shaded: the fault</span>
      </figcaption>
    </figure>
  );
}

function Checks({ result }: { result: Summary }) {
  return (
    <ul class="checks">
      {result.checks.map((check) => (
        <li key={check.id} class={check.passed ? "pass" : "fail"}>
          <strong>{check.passed ? "Kept" : "Broken"}</strong>
          <span>{checkNames[check.id]}</span>
          <span class="measured">{check.measured}</span>
        </li>
      ))}
    </ul>
  );
}

function Shop(props: {
  title: string;
  detail: string;
  canvas: preact.Ref<HTMLCanvasElement>;
  snapshot: Snapshot | null;
  index: number;
}) {
  const { snapshot, index } = props;
  const shop = snapshot?.shops[index];
  const broken = shop?.result?.checks.filter((check) => !check.passed).length ?? 0;
  return (
    <section class="shop" aria-label={props.title} data-testid={`shop-${index === 0 ? "left" : "right"}`}>
      <header>
        <h2>{props.title}</h2>
        <p>{props.detail}</p>
      </header>
      <ul class="services" aria-label="Services behind this shop">
        {serviceNames.map((name) => {
          const state = snapshot && shop ? serviceState(name, snapshot, shop.live) : { text: "working", tone: "ok" };
          return (
            <li key={name} class={state.tone}>
              {serviceWords[name]} <span>{state.text}</span>
            </li>
          );
        })}
      </ul>
      <canvas ref={props.canvas} role="img" aria-label={`Visitors at the windows of the shop with ${props.detail.toLowerCase()}`} />
      <dl class="counts">
        <div>
          <dt>Served</dt>
          <dd>{(shop?.live.served ?? 0).toLocaleString("en")}</dd>
        </div>
        <div>
          <dt>Waiting</dt>
          <dd>{(shop?.live.waiting ?? 0).toLocaleString("en")}</dd>
        </div>
        <div class={shop && shop.live.lost > 0 ? "alarm" : ""}>
          <dt>Failed or left</dt>
          <dd>{(shop?.live.lost ?? 0).toLocaleString("en")}</dd>
        </div>
        <div>
          <dt>Told to try later</dt>
          <dd>{(shop?.live.refused ?? 0).toLocaleString("en")}</dd>
        </div>
        <div class={shop && shop.live.overcharged > 0 ? "alarm" : ""}>
          <dt>Charged wrongly</dt>
          <dd data-testid="overcharged">{(shop?.live.overcharged ?? 0).toLocaleString("en")}</dd>
        </div>
      </dl>
      {shop && snapshot && <Timeline live={shop.live} seconds={snapshot.seconds} />}
      {shop?.result && (
        <div class="result" data-testid="result">
          <h3>{broken === 0 ? `All ${shop.result.checks.length} promises kept` : `${broken} of ${shop.result.checks.length} promises broken`}</h3>
          <Checks result={shop.result} />
        </div>
      )}
    </section>
  );
}

export function App() {
  const left = useRef<HTMLCanvasElement>(null);
  const right = useRef<HTMLCanvasElement>(null);
  const stageElement = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [chosen, setChosen] = useState<Experiment | null>(null);
  const [without, setWithout] = useState<ProtectionName | null>(null);

  useEffect(() => {
    if (!left.current || !right.current) return undefined;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const player = new Stage([new Crowd(left.current, still), new Crowd(right.current, still)], still, setSnapshot);
    stage.current = player;
    void player.start(calm, [noProtections, allProtections]);
    return () => player.stop();
  }, []);

  const run = (experiment: Experiment, missing: ProtectionName | null) => {
    setChosen(experiment);
    setWithout(missing);
    void stage.current?.start(experiment, [missing ? { ...allProtections, [missing]: false } : noProtections, allProtections]);
    const box = stageElement.current;
    if (box && (box.getBoundingClientRect().top < 0 || box.getBoundingClientRect().top > innerHeight * 0.4)) box.scrollIntoView();
  };

  const running = chosen !== null && snapshot !== null && snapshot.phase !== "done";
  return (
    <>
      <main>
        <div class="stage-area">
          <div class="intro">
            <h1>Break the ticket shop</h1>
            <p>
              Two shops sell the same concert to the same crowd. Only one is built to survive trouble. Pick what goes wrong and
              watch.
            </p>
          </div>
          <div class="faults" role="group" aria-label="Pick what goes wrong">
            {experiments.map((experiment) => (
              <button
                key={experiment.id}
                type="button"
                aria-pressed={chosen === experiment && without === null}
                data-testid={`break-${experiment.id}`}
                onClick={() => run(experiment, null)}
              >
                {experiment.name}
              </button>
            ))}
          </div>
          <div class="stage" ref={stageElement}>
            <div class="status">
              <p aria-live="polite" data-testid="status">
                {snapshot ? statusLine(snapshot) : "Opening the shops."}
              </p>
              {running && (
                <button type="button" class="quiet" data-testid="skip" onClick={() => void stage.current?.finish()}>
                  Skip to the result
                </button>
              )}
            </div>
            <div class="shops">
              <Shop
                title={without ? `Without ${protectionWords[without].name.replace(/^A /, "a ").toLowerCase()}` : "The fragile shop"}
                detail={without ? "The other four protections are on" : "No protections"}
                canvas={left}
                snapshot={snapshot}
                index={0}
              />
              <Shop title="The sturdy shop" detail="All five protections" canvas={right} snapshot={snapshot} index={1} />
            </div>
            <ul class="legend" aria-label="What the colours mean">
              <li class="waiting">Waiting, redder as they lose patience</li>
              <li class="served">Served</li>
              <li class="left">Failed, or left after 8 seconds</li>
              <li class="busy">Window at work</li>
              <li class="ghost">Window working for someone who left</li>
            </ul>
          </div>
        </div>

        <section class="wide">
          <h2 id="protections">Take one protection away</h2>
          <p class="lead">
            Each row keeps four protections and removes one. Every one of them turns out to be needed. Pick a square to watch it.
          </p>
          <div class="scroll" role="region" aria-labelledby="protections" tabIndex={0}>
            <table class="grid">
              <thead>
                <tr>
                  <th scope="col">Removed</th>
                  {experiments.map((experiment) => (
                    <th key={experiment.id} scope="col">
                      {experiment.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {protectionNames.map((name) => (
                  <tr key={name}>
                    <th scope="row">
                      {protectionWords[name].name}
                      <span>{protectionWords[name].what}</span>
                    </th>
                    {experiments.map((experiment) => {
                      const missing = comparison.find((entry) => entry.experiment === experiment.id)?.missing[name] ?? [];
                      const words = missing.length === 0 ? "Still fine" : list(missing.map((id) => breakageWords[id]));
                      return (
                        <td key={experiment.id}>
                          <button
                            type="button"
                            class={missing.length === 0 ? "fine" : "breaks"}
                            aria-pressed={chosen === experiment && without === name}
                            onClick={() => run(experiment, name)}
                          >
                            {words.charAt(0).toUpperCase() + words.slice(1)}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section class="wide">
          <h2 id="real">The same tests on real servers</h2>
          <p class="lead">
            The shops above run in your browser on a pretend clock. The same shop code also runs as four real servers, with{" "}
            <a href="https://k6.io">k6</a> sending the crowd. If the two disagreed, the demo would be a cartoon.
          </p>
          <div class="scroll" role="region" aria-labelledby="real" tabIndex={0}>
            <table class="real" data-testid="real-results">
              <thead>
                <tr>
                  <th scope="col" rowSpan={2}>
                    While it is broken
                  </th>
                  <th scope="colgroup" colSpan={2}>
                    Fragile shop
                  </th>
                  <th scope="colgroup" colSpan={2}>
                    Sturdy shop
                  </th>
                </tr>
                <tr>
                  <th scope="col">Demo</th>
                  <th scope="col">Real</th>
                  <th scope="col">Demo</th>
                  <th scope="col">Real</th>
                </tr>
              </thead>
              <tbody>
                {comparison.map((entry) => {
                  const experiment = experiments.find(({ id }) => id === entry.experiment);
                  const real = realResults.find((result) => result.experiment === entry.experiment);
                  const { label, read } = headline[entry.experiment];
                  return (
                    <tr key={entry.experiment}>
                      <th scope="row">
                        {experiment?.name}
                        <span>{label}</span>
                      </th>
                      <td>{read(entry.without)}</td>
                      <td class="measured">{real ? read(real.without) : "not run"}</td>
                      <td>{read(entry.with)}</td>
                      <td class="measured">{real ? read(real.with) : "not run"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {realResults[0] && (
            <p class="note">
              Measured on {new Date(realResults[0].measuredAt).toLocaleDateString("en", { dateStyle: "long", timeZone: "America/Toronto" })} on{" "}
              {realResults[0].environment}, using k6 {realResults[0].k6}. The numbers move a little from run to run, because which replies
              get lost is up to chance.
            </p>
          )}
        </section>

        <section class="wide closing">
          <h2 id="limits">What this does and doesn’t show</h2>
          <div class="columns">
            <p>
              Each run is 5 seconds of normal traffic, 15 seconds of trouble and 12 seconds to recover. The sturdy shop has to keep
              its promises, and the fragile one has to break them. If it doesn’t, the test proves nothing and the build fails.
            </p>
            <p>
              Protection has a price. In the rush, the sturdy shop turns more than half of the visitors away. When payments stop, it
              can’t sell tickets either. It stays open for everyone who is only looking, and it takes nobody’s money by mistake.
            </p>
            <p>
              The shop is small and made up, and it only ever runs on one machine. The time limits and the size of the line fit this
              shop. Yours needs its own.
            </p>
          </div>
        </section>
      </main>
      <footer>
        <p>
          Built with Claude Code. <a href={repository}>Code, requirements and tests on GitHub</a>
        </p>
      </footer>
    </>
  );
}
