import assert from "node:assert/strict";
import test from "node:test";
import { diffHits, type HitSnapshot } from "./alerts";

const quiet: HitSnapshot = { id: "europe-buy", tpHit: 0, stopHit: false };

test("the first observation records existing hits and stays silent", () => {
  const already = { id: "europe-buy", tpHit: 2, stopHit: true };
  const result = diffHits(null, [already]);
  assert.deepEqual(result.alerts, []);
  assert.deepEqual(result.next, [{ ...already, extended: false }]);
});

test("an unchanged signal does not alert again", () => {
  const seen = [{ id: "europe-buy", tpHit: 1, stopHit: false }];
  const result = diffHits(seen, seen);
  assert.deepEqual(result.alerts, []);
});

test("a newly reached target alerts once, and a second target is its own alert", () => {
  const first = diffHits([quiet], [{ ...quiet, tpHit: 1 }]);
  assert.deepEqual(first.alerts, [{ kind: "target", id: "europe-buy", targetIndex: 0 }]);

  const both = diffHits([quiet], [{ ...quiet, tpHit: 2 }]);
  assert.deepEqual(both.alerts, [
    { kind: "target", id: "europe-buy", targetIndex: 0 },
    { kind: "target", id: "europe-buy", targetIndex: 1 },
  ]);
});

test("a newly hit stop is a separate alert, including after a target on the same update", () => {
  const stop = diffHits([quiet], [{ ...quiet, stopHit: true }]);
  assert.deepEqual(stop.alerts, [{ kind: "stop", id: "europe-buy" }]);

  const both = diffHits([{ ...quiet, tpHit: 1 }], [{ ...quiet, tpHit: 1, stopHit: true }]);
  assert.deepEqual(both.alerts, [{ kind: "stop", id: "europe-buy" }]);

  const together = diffHits([quiet], [{ ...quiet, tpHit: 1, stopHit: true }]);
  assert.deepEqual(together.alerts, [
    { kind: "target", id: "europe-buy", targetIndex: 0 },
    { kind: "stop", id: "europe-buy" },
  ]);
});

test("a signal that appears later with old hits does not chime", () => {
  const result = diffHits([quiet], [quiet, { id: "asia-sell", tpHit: 3, stopHit: true }]);
  assert.deepEqual(result.alerts, []);
  assert.equal(result.next.length, 2);
});

test("a repeated stop or a lower target count does not alert", () => {
  const stopped = diffHits([{ ...quiet, tpHit: 1, stopHit: true }], [{ ...quiet, tpHit: 0, stopHit: true }]);
  assert.deepEqual(stopped.alerts, []);
});

test("a new signal id alerts once and a refresh of the same id does not", () => {
  const first = diffHits([{ id: "old", tpHit: 0, stopHit: false }], [{ id: "old", tpHit: 0, stopHit: false }, { id: "liq-sell", tpHit: 0, stopHit: false }]);
  assert.deepEqual(first.alerts, [{ kind: "entry", id: "liq-sell" }]);
  const again = diffHits(first.next, first.next);
  assert.deepEqual(again.alerts, []);
});

test("extending to TP4 alerts once", () => {
  const seen = [{ id: "europe-buy", tpHit: 3, stopHit: false, extended: false }];
  const next = diffHits(seen, [{ id: "europe-buy", tpHit: 3, stopHit: false, extended: true }]);
  assert.deepEqual(next.alerts, [{ kind: "extend", id: "europe-buy" }]);
  const again = diffHits(next.next, [{ id: "europe-buy", tpHit: 3, stopHit: false, extended: true }]);
  assert.deepEqual(again.alerts, []);
});

test("an unclear candle is not a stop if the caller did not mark the stop hit", () => {
  const result = diffHits([quiet], [{ ...quiet, tpHit: 0, stopHit: false }]);
  assert.deepEqual(result.alerts, []);
});
