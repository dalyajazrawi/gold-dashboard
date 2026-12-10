import assert from "node:assert/strict";
import test from "node:test";
import { higherLiquidity, higherZones } from "./higher-display";
import { chartLiquidity } from "./liquidity";
import { tradingDayId } from "./time";
import type { Candle, LiquidityLevel } from "./types";

const day0 = Date.UTC(2024, 0, 2, 16, 0, 0) / 1000;

function day(index: number, low: number, high = 130, close = 120): Candle {
  return { time: day0 + index * 86400, open: close, high, low, close, volume: 10, closed: true };
}

function weekKey(time: number) {
  const [year, month, date] = tradingDayId(time).split("-").map(Number);
  const stamp = new Date(Date.UTC(year, month - 1, date));
  const weekday = stamp.getUTCDay() || 7;
  stamp.setUTCDate(stamp.getUTCDate() - weekday + 1);
  return stamp.toISOString().slice(0, 10);
}

test("an unswept daily swing stays and a later trade-through removes the older one", () => {
  const days = Array.from({ length: 30 }, (_, index) => day(index, 110, 112, 111));
  days[8] = day(8, 80, 111, 110);
  days[12] = day(12, 79, 111, 110);
  days[18] = day(18, 96, 111, 110);
  const levels = higherLiquidity(days, [], []);
  const swept = levels.find((level) => level.kind === "dailyLow" && level.price === 80);
  const kept = levels.find((level) => level.kind === "dailyLow" && level.price === 96);
  assert.equal(swept?.hit, true);
  assert.equal(kept?.hit, false);
  assert.ok(kept?.note);
  const pair = chartLiquidity(
    levels.filter((level) => level.price === 96 || level.price === 79),
    111,
  );
  assert.equal(pair.below?.price, 96);
  assert.equal(pair.below?.kind, "dailyLow");
});

test("the previous completed week low is a candidate until price trades through it", () => {
  const days = Array.from({ length: 40 }, (_, index) => day(index, 120, 122, 121));
  const keys = [...new Set(days.map((candle) => weekKey(candle.time)))].sort();
  const previous = keys[keys.length - 2];
  const row = days.find((candle) => weekKey(candle.time) === previous);
  assert.ok(row);
  row.low = 88;
  const levels = higherLiquidity(days, [], []);
  const week = levels.find((level) => level.kind === "weekLow");
  assert.equal(week?.price, 88);
  assert.equal(week?.hit, false);
  const taken = higherLiquidity(days, [], [day(39, 80, 122, 121)]);
  assert.equal(taken.find((level) => level.kind === "weekLow")?.hit, true);
});

test("a round number appears only when the nearest real level on that side is more than $15 away", () => {
  const far = chartLiquidity([level("far", 50)], 100);
  assert.equal(far.below?.kind, "round");
  assert.equal(far.below?.price, 90);
  const near = chartLiquidity([level("near", 96)], 100);
  assert.equal(near.below?.id, "near");
  assert.equal(near.below?.kind, "pdl");
});

test("higher-timeframe display does not mark the engine liquidity list", () => {
  const engine: LiquidityLevel[] = [level("pdl", 70)];
  const before = JSON.stringify(engine);
  const extras = higherLiquidity([day(0, 60), day(1, 61)], [], [day(2, 50)]);
  chartLiquidity([...engine, ...extras], 100);
  assert.equal(JSON.stringify(engine), before);
});

test("an open daily gap is drawn to the chart's current bar and a filled one is left out", () => {
  const quiet = (index: number): Candle => ({
    time: day0 + index * 86400,
    open: 100,
    high: 100.3,
    low: 99.7,
    close: 100.05,
    volume: 100,
    closed: true,
  });
  const impulse = (index: number, open: number, high: number, low: number, close: number): Candle => ({
    time: day0 + index * 86400,
    open,
    high,
    low,
    close,
    volume: 100,
    closed: true,
  });
  const candles = Array.from({ length: 40 }, (_, index) => quiet(index));
  candles.push(impulse(40, 100.1, 101, 100.2, 100.8));
  candles.push(impulse(41, 100.8, 102, 100.9, 101.7));
  candles.push(impulse(42, 101.7, 104, 103, 103.6));
  const open = higherZones(candles, [], 103.6, 9_999);
  const gap = open.find((box) => box.label === "فجوة شراء يومي" && box.high === 103);
  assert.ok(gap);
  assert.equal(gap?.t2, 9_999);
  assert.match(gap?.fill ?? "", /0\.16/);
  const filled = [...candles, impulse(43, 103.6, 103.8, 100, 100.5)];
  assert.equal(higherZones(filled, [], 100.5, 9_999).some((box) => box.high === 103), false);
});

function level(id: string, price: number): LiquidityLevel {
  return { id, price, kind: "pdl", side: "sell", formedAt: 1, hit: false };
}
