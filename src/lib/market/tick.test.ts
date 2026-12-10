import assert from "node:assert/strict";
import test from "node:test";
import { applyCandleTick, mergeRolledChart, quoteAction, rollChart, sealClosedBar } from "./tick";
import type { Candle } from "./types";

function candle(time: number, close: number): Candle {
  return { time, open: close, high: close, low: close, close, volume: 1, closed: false };
}

test("a quote on the open candle updates that candle only", () => {
  const candles = [candle(100, 10), candle(200, 12)];
  const next = applyCandleTick(candles, { ...candle(200, 13), high: 14, low: 11 });
  assert.equal(next[0]?.close, 10);
  assert.equal(next[1]?.close, 13);
  assert.equal(next[1]?.high, 14);
  assert.equal(next[1]?.low, 11);
  assert.equal(candles[1]?.close, 12);
});

test("a newer quote means the bar rolled, and an older one is ignored", () => {
  assert.equal(quoteAction(200, 200), "update");
  assert.equal(quoteAction(200, 500), "roll");
  assert.equal(quoteAction(200, 100), "ignore");
  const candles = [candle(200, 12)];
  assert.equal(applyCandleTick(candles, candle(500, 20)), candles);
});

test("a rolled bar closes the finished candle and keeps it when the refetch is behind", () => {
  const candles = [candle(100, 10), candle(200, 12)];
  const rolled = rollChart(candles, candle(500, 20));
  assert.equal(rolled[1]?.closed, true);
  assert.equal(rolled[2]?.time, 500);
  assert.equal(rolled[2]?.closed, false);
  assert.equal(candles[1]?.closed, false);
  const stale = mergeRolledChart(rolled, [candle(100, 10), { ...candle(200, 12), closed: true }]);
  assert.equal(stale.at(-1)?.time, 500);
  const fresh = mergeRolledChart(rolled, [candle(100, 10), candle(200, 12), candle(500, 21)]);
  assert.equal(fresh.at(-1)?.close, 21);
});

test("the wick from the last quote is on the candle that just closed", () => {
  const candles = [candle(100, 10), candle(200, 12)];
  const sealed = sealClosedBar(rollChart(candles, candle(500, 20)), { ...candle(200, 13), high: 18, low: 9 });
  assert.equal(sealed[1]?.closed, true);
  assert.equal(sealed[1]?.high, 18);
  assert.equal(sealed[1]?.low, 9);
  assert.equal(sealed[2]?.time, 500);
});
