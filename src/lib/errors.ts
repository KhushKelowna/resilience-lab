/** The other side closed the connection without a reply. The work may or may not have been done. */
export class Disconnected extends Error {
  constructor() {
    super("the connection closed without a reply");
    this.name = "Disconnected";
  }
}

/** Nothing came back within the time limit. The work may or may not have been done. */
export class TimeLimitReached extends Error {
  constructor(ms: number) {
    super(`no reply within ${ms} ms`);
    this.name = "TimeLimitReached";
  }
}

/** The circuit breaker did not let the call through, so nothing was sent. */
export class CircuitOpen extends Error {
  constructor() {
    super("calls are paused because recent ones failed");
    this.name = "CircuitOpen";
  }
}

/** Every worker is busy and the line is full. */
export class LineFull extends Error {
  constructor() {
    super("the line is full");
    this.name = "LineFull";
  }
}

/** The service understood the request and said no, for example because the show is sold out. */
export class Declined extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "Declined";
  }
}
