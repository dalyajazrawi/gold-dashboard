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

test("a later tag of a spaced target is a hit, and a stop first is a stop", () => {
  const base = [
    candle(asia, 100, 101, 99.5, 100.2),
    candle(asia + 300, 100.2, 101.2, 99.6, 100.5),
    candle(asia + 600, 100.5, 101.1, 99.7, 100.3),
    candle(asia + 900, 100.3, 102.2, 100.2, 101.8),
  ];
  const hit = buildSignals({
    fine: [...base, candle(asia + 1200, 101.8, 106, 101.6, 105)],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  const orb = hit.find((signal) => signal.kind === "orb");
  assert.ok(orb);
  assert.ok(Math.abs(orb.entry - orb.stop) <= 4);
  assert.equal(orb.status, "target");
  assert.equal(orb.tpHit, 1);
  assert.equal(orb.targetHitAt[0], asia + 1200);

  const stopped = buildSignals({
    fine: [...base, candle(asia + 1200, 101.8, 102, 99, 99.2)],
    levels: [],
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

test("after the first target the stop stays put, and a later trade through it is a stop", () => {
  const base = [
    candle(asia, 100, 101, 99.5, 100.2),
    candle(asia + 300, 100.2, 101.2, 99.6, 100.5),
    candle(asia + 600, 100.5, 101.1, 99.7, 100.3),
    candle(asia + 900, 100.3, 102.2, 100.2, 101.8),
  ];
  const reached = buildSignals({
    fine: [...base, candle(asia + 1200, 101.8, 106, 101.7, 105)],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  }).find((signal) => signal.kind === "orb");
  assert.equal(reached?.tpHit, 1);
  assert.equal(reached?.status, "target");
  assert.equal(reached?.stop, 99.5);
  const backToEntry = buildSignals({
    fine: [...base, candle(asia + 1200, 101.8, 106, 101.7, 105), candle(asia + 1500, 105, 105.2, 101.5, 102)],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1800,
  }).find((signal) => signal.kind === "orb");
  assert.equal(backToEntry?.status, "target");
  assert.equal(backToEntry?.tpHit, 1);
  assert.equal(backToEntry?.stopHitAt, undefined);
  assert.equal(backToEntry?.stop, 99.5);
  const stopped = buildSignals({
    fine: [...base, candle(asia + 1200, 101.8, 106, 101.7, 105), candle(asia + 1800, 105, 105.2, 99.4, 100)],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 2100,
  }).find((signal) => signal.kind === "orb");
  assert.equal(stopped?.status, "stopped");
  assert.equal(stopped?.tpHit, 1);
  assert.equal(stopped?.stoppedLater, true);
  assert.equal(stopped?.stop, 99.5);
  assert.equal(stopped?.stopHitAt, asia + 1800);
});

test("a candle that touches the stop and the target is not called either", () => {
  const signals = buildSignals({
    fine: [
      candle(asia, 100, 101, 99.5, 100.2),
      candle(asia + 300, 100.2, 101.2, 99.6, 100.5),
      candle(asia + 600, 100.5, 101.1, 99.7, 100.3),
      candle(asia + 900, 100.3, 102.2, 100.2, 101.8),
      candle(asia + 1200, 101.8, 106, 99, 102),
    ],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  assert.equal(signals[0]?.status, "unclear");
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
  assert.equal(sweep?.stop, 3635);
  assert.ok(Math.abs((sweep?.entry ?? 0) - (sweep?.stop ?? 0)) <= 4);
  assert.deepEqual(
    sweep?.targets.map((target) => [target.price, target.source]),
    [
      [3629.1, "r"],
      [3626.1, "r"],
      [3623.1, "r"],
    ],
  );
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

test("a 1-minute internal break alone does not open a zone trade", () => {
  const rows: Candle[] = [];
  const push = (open: number, high: number, low: number, close: number) => {
    rows.push(candle(asia + rows.length * 300, open, high, low, close));
  };
  for (let index = 0; index < 26; index += 1) push(100, 104, 97.5, 101);
  push(101, 102, 96, 100.2);
  const sweep = rows[rows.length - 1].time;
  const minute = [
    candle(sweep, 96.1, 96.25, 96.05, 96.15),
    candle(sweep + 60, 96.15, 96.42, 96.1, 96.3),
    candle(sweep + 120, 96.3, 96.35, 96, 96.12),
    candle(sweep + 180, 96.12, 96.55, 96.08, 96.5),
  ];
  const levels = [
    level({ id: "eq", price: 96.2, side: "sell", kind: "eqLow", formedAt: asia + 10 * 300 }),
    level({ id: "hi", price: 110, side: "buy", kind: "sessionHigh", formedAt: asia - 60 }),
  ];
  const up: StructureEvent[] = [{ index: 0, time: asia, kind: "BOS", direction: "up", level: 100 }];
  const input = { fine: rows, minute, levels, zones: [], gaps: [], events: up, htfEvents: up, nowSec: sweep + 600 };
  assert.equal(buildSignals(input).find((signal) => signal.kind === "zone"), undefined);

  const lateMinute = [...minute.slice(0, -1), candle(sweep + 180, 96.12, 101, 96.08, 100.5)];
  assert.equal(buildSignals({ ...input, minute: lateMinute }).some((signal) => signal.kind === "zone"), false);
  const forming = [...minute.slice(0, -1), candle(sweep + 180, 96.12, 96.55, 96.08, 96.5, false)];
  assert.equal(buildSignals({ ...input, minute: forming }).some((signal) => signal.kind === "zone"), false);
  const falling = buildSignals({
    ...input,
    vwap: [
      { time: sweep - 60 * 60, value: 110 },
      { time: sweep, value: 100 },
    ],
  });
  assert.equal(falling.find((signal) => signal.kind === "zone"), undefined);
});

test("a counter-trend opening break is skipped even when the stop is tight", () => {
  const candles = [
    candle(asia, 100, 101, 99.5, 100.2),
    candle(asia + 300, 100.2, 101.2, 99.6, 100.5),
    candle(asia + 600, 100.5, 101.1, 99.7, 100.3),
    candle(asia + 900, 100.3, 102.2, 100.2, 101.8),
  ];
  const skipped = buildSignals({
    fine: candles,
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    vwap: [
      { time: asia - 3600, value: 110 },
      { time: asia + 900, value: 104 },
    ],
    nowSec: asia + 1500,
  });
  assert.equal(skipped.some((signal) => signal.kind === "orb"), false);
  const taken = buildSignals({
    fine: candles,
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  const orb = taken.find((signal) => signal.kind === "orb");
  assert.equal(orb?.direction, "buy");
  assert.ok(orb && Math.abs(orb.entry - orb.stop) <= 4);
});

test("a premium sweep without a gap inversion does not sell", () => {
  const rows: Candle[] = [];
  const push = (open: number, high: number, low: number, close: number) => {
    rows.push(candle(asia + rows.length * 300, open, high, low, close));
  };
  for (let index = 0; index < 18; index += 1) push(100, 102, 98, 100);
  push(100, 112, 99, 111);
  push(111, 112, 108, 109);
  push(109, 110, 107, 108);
  push(108, 109, 90, 91);
  push(91, 100, 90, 99);
  push(99, 108, 98, 107);
  push(107, 109, 108, 108.5);
  push(108.5, 109, 106, 107);
  push(107, 109, 108, 108.5);
  push(108.5, 111.2, 111, 110.8);
  push(110.8, 111.4, 110.2, 111);
  push(111, 114, 111.6, 112.6);
  const sweep = rows[rows.length - 1].time;
  const minute = [
    candle(sweep, 113.8, 113.95, 113.75, 113.85),
    candle(sweep + 60, 113.85, 113.9, 113.7, 113.8),
    candle(sweep + 120, 113.8, 114, 113.85, 113.9),
    candle(sweep + 180, 113.9, 113.95, 113.6, 113.65),
  ];
  const up: StructureEvent[] = [{ index: 0, time: asia, kind: "BOS", direction: "up", level: 100 }];
  const sell = buildSignals({
    fine: rows,
    minute,
    levels: [
      level({ id: "pdh", price: 113.7, side: "buy", kind: "pdh", formedAt: asia - 60 }),
      level({ id: "pool", price: 100, side: "sell", kind: "eqLow", formedAt: asia - 60 }),
    ],
    zones: [],
    gaps: [],
    events: up,
    htfEvents: up,
    nowSec: sweep + 600,
  }).find((signal) => signal.kind === "zone");
  assert.equal(sell, undefined);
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

test("a shifted window and a live wick keep the same open signal", () => {
  const prior = Array.from({ length: 20 }, (_, index) => candle(asia - (20 - index) * 300, 3600, 3608, 3592, 3600));
  const session = [
    candle(asia, 3600, 3601.2, 3599.2, 3600.2),
    candle(asia + 300, 3600.2, 3601.4, 3599.4, 3600.6),
    candle(asia + 600, 3600.6, 3601.1, 3599.6, 3600.4),
    candle(asia + 900, 3600.4, 3603, 3600.2, 3602.2),
  ];
  const levels = [level({ id: "tp1", price: 3610, side: "buy" })];
  const first = buildSignals({
    fine: [...prior, ...session],
    levels,
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1200,
  });
  const open = chartSignal(first);
  assert.ok(open);
  assert.equal(open?.status, "active");

  const liveWick = candle(asia + 1200, 3602.2, 3604, 3580, 3601, false);
  const ticked = buildSignals({
    fine: [...prior, ...session, liveWick],
    levels,
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  assert.equal(chartSignal(ticked)?.id, open?.id);
  assert.equal(chartSignal(ticked)?.status, "active");

  const shifted = buildSignals({
    fine: [...prior.slice(0, 8), liveWick],
    levels,
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  assert.equal(chartSignal(shifted), null);
  const stable = stabilizeSignals(first, shifted);
  const still = chartSignal(stable);
  assert.equal(still?.id, open?.id);
  assert.equal(still?.entry, open?.entry);
  assert.equal(still?.stop, open?.stop);
  assert.equal(still?.status, "active");
  assert.deepEqual(
    still?.targets.map((target) => target.price),
    open?.targets.map((target) => target.price),
  );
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
