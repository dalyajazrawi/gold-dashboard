import assert from "node:assert/strict";
import test from "node:test";
import { findSetups } from "./entries";
import { buildSignals } from "./signals";
import type { Candle } from "./types";

function bar(time: number, open: number, high: number, low: number, close: number, closed = true): Candle {
  return { time, open, high, low, close, volume: 1, closed };
}

function flat(start: number, count: number, price = 100) {
  return Array.from({ length: count }, (_, index) => bar(start + index * 300, price, price + 0.4, price - 0.4, price));
}

test("a swept swing low buys on the 1-minute close through the pullback high", () => {
  const start = 1_700_000_000;
  const five = flat(start, 30);
  five[12] = bar(start + 12 * 300, 100, 100.4, 97, 97.6);
  five[20] = bar(start + 20 * 300, 99, 99.2, 96.2, 97.4);
  const sweep = five[20].time;
  const minute = [
    bar(sweep, 97.4, 96.8, 96.2, 96.5),
    bar(sweep + 60, 96.5, 97.4, 96.4, 97.2),
    bar(sweep + 120, 97.2, 97.1, 96.6, 96.9),
    bar(sweep + 180, 96.9, 97.7, 96.8, 97.5),
  ];
  const setup = findSetups(five, minute).find((item) => item.direction === "buy");
  assert.equal(setup?.trigger, "sweep");
  assert.equal(setup?.entry, 97.5);
  assert.ok(setup && setup.stop < 96.2);
  assert.ok(setup && Math.abs(setup.entry - setup.stop) <= 4);
  assert.ok(setup && Math.abs(setup.entry - setup.stop) >= 2.5);
});

test("a confirmation more than $4 from the wick is not a trade", () => {
  const start = 1_700_000_000;
  const five = flat(start, 30);
  five[12] = bar(start + 12 * 300, 100, 100.4, 97, 97.6);
  five[20] = bar(start + 20 * 300, 99, 99.2, 96.2, 97.4);
  const sweep = five[20].time;
  const minute = [
    bar(sweep, 97.4, 96.8, 96.2, 96.5),
    bar(sweep + 60, 96.5, 97.4, 96.4, 97.2),
    bar(sweep + 120, 97.2, 97.1, 96.6, 96.9),
    bar(sweep + 180, 96.9, 104, 96.8, 103),
  ];
  assert.equal(findSetups(five, minute).some((item) => item.direction === "buy"), false);
});

test("a buy whose close sits in supply is rejected", () => {
  const start = 1_700_000_000;
  const five = flat(start, 30);
  five[8] = bar(start + 8 * 300, 97.2, 97.6, 96.8, 97.5);
  five[12] = bar(start + 12 * 300, 100, 100.4, 97, 97.6);
  five[20] = bar(start + 20 * 300, 99, 99.2, 96.2, 97.4);
  const sweep = five[20].time;
  const minute = [
    bar(sweep, 97.4, 96.8, 96.2, 96.5),
    bar(sweep + 60, 96.5, 97.6, 96.4, 97.4),
    bar(sweep + 120, 97.4, 97.2, 96.6, 97),
    bar(sweep + 180, 97, 97.8, 96.9, 97.55),
  ];
  const buys = findSetups(five, minute).filter((item) => item.direction === "buy" && item.entry === 97.55);
  assert.equal(buys.length, 0);
});

test("a failed breakdown buys the upside break of the range", () => {
  const start = 1_700_000_000;
  const five = Array.from({ length: 20 }, (_, index) => bar(start + index * 300, 100, 100.4, 99.6, 100));
  five.push(bar(start + 20 * 300, 100, 100.3, 99.2, 99.9));
  const fail = five[20].time;
  const minute = [
    bar(fail, 100, 100.2, 99.2, 99.7),
    bar(fail + 60, 99.7, 100.6, 99.6, 100.5),
  ];
  const setup = findSetups(five, minute).find((item) => item.trigger === "consolidation");
  assert.equal(setup?.direction, "buy");
  assert.ok(setup && Math.abs(setup.entry - setup.stop) <= 4);
});

test("reaching the upper zone hands the buy to the sell", () => {
  const start = 1_700_000_000;
  const five = flat(start, 40, 100);
  five[12] = bar(start + 12 * 300, 100, 100.4, 97, 97.6);
  five[16] = bar(start + 16 * 300, 104, 108, 103.5, 107);
  five[20] = bar(start + 20 * 300, 99, 99.2, 96.2, 97.4);
  five[28] = bar(start + 28 * 300, 106, 108.4, 105, 106.2);
  const sweep = five[20].time;
  const sellSweep = five[28].time;
  const minute = [
    bar(sweep, 97.4, 96.8, 96.2, 96.5),
    bar(sweep + 60, 96.5, 97.4, 96.4, 97.2),
    bar(sweep + 120, 97.2, 97.1, 96.6, 96.9),
    bar(sweep + 180, 96.9, 97.7, 96.8, 97.5),
    bar(sellSweep, 108, 108.4, 107.9, 108.2),
    bar(sellSweep + 60, 108.2, 108.1, 107.5, 107.7),
    bar(sellSweep + 120, 107.7, 107.9, 107.6, 107.75),
    bar(sellSweep + 180, 107.7, 107.8, 107.2, 107.3),
  ];
  const signals = buildSignals({
    fine: five,
    minute,
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: sellSweep + 600,
  });
  const buy = signals.find((signal) => signal.direction === "buy");
  const sell = signals.find((signal) => signal.direction === "sell" && buy && signal.time > buy.time);
  assert.ok(buy && buy.tpHit >= 1);
  assert.equal(sell?.trigger, "sweep");
  assert.ok(sell && buy && sell.time > (buy.targetHitAt[0] ?? buy.time));
});
