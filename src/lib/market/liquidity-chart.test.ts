import assert from "node:assert/strict";
import test from "node:test";
import { chartLiquidity, displayLiquidityCandidates, markHits } from "./liquidity";
import type { Candle, LiquidityLevel } from "./types";

function level(partial: Pick<LiquidityLevel, "id" | "price" | "kind" | "side" | "formedAt">): LiquidityLevel {
  return { ...partial, hit: false };
}

function candle(time: number, high: number, low: number, close = (high + low) / 2): Candle {
  return { time, open: close, high, low, close, volume: 1, closed: true };
}

test("the chart keeps only the nearest unswept level above and below", () => {
  const levels = [
    level({ id: "far-high", price: 120, kind: "pdh", side: "buy", formedAt: 1 }),
    level({ id: "near-high", price: 110, kind: "sessionHigh", side: "buy", formedAt: 2 }),
    level({ id: "near-low", price: 90, kind: "sessionLow", side: "sell", formedAt: 3 }),
    level({ id: "far-low", price: 80, kind: "pdl", side: "sell", formedAt: 4 }),
    level({ id: "taken", price: 105, kind: "eqHigh", side: "buy", formedAt: 5 }),
  ];
  levels[4].hit = true;
  levels[4].hitAt = 9;
  const pair = chartLiquidity(levels, 100);
  assert.equal(pair.above?.id, "near-high");
  assert.equal(pair.below?.id, "near-low");
  assert.equal(pair.swept?.id, "taken");
});

test("a closed sweep removes that level and the next unswept one takes its place", () => {
  const levels = [
    level({ id: "first", price: 105, kind: "eqHigh", side: "buy", formedAt: 10 }),
    level({ id: "next", price: 112, kind: "pdh", side: "buy", formedAt: 11 }),
    level({ id: "under", price: 90, kind: "pdl", side: "sell", formedAt: 12 }),
  ];
  const before = chartLiquidity(levels, 100);
  assert.equal(before.above?.id, "first");
  markHits(levels, [[candle(20, 106, 99, 104)]]);
  const after = chartLiquidity(levels, 104);
  assert.equal(levels.find((item) => item.id === "first")?.hit, true);
  assert.equal(after.above?.id, "next");
  assert.equal(after.below?.id, "under");
  assert.equal(after.swept?.id, "first");
  const forming = [candle(30, 113, 100, 112)];
  forming[0].closed = false;
  markHits(levels, [forming]);
  assert.equal(levels.find((item) => item.id === "next")?.hit, false);
  assert.equal(chartLiquidity(levels, 100).above?.id, "next");
});

test("a live session high and a new swing become the nearest levels without touching the signal list", () => {
  const engine = [
    level({ id: "pdh", price: 130, kind: "pdh", side: "buy", formedAt: 1 }),
    level({ id: "pdl", price: 70, kind: "pdl", side: "sell", formedAt: 1 }),
  ];
  const candles = [
    candle(1_000, 101, 99, 100),
    candle(1_300, 108, 100, 107),
    candle(1_600, 106, 102, 103),
    candle(1_900, 105, 101, 104),
  ];
  const candidates = displayLiquidityCandidates({
    levels: engine,
    candles,
    swings: [{ index: 1, time: 1_300, price: 108, kind: "high", broken: false }],
    sessions: [{ id: "usMorning", start: 1_000, end: 5_000 }],
    nowSec: 2_000,
  });
  assert.equal(engine.every((item) => item.hit === false), true);
  assert.ok(candidates.some((item) => item.kind === "swingHigh" && item.price === 108));
  assert.ok(candidates.some((item) => item.id.startsWith("sh-live") && item.price === 108));
  const pair = chartLiquidity(candidates, 104);
  assert.equal(pair.above?.price, 108);
  assert.equal(pair.below?.id, "sl-live-usMorning-1000");
  assert.equal(pair.below?.price, 99);
  markHits(candidates, [[candle(2_200, 109, 103, 108.5)]]);
  const rolled = chartLiquidity(candidates, 108.5);
  assert.equal(rolled.above?.id, "pdh");
  assert.notEqual(rolled.above?.price, 108);
});
