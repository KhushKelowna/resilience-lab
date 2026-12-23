# Requirements

What this repo must do. Every requirement has an ID, and tests name the ID they check. Change this
file first when behaviour changes.

## Safety (`REQ-SAFE`)

- **REQ-SAFE-001:** Load and faults only ever aim at this repo's own demo shop, on the machine that
  runs the test or in the visitor's browser. No address of a target can be configured.
- **REQ-SAFE-002:** The servers listen on `127.0.0.1` only.
- **REQ-SAFE-003:** The page sends no requests after it has loaded. The shops in it are a simulation.

## The shop (`REQ-SHOP`)

- **REQ-SHOP-001:** The shop has 24 workers. A page view asks `seats` for the seats left, then
  `suggestions` for other shows. An order holds a seat, charges the card, then confirms the seat.
- **REQ-SHOP-002:** The shop answers 200 when it worked, 409 for a clear no (sold out), 502 when a
  service behind it failed, and 503 when it is too busy.
- **REQ-SHOP-003:** `payments` charges a key once, however often it is asked. A cancelled key can
  never be charged, even when the charge arrives after the cancellation.
- **REQ-SHOP-004:** `seats` takes about 30 ms, `suggestions` 40 ms and `payments` 250 ms, each
  varying by up to 20%.
- **REQ-SHOP-005:** `seats` never holds or sells more seats than there are.

## Protections (`REQ-PROT`)

Each can be switched off on its own. The fragile shop has none of them.

- **REQ-PROT-001:** Time limits. The shop gives up on `seats` after 400 ms, `payments` after 1 second
  and `suggestions` after 200 ms. Without them it waits as long as it takes.
- **REQ-PROT-002:** Safe retries. A step of an order is tried up to five times, with waits that double
  and vary. Every try to charge uses the same key. When an order fails and its outcome is unknown, the
  shop cancels the payment and releases the seat, and keeps trying until both are done. Without them
  a step is tried three times at once, each charge gets a new key, and nothing is undone.
- **REQ-PROT-003:** Circuit breakers. When 14 of the last 20 calls to a service failed, the shop stops
  calling it for 1 second, then lets one call through. If that works, calls resume. A clear no is not
  a failure.
- **REQ-PROT-004:** Fallbacks. A page view works without suggestions, and with the last known number of
  seats when `seats` does not answer.
- **REQ-PROT-005:** A line limit. When 24 requests are waiting, the next one gets 503 at once.

## Faults (`REQ-FAULT`)

- **REQ-FAULT-001:** A service can be slow, stop answering, lose a share of its replies after doing the
  work, or crash and restart in a loop. Work in progress is lost in a crash.
- **REQ-FAULT-002:** When a fault ends, requests that were stuck are disconnected, as in a restart.

## Experiments (`REQ-EXP`)

- **REQ-EXP-001:** Every experiment is 5 seconds of normal traffic (30 visitors a second, 1 in 5 of
  them buying), 15 seconds of trouble, and 12 seconds to recover.
- **REQ-EXP-002:** Visitors arrive at the planned rate however slow the shop is, and leave after 8
  seconds without an answer.
- **REQ-EXP-003:** There are five experiments: slow suggestions, lost payment replies, payments that do
  not answer, a seat service that keeps crashing, and 15 times the normal crowd.
- **REQ-EXP-004:** A run in which k6 sent more than 2% fewer or more requests than planned is an error,
  not a result.
- **REQ-EXP-005:** Results on real servers are saved with the date, the machine and the k6 version.
  They are never written by hand.

## Scoring (`REQ-SCORE`)

- **REQ-SCORE-001:** The simulator and k6 produce the same kind of record for each visitor, and one
  scorer reads both.
- **REQ-SCORE-002:** An answer is good when it is a 200 within 1 second. Page views need 95% good
  answers during the fault, and orders need 90% done within 4 seconds. In the rush, a third of the
  visitors must get a good answer, and 99% of the others a 503 within 1 second.
- **REQ-SCORE-003:** Money is checked in the books of `payments` and `seats` after everything has
  settled: nobody charged twice, nobody charged without a ticket, no ticket without a payment.
- **REQ-SCORE-004:** The shop has recovered at the first of three seconds in a row with at least 95%
  good answers. It has 5 seconds from the end of the fault.
- **REQ-SCORE-005:** An experiment holds when the sturdy shop passes every check **and** the fragile
  shop fails the checks it is meant to fail. Otherwise the experiment proves nothing.

## Simulator (`REQ-SIM`)

- **REQ-SIM-001:** Time in the simulator moves only when told to, in whole milliseconds.
- **REQ-SIM-002:** Every shop in a simulation gets the same visitors at the same times, and the same
  seed gives the same result.
- **REQ-SIM-003:** The shop, the services and the protections are the same code as on real servers.
  Only the clock and the network differ.
- **REQ-SIM-004:** Removing any one protection makes the shop fail at least one experiment.

## The page (`REQ-SITE`)

- **REQ-SITE-001:** A visitor picks what goes wrong and watches both shops at the same time, with the
  numbers and, at the end, the result of every check.
- **REQ-SITE-002:** Picking a square in the grid runs that experiment with that protection removed.
- **REQ-SITE-003:** The page has no accessibility problem that axe-core can find, works from the
  keyboard, and fits a screen 320 pixels wide. With reduced motion, nothing moves until asked.
- **REQ-SITE-004:** The grid is computed while the page is built, so it cannot be out of date.
- **REQ-SITE-005:** The page shows the results on real servers next to those of the simulator.

## Pipeline (`REQ-CI`)

- **REQ-CI-001:** Every pull request runs the static checks, the unit and browser tests, and all five
  experiments on real servers.
- **REQ-CI-002:** A merge to `main` publishes the page only when all of them passed, with the results
  of that same run.
