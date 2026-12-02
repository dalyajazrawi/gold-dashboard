import assert from "node:assert/strict";
import test from "node:test";
import { formatMichigan } from "../format";
import { buildSignals, chooseStop, entryOnChart, selectTargets, signalFocus, stopOnChart, targetOnChart } from "./signals";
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

test("an opening-range close becomes a buy and keeps a wide stop", () => {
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
  const orb = signals.find((signal) => signal.kind === "orb");
  assert.ok(orb);
  assert.equal(orb?.entry, 3648);
  assert.equal(orb?.stop, 3624);
  assert.deepEqual(
    orb?.targets.map((target) => target.price),
    [3655, 3678, 3682],
  );
  assert.ok(orb?.targets.every((target) => target.source === "liquidity"));
});

test("a later tag of a spaced target is a hit, and a stop first is a stop", () => {
  const base = [
    candle(asia, 3628, 3632, 3624, 3630),
    candle(asia + 300, 3630, 3636, 3626, 3634),
    candle(asia + 600, 3634, 3635, 3628, 3632),
    candle(asia + 900, 3636, 3652, 3634, 3648),
  ];
  const hit = buildSignals({
    fine: [...base, candle(asia + 1200, 3648, 3680, 3644, 3679)],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  assert.equal(hit[0]?.targets[0].price, 3672);
  assert.equal(hit[0]?.status, "target");
  assert.equal(hit[0]?.tpHit, 1);
  assert.equal(hit[0]?.targetHitAt[0], asia + 1200);

  const stopped = buildSignals({
    fine: [...base, candle(asia + 1200, 3648, 3655, 3620, 3625)],
    levels: [],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  assert.equal(stopped[0]?.status, "stopped");
  assert.equal(stopped[0]?.tpHit, 0);
  assert.equal(stopped[0]?.stopHitAt, asia + 1200);
});

test("a candle that touches the stop and the target is not called either", () => {
  const signals = buildSignals({
    fine: [
      candle(asia, 3628, 3632, 3624, 3630),
      candle(asia + 300, 3630, 3636, 3626, 3634),
      candle(asia + 600, 3634, 3635, 3628, 3632),
      candle(asia + 900, 3636, 3652, 3634, 3648),
      candle(asia + 1200, 3648, 3675, 3620, 3650),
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

test("only the newest open signal keeps chart lines, and a finished entry does not", () => {
  const now = 1_000_000;
  const current = trade({ id: "current", time: now - 60 });
  const oldFinished = trade({
    id: "old",
    time: now - 3600,
    entry: 3644.58,
    status: "stopped",
    stopHitAt: now - 3000,
    stoppedLater: false,
  });
  const signals = [current, oldFinished];
  assert.equal(signalFocus(signals, now)?.id, "current");
  assert.equal(entryOnChart(current), true);
  assert.equal(entryOnChart(oldFinished), false);
  assert.equal(stopOnChart(oldFinished, now), false);
  assert.equal(targetOnChart(oldFinished, 0, now), false);

  const justStopped = trade({
    id: "just-stopped",
    time: now - 600,
    entry: 3644.58,
    status: "stopped",
    stopHitAt: now - 60,
  });
  assert.equal(signalFocus([justStopped, oldFinished], now)?.id, "just-stopped");
  assert.equal(entryOnChart(justStopped), false);
  assert.equal(stopOnChart(justStopped, now), true);
  assert.equal(signalFocus([justStopped], now + 6 * 60), null);

  const oneHit = trade({
    id: "partial",
    time: now - 600,
    tpHit: 1,
    targetHitAt: [now - 6 * 60],
    status: "target",
  });
  assert.equal(signalFocus([oneHit], now)?.id, "partial");
  assert.equal(entryOnChart(oneHit), true);
  assert.equal(targetOnChart(oneHit, 0, now), false);
  assert.equal(targetOnChart(oneHit, 1, now), true);
  const fresh = trade({ ...oneHit, targetHitAt: [now - 60] });
  assert.equal(targetOnChart(fresh, 0, now), true);
});
