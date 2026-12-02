import assert from "node:assert/strict";
import test from "node:test";
import { formatMichigan } from "../format";
import { buildSignals, chartSignal, chooseStop, entryOnChart, selectTargets, stopOnChart, targetOnChart, tooLate } from "./signals";
import type { Candle, LiquidityLevel, Signal } from "./types";

function candle(time: number, open: number, high: number, low: number, close: number, closed = true): Candle {
  return { time, open, high, low, close, volume: 1, closed };
}

const asia = Date.parse("2026-12-02T00:00:00Z") / 1000;

function level(partial: Partial<LiquidityLevel> & Pick<LiquidityLevel, "id" | "price" | "side">): LiquidityLevel {
  return {
    kind: partial.side === "buy" ? "eqHigh" : "eqLow",
    formedAt: partial.formedAt ?? asia - 3600,
    hit: false,
    ...partial,
  };
}

test("Michigan time follows Detroit standard and daylight time", () => {
  assert.equal(formatMichigan(Date.parse("2026-12-02T14:30:00Z") / 1000, true), "2026-12-02 09:30");
  assert.equal(formatMichigan(Date.parse("2026-07-15T13:30:00Z") / 1000, true), "2026-07-15 09:30");
});

test("a ten-dollar stop stays when the first target still pays, and shrinks when it would not", () => {
  assert.equal(chooseStop("sell", 3632.1, 3635, 3612), 3642.1);
  assert.equal(chooseStop("buy", 3632.1, 3629, 3652), 3622.1);
  assert.equal(chooseStop("sell", 3632, 3658, 3600), 3658);
  assert.equal(chooseStop("sell", 3632.1, 3635, 3628), 3637.1);
});

test("targets walk the next zones and merge prices within a dollar and a half", () => {
  const targets = selectTargets(
    [
      level({ id: "too-close", price: 3630.5, side: "sell" }),
      level({ id: "near", price: 3612, side: "sell" }),
      level({ id: "nearer", price: 3610.4, side: "sell" }),
      level({ id: "nearest", price: 3609.3, side: "sell" }),
      level({ id: "far", price: 3604, side: "sell" }),
    ],
    "sell",
    3632.1,
    3642.1,
  );
  assert.deepEqual(
    targets.map((target) => target.price),
    [3612, 3610.4, 3604],
  );
  assert.ok(targets.every((target) => target.source === "liquidity"));
  assert.equal(targets[0].rr, 2.01);
  assert.equal(targets[1].price, 3610.4);
});

test("a buy walks equilibrium before the far session high", () => {
  const targets = selectTargets(
    [
      { price: 3625.95 },
      { price: 3627.73 },
      { price: 3628.78 },
      { price: 3630.06 },
      { price: 3631.12 },
      { price: 3634.51 },
      { price: 3635.11 },
      { price: 3636.07 },
      { price: 3654.07 },
    ],
    "buy",
    3625.28,
    3612.66,
  );
  assert.equal(targets[0].price, 3627.73);
  assert.ok(targets[0].price >= 3627 && targets[0].price <= 3631);
  assert.equal(targets[1].price, 3634.51);
  assert.equal(targets[2].price, 3654.07);
  assert.ok(targets.every((target) => target.source === "liquidity"));
});

test("missing liquidity falls back to the R multiple", () => {
  const targets = selectTargets([], "buy", 3600, 3590);
  assert.deepEqual(
    targets.map((target) => target.price),
    [3610, 3620, 3630],
  );
  assert.ok(targets.every((target) => target.source === "r"));
  assert.deepEqual(
    targets.map((target) => target.rr),
    [1, 2, 3],
  );
});

test("an entry is late once price has already covered the reversal", () => {
  assert.equal(
    tooLate({ direction: "buy", entry: 3628, extreme: 3620, tp1: 3636, atr: 12, equilibrium: 3640 }),
    true,
  );
  assert.equal(
    tooLate({ direction: "buy", entry: 3622, extreme: 3620, tp1: 3636, atr: 12, equilibrium: 3640 }),
    false,
  );
  assert.equal(
    tooLate({ direction: "buy", entry: 3624, extreme: 3620, tp1: 3640, atr: 3, equilibrium: null }),
    true,
  );
  assert.equal(
    tooLate({ direction: "sell", entry: 3610, extreme: 3620, tp1: 3600, atr: 20, equilibrium: 3615 }),
    true,
  );
});

test("a late opening-range close is rejected, and an early one keeps the nearby targets", () => {
  const late = buildSignals({
    fine: [
      candle(asia, 3628, 3632, 3624, 3630),
      candle(asia + 300, 3630, 3636, 3626, 3634),
      candle(asia + 600, 3634, 3635, 3628, 3632),
      candle(asia + 900, 3636, 3652, 3634, 3648),
    ],
    levels: [level({ id: "tp1", price: 3655, side: "buy" })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1200,
  });
  assert.equal(late.some((signal) => signal.kind === "orb"), false);

  const prior = Array.from({ length: 20 }, (_, index) => candle(asia - (20 - index) * 300, 3600, 3608, 3592, 3600));
  const early = buildSignals({
    fine: [
      ...prior,
      candle(asia, 3600, 3601.2, 3599.2, 3600.2),
      candle(asia + 300, 3600.2, 3601.4, 3599.4, 3600.6),
      candle(asia + 600, 3600.6, 3601.1, 3599.6, 3600.4),
      candle(asia + 900, 3600.4, 3603, 3600.2, 3602.2),
    ],
    levels: [
      level({ id: "tp1", price: 3610, side: "buy" }),
      level({ id: "tp2", price: 3614, side: "buy" }),
      level({ id: "tp3", price: 3620, side: "buy" }),
    ],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1200,
  });
  const orb = early.find((signal) => signal.kind === "orb");
  assert.equal(orb?.entry, 3602.2);
  assert.ok((orb?.stop ?? 0) < 3599.2);
  assert.deepEqual(
    orb?.targets.map((target) => target.price),
    [3610, 3614, 3620],
  );
});

test("a later tag of a spaced target is a hit, and a stop first is a stop", () => {
  const prior = Array.from({ length: 20 }, (_, index) => candle(asia - (20 - index) * 300, 3600, 3608, 3592, 3600));
  const base = [
    ...prior,
    candle(asia, 3600, 3601.2, 3599.2, 3600.2),
    candle(asia + 300, 3600.2, 3601.4, 3599.4, 3600.6),
    candle(asia + 600, 3600.6, 3601.1, 3599.6, 3600.4),
    candle(asia + 900, 3600.4, 3603, 3600.2, 3602.2),
  ];
  const levels = [
    level({ id: "tp1", price: 3610, side: "buy" }),
    level({ id: "tp2", price: 3614, side: "buy" }),
    level({ id: "tp3", price: 3620, side: "buy" }),
  ];
  const hit = buildSignals({
    fine: [...base, candle(asia + 1200, 3602.2, 3612, 3600, 3611)],
    levels,
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  const orb = hit.find((signal) => signal.kind === "orb");
  assert.equal(orb?.targets[0].price, 3610);
  assert.equal(orb?.status, "target");
  assert.equal(orb?.tpHit, 1);
  assert.equal(orb?.targetHitAt[0], asia + 1200);

  const stopped = buildSignals({
    fine: [...base, candle(asia + 1200, 3602.2, 3605, 3590, 3594)],
    levels,
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  const stoppedOrb = stopped.find((signal) => signal.kind === "orb");
  assert.equal(stoppedOrb?.status, "stopped");
  assert.equal(stoppedOrb?.tpHit, 0);
  assert.equal(stoppedOrb?.stopHitAt, asia + 1200);
});

test("a candle that touches the stop and the target is not called either", () => {
  const prior = Array.from({ length: 20 }, (_, index) => candle(asia - (20 - index) * 300, 3600, 3608, 3592, 3600));
  const signals = buildSignals({
    fine: [
      ...prior,
      candle(asia, 3600, 3601.2, 3599.2, 3600.2),
      candle(asia + 300, 3600.2, 3601.4, 3599.4, 3600.6),
      candle(asia + 600, 3600.6, 3601.1, 3599.6, 3600.4),
      candle(asia + 900, 3600.4, 3603, 3600.2, 3602.2),
      candle(asia + 1200, 3602.2, 3612, 3590, 3604),
    ],
    levels: [level({ id: "tp1", price: 3610, side: "buy" })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  assert.equal(signals.find((signal) => signal.kind === "orb")?.status, "unclear");
});

test("a change of character off a swept low is a reversal, and premium blocks it", () => {
  const rows: Candle[] = [];
  const add = (open: number, high: number, low: number, close: number) => {
    rows.push(candle(asia + rows.length * 300, open, high, low, close));
  };
  for (let index = 0; index < 4; index += 1) add(100, 104, 96, 100);
  add(100, 100.2, 98, 98.4);
  add(98.4, 98.6, 96.2, 96.6);
  add(96.6, 96.8, 95, 95.4);
  add(95.4, 95.6, 94, 94.6);
  add(94.6, 95.2, 94.4, 95);
  add(95, 95.4, 94.6, 95.2);
  add(95.2, 95.8, 95, 95.6);
  add(95.6, 95.7, 94.8, 95);
  add(95, 95.2, 94.6, 94.8);
  add(94.8, 95, 94.4, 94.6);
  add(94.6, 94.8, 93.5, 93.7);
  add(93.7, 94.6, 93.6, 94.4);
  add(94.4, 94.8, 94, 94.2);
  add(94.2, 94.5, 93.9, 94.1);
  add(94.1, 96.1, 94, 96);
  const zone = { id: "dem", kind: "demand" as const, start: asia, end: asia + 100000, high: 95, low: 93.6 };
  const shared = {
    fine: rows,
    levels: [level({ id: "ssl", price: 94.5, side: "sell", formedAt: asia - 60 })],
    zones: [zone],
    gaps: [],
    events: [],
    nowSec: asia + rows.length * 300,
  };
  const reversal = buildSignals(shared).find((signal) => signal.kind === "reversal");
  assert.equal(reversal?.direction, "buy");
  assert.equal(reversal?.entry, 96);
  assert.ok((reversal?.stop ?? 100) < 93.5);
  const blocked = buildSignals({
    ...shared,
    range: { high: 110, low: 90, eq: 94, premium: 105, discount: 95, start: asia },
  });
  assert.equal(blocked.some((signal) => signal.kind === "reversal"), false);
});

test("a breakout after the 90-minute open window is not a signal", () => {
  const signals = buildSignals({
    fine: [
      candle(asia, 3628, 3632, 3624, 3630),
      candle(asia + 300, 3630, 3636, 3626, 3634),
      candle(asia + 600, 3634, 3635, 3628, 3632),
      candle(asia + 100 * 60, 3632, 3655, 3630, 3650),
    ],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 110 * 60,
  });
  assert.equal(signals.length, 0);
});

test("a sweep without a far liquidity pool still gets R targets", () => {
  const swept = buildSignals({
    fine: [candle(asia + 300, 3634, 3635, 3628, 3632.1)],
    levels: [level({ id: "bsl", price: 3634.2, side: "buy", formedAt: asia - 60 })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 600,
  });
  const sweep = swept.find((signal) => signal.kind === "sweep");
  assert.ok(sweep);
  assert.equal(sweep?.direction, "sell");
  assert.equal(sweep?.entry, 3632.1);
  assert.equal(sweep?.stop, 3642.1);
  assert.deepEqual(
    sweep?.targets.map((target) => [target.price, target.source]),
    [
      [3622.1, "r"],
      [3612.1, "r"],
      [3602.1, "r"],
    ],
  );
});

function trade(partial: Partial<Signal> & Pick<Signal, "id" | "time">): Signal {
  return {
    session: "europe",
    direction: "buy",
    kind: "orb",
    entry: 3625.28,
    stop: 3612.66,
    targets: [
      { price: 3627.3, rr: 0.16, source: "liquidity" },
      { price: 3631.12, rr: 0.46, source: "liquidity" },
    ],
    tpHit: 0,
    targetHitAt: [],
    status: "active",
    trend: "up",
    stoppedLater: false,
    ...partial,
  };
}

test("the open signal keeps every target line, and a finished trade leaves the chart", () => {
  const now = 1_000_000;
  const current = trade({
    id: "current",
    time: now - 60,
    tpHit: 1,
    targetHitAt: [now - 600],
    status: "target",
  });
  const oldFinished = trade({
    id: "old",
    time: now - 3600,
    entry: 3644.58,
    status: "stopped",
    stopHitAt: now - 3000,
  });
  assert.equal(chartSignal([current, oldFinished])?.id, "current");
  assert.equal(entryOnChart(current), true);
  assert.equal(stopOnChart(current), true);
  assert.equal(targetOnChart(current, 0), true);
  assert.equal(targetOnChart(current, 1), true);
  assert.equal(chartSignal([oldFinished, current]), null);
  assert.equal(entryOnChart(oldFinished), false);
  assert.equal(stopOnChart(oldFinished), false);
  assert.equal(targetOnChart(oldFinished, 0), false);

  const completed = trade({
    id: "done",
    time: now - 600,
    tpHit: 2,
    targetHitAt: [now - 400, now - 30],
    status: "target",
  });
  assert.equal(chartSignal([completed]), null);
});
