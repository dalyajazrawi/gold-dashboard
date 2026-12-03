import assert from "node:assert/strict";
import test from "node:test";
import { formatMichigan } from "../format";
import {
  buildSignals,
  chartSignal,
  chooseStop,
  entryOnChart,
  extendSignal,
  selectTargets,
  stabilizeSignals,
  stopOnChart,
  targetOnChart,
  tradeFinished,
} from "./signals";
import type { Candle, LiquidityLevel, Signal, StructureEvent } from "./types";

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
    [3612],
  );
  assert.ok(targets.every((target) => target.source === "liquidity"));
  assert.equal(targets[0].rr, 2.01);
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
  assert.equal(targets[0].price, 3634.51);
  assert.equal(targets[1].price, 3654.07);
  assert.ok(Math.abs(targets[0].price - 3625.28) >= 3);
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

test("an opening-range break wider than $4 is not taken", () => {
  const candles = [
    candle(asia, 3628, 3632, 3624, 3630),
    candle(asia + 300, 3630, 3636, 3626, 3634),
    candle(asia + 600, 3634, 3635, 3628, 3632),
    candle(asia + 900, 3636, 3652, 3634, 3648),
  ];
  const signals = buildSignals({
    fine: candles,
    levels: [
      level({ id: "too-close", price: 3655, side: "buy" }),
      level({ id: "tp1", price: 3678, side: "buy" }),
      level({ id: "bunched", price: 3682, side: "buy" }),
      level({ id: "tp2", price: 3710, side: "buy" }),
    ],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1200,
  });
  assert.equal(signals.some((signal) => signal.kind === "orb"), false);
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

test("an opening sweep whose wick stop is more than $4 is skipped", () => {
  const swept = buildSignals({
    fine: [candle(asia + 300, 3634, 3648, 3628, 3632.1)],
    levels: [level({ id: "bsl", price: 3634.2, side: "buy", formedAt: asia - 60 })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 600,
  });
  assert.equal(swept.find((signal) => signal.kind === "sweep"), undefined);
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
  assert.equal(chartSignal([oldFinished]), null);
  assert.equal(entryOnChart(current), true);
  assert.equal(stopOnChart(current), true);
  assert.equal(targetOnChart(current, 0), true);
  assert.equal(targetOnChart(current, 1), true);
  assert.equal(chartSignal([oldFinished, current])?.id, "current");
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

test("a forming-candle hit stays on the targets from the first time the signal was seen", () => {
  const opened = trade({
    id: "sell-16",
    time: 1_000,
    direction: "sell",
    entry: 3662.01,
    stop: 3667.76,
    targets: [
      { price: 3659.83, rr: 0.4, source: "liquidity" },
      { price: 3656.86, rr: 0.9, source: "liquidity" },
      { price: 3646.45, rr: 2.7, source: "liquidity" },
    ],
  });
  const recomputed = trade({
    id: "sell-16",
    time: 1_000,
    direction: "sell",
    entry: 3662.01,
    stop: 3667.76,
    targets: [
      { price: 3659.82, rr: 0.4, source: "liquidity" },
      { price: 3646.45, rr: 2.7, source: "liquidity" },
      { price: 3642.33, rr: 3.4, source: "liquidity" },
    ],
  });
  const live = [
    candle(1_000, 3662, 3662.9, 3661.3, 3662),
    candle(1_300, 3662, 3662, 3659.45, 3660.6, false),
  ];
  const locked = stabilizeSignals([opened], [recomputed], live);
  assert.deepEqual(
    locked[0]?.targets.map((target) => target.price),
    [3659.83, 3656.86, 3646.45],
  );
  assert.equal(locked[0]?.tpHit, 1);
  assert.equal(locked[0]?.status, "target");

  const kept = stabilizeSignals(locked, [recomputed], [live[0]]);
  assert.equal(kept[0]?.tpHit, 1);
  assert.deepEqual(
    kept[0]?.targets.map((target) => target.price),
    [3659.83, 3656.86, 3646.45],
  );

  const throughTwo = stabilizeSignals(kept, [recomputed], [
    ...live,
    candle(1_600, 3660.6, 3661.4, 3656.5, 3657.2, false),
  ]);
  assert.equal(throughTwo[0]?.tpHit, 2);
  assert.equal(throughTwo[0]?.targets[1]?.price, 3656.86);
});

test("TP3 extends to the next liquidity level and trails the stop to TP2", () => {
  const signal = trade({
    id: "ext",
    time: 1_000,
    entry: 100,
    stop: 90,
    targets: [
      { price: 110, rr: 1, source: "liquidity" },
      { price: 120, rr: 2, source: "liquidity" },
      { price: 130, rr: 3, source: "liquidity" },
    ],
    tpHit: 3,
    targetHitAt: [1_100, 1_200, 1_300],
    status: "target",
  });
  const hit = candle(1_300, 128, 132, 125, 131);
  const levels = [level({ id: "pdh", price: 140, side: "buy", kind: "pdh", formedAt: 500 })];
  const extended = extendSignal(signal, [hit, candle(1_400, 131, 133, 128, 132)], [], [], levels, [{ time: 1_300, value: 120 }]);
  assert.equal(extended.extended, true);
  assert.equal(extended.stop, 120);
  assert.equal(extended.targets[3]?.price, 140);
  assert.equal(extended.targets[3]?.kind, "pdh");
  assert.equal(tradeFinished(extended), false);

  const rejected = extendSignal(
    signal,
    [hit],
    [{ index: 0, time: 1_300, kind: "CHoCH", direction: "down", level: 125 }],
    [],
    levels,
    [],
  );
  assert.equal(rejected.extended, undefined);
  assert.equal(tradeFinished(rejected), true);

  const trailed = extendSignal(signal, [hit, candle(1_500, 132, 133, 119, 121)], [], [], levels, []);
  assert.equal(trailed.extensionExit, "trail");
  assert.equal(tradeFinished(trailed), true);

  const reached = extendSignal(signal, [hit, candle(1_500, 132, 141, 131, 140)], [], [], levels, []);
  assert.equal(reached.tpHit, 4);
  assert.equal(reached.extensionExit, "tp4");
  assert.equal(tradeFinished(reached), true);
});
