import assert from "node:assert/strict";
import test from "node:test";
import { formatMichigan } from "../format";
import { buildSignals, selectTargets, soundStop } from "./signals";
import type { Candle, LiquidityLevel } from "./types";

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

test("a tight structural stop is widened to ten dollars and stays beyond the structure", () => {
  assert.equal(soundStop("sell", 3632.1, 3635), 3642.1);
  assert.equal(soundStop("buy", 3632.1, 3629), 3622.1);
  assert.equal(soundStop("sell", 3632, 3658), 3658);
});

test("targets are at least 1R, 2R and 3R apart, and close liquidity is skipped", () => {
  const entry = 3632.1;
  const stop = 3642.1;
  const targets = selectTargets(
    [
      level({ id: "near", price: 3612, side: "sell" }),
      level({ id: "nearer", price: 3610.4, side: "sell" }),
      level({ id: "nearest", price: 3609.3, side: "sell" }),
      level({ id: "far", price: 3580, side: "sell" }),
    ],
    "sell",
    entry,
    stop,
    asia,
  );
  assert.equal(targets.length, 3);
  assert.equal(targets[0].source, "liquidity");
  assert.equal(targets[0].price, 3612);
  assert.equal(targets[0].rr, 2.01);
  assert.ok(!targets.some((target) => target.price === 3610.4 || target.price === 3609.3));
  assert.equal(targets[1].source, "liquidity");
  assert.equal(targets[1].price, 3580);
  assert.ok(targets[0].price - targets[1].price >= 10);
  assert.equal(targets[2].source, "r");
  assert.equal(targets[2].price, 3570);
  assert.ok(targets[2].rr >= 3);
  for (const target of targets) assert.ok(target.rr >= 1);
});

test("missing liquidity falls back to the R multiple", () => {
  const targets = selectTargets([], "buy", 3600, 3590, asia);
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
  assert.equal(orb?.targets[0].price, 3678);
  assert.equal(orb?.targets[0].source, "liquidity");
  assert.equal(orb?.targets[1].price, 3710);
  assert.equal(orb?.targets[1].source, "liquidity");
  assert.equal(orb?.targets[2].source, "r");
  assert.ok((orb?.targets[2].price ?? 0) >= 3648 + 3 * 24 - 0.05 || (orb?.targets[2].price ?? 0) > orb!.targets[1].price + 24 - 0.05);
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
