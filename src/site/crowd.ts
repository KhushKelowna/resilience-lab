import { patienceMs } from "../experiments/experiments.ts";
import { workers } from "../shop/shop.ts";
import type { SimVisit, World } from "../sim/world.ts";

/** Draws one shop: its windows at the top, the line below, and everyone coming and going. */

export const colours = {
  counter: "#1f1235",
  free: "#5b4a78",
  busy: "#ffc24b",
  ghost: "#ff7a4d",
  person: "#3a2a5e",
  angry: "#d3203f",
  served: "#00806b",
  refused: "#8c7f9c",
} as const;

interface Sprite {
  visit: SimVisit;
  window: number | null;
  x: number;
  y: number;
  /** Real seconds since the visit ended, for the walk out. */
  leaving: number;
}

const leaveSeconds = 0.9;
/** Stable numbers from 0 to 1 for a visitor, so that people do not walk in one column. */
const scatter = (id: number, salt: number): number => {
  const value = Math.sin(id * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
};

function mix(from: string, to: string, share: number): string {
  const part = (hex: string, index: number) => Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
  const channel = (index: number) => Math.round(part(from, index) + (part(to, index) - part(from, index)) * share);
  return `rgb(${channel(0)} ${channel(1)} ${channel(2)})`;
}
/** From patient to about to leave, in steps so that colours can be reused. */
const moods = Array.from({ length: 9 }, (_, step) => mix(colours.person, colours.angry, step / 8));

export class Crowd {
  readonly #canvas: HTMLCanvasElement;
  readonly #still: boolean;
  #sprites = new Map<number, Sprite>();
  #windows: (SimVisit | null)[] = new Array<SimVisit | null>(workers).fill(null);
  /** Visits before this one are finished and gone. */
  #seen = 0;
  #world: World | null = null;

  constructor(canvas: HTMLCanvasElement, still: boolean) {
    this.#canvas = canvas;
    this.#still = still;
  }

  draw(world: World, now: number, elapsed: number): void {
    if (world !== this.#world) {
      this.#world = world;
      this.#sprites = new Map();
      this.#windows = new Array<SimVisit | null>(workers).fill(null);
      this.#seen = 0;
    }
    const context = this.#canvas.getContext("2d");
    if (!context) return;
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (this.#canvas.width !== Math.round(width * ratio) || this.#canvas.height !== Math.round(height * ratio)) {
      this.#canvas.width = Math.round(width * ratio);
      this.#canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const slot = width / workers;
    const size = Math.min(1, slot / 20);
    const counterHeight = 34;
    const cell = { width: 15 * size, height: 21 * size };
    const columns = Math.floor((width - 12) / cell.width);
    const lineTop = counterHeight + 40 * size + 12;
    const rows = Math.max(1, Math.floor((height - lineTop - 8) / cell.height));
    const room = columns * rows;

    // New visitors come in from the street at the bottom.
    for (; this.#seen < world.visits.length; this.#seen += 1) {
      const visit = world.visits[this.#seen] as SimVisit;
      this.#sprites.set(visit.id, { visit, window: null, x: width * scatter(visit.id, 1), y: height + 14, leaving: 0 });
    }
    this.#windows = this.#windows.map((visit) => (visit && visit.finishedAt === null ? visit : null));

    let inLine = 0;
    let hidden = 0;
    const pace = this.#still ? 1 : 1 - Math.exp(-elapsed * 9);
    const people: { x: number; y: number; colour: string }[] = [];
    for (const [id, sprite] of this.#sprites) {
      const { visit } = sprite;
      if (visit.startedAt !== null && sprite.window === null && visit.finishedAt === null) {
        const free = this.#windows.indexOf(null);
        if (free >= 0) {
          sprite.window = free;
          this.#windows[free] = visit;
        }
      }
      let x: number;
      let y: number;
      let colour: string;
      if (visit.endedAt !== null) {
        sprite.leaving += elapsed;
        if (sprite.leaving > leaveSeconds || this.#still) {
          this.#sprites.delete(id);
          continue;
        }
        const served = visit.status === 200;
        colour = served ? colours.served : visit.status === 503 ? colours.refused : colours.angry;
        // Served people walk out past the windows, the others go back to the street.
        x = sprite.x + (scatter(id, 2) - 0.5) * 60;
        y = served ? -20 : height + 30;
        if (visit.status === 503 && sprite.leaving < 0.35) y = height - 20 - scatter(id, 3) * 50;
      } else {
        colour = moods[Math.min(8, Math.floor(((now - visit.arrivedAt) / patienceMs) * 9))] ?? colours.angry;
        if (visit.startedAt !== null) {
          x = ((sprite.window ?? id % workers) + 0.5) * slot;
          y = counterHeight + 24 * size;
        } else {
          const place = inLine;
          inLine += 1;
          if (place >= room) {
            hidden += 1;
            sprite.y = height + 14;
            continue;
          }
          // People keep their column and move up, so a fast line does not blur.
          x = 6 + ((id % columns) + 0.5) * cell.width;
          y = lineTop + (Math.floor(place / columns) + 0.5) * cell.height;
        }
      }
      const leavingPace = visit.endedAt === null ? pace : 1 - Math.exp(-elapsed * 4);
      sprite.x += (x - sprite.x) * leavingPace;
      sprite.y += (y - sprite.y) * leavingPace;
      people.push({ x: sprite.x, y: sprite.y, colour });
    }

    // One path for each colour keeps thousands of people fast to draw.
    const byColour = new Map<string, typeof people>();
    for (const person of people) {
      const group = byColour.get(person.colour);
      if (group) group.push(person);
      else byColour.set(person.colour, [person]);
    }
    for (const [colour, group] of byColour) {
      context.fillStyle = colour;
      context.beginPath();
      for (const { x, y } of group) {
        context.moveTo(x + 3.6 * size, y - 5 * size);
        context.arc(x, y - 5 * size, 3.6 * size, 0, Math.PI * 2);
        context.roundRect(x - 5 * size, y - 0.5 * size, 10 * size, 9.5 * size, [5 * size, 5 * size, 1.5 * size, 1.5 * size]);
      }
      context.fill();
    }

    context.fillStyle = colours.counter;
    context.fillRect(0, 0, width, counterHeight);
    for (const [index, visit] of this.#windows.entries()) {
      // A worker busy with someone who has left is wasted work.
      context.fillStyle = visit === null ? colours.free : visit.endedAt === null ? colours.busy : colours.ghost;
      context.beginPath();
      context.roundRect(index * slot + slot * 0.14, 9, slot * 0.72, counterHeight - 9, [slot * 0.36, slot * 0.36, 0, 0]);
      context.fill();
    }
    if (hidden > 0) {
      const text = `and ${hidden.toLocaleString("en")} more outside`;
      context.font = "600 14px 'Instrument Sans Variable', sans-serif";
      const textWidth = context.measureText(text).width;
      context.fillStyle = colours.counter;
      context.beginPath();
      context.roundRect(width / 2 - textWidth / 2 - 12, height - 38, textWidth + 24, 28, 14);
      context.fill();
      context.fillStyle = "#fff4e0";
      context.textAlign = "center";
      context.fillText(text, width / 2, height - 19);
    }
  }
}
