import assert from "node:assert/strict";
import test from "node:test";
import { formatMichigan } from "../format";
import { buildSignals } from "./signals";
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

test("an opening-range close becomes a buy with the opposite side as the stop", () => {
  const candles = [
    candle(asia, 9, 10, 8, 9),
    candle(asia + 300, 9, 11, 8.5, 10),
    candle(asia + 600, 10, 10.5, 9, 10),
    candle(asia + 900, 10.2, 12, 10, 11.6),
  ];
  const signals = buildSignals({
    fine: candles,
    levels: [level({ id: "tp", price: 13, side: "buy" })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1200,
  });
  const orb = signals.find((signal) => signal.kind === "orb" && signal.session === "asia");
  assert.ok(orb);
  assert.equal(orb?.direction, "buy");
  assert.equal(orb?.entry, 11.6);
  assert.equal(orb?.stop, 8);
  assert.equal(orb?.targets[0]?.price, 13);
  assert.equal(orb?.status, "active");
  assert.equal(signals.filter((signal) => signal.kind === "orb" && signal.session === "asia").length, 1);
});

test("a later tag of the liquidity target is a hit, and a stop first is a stop", () => {
  const base = [
    candle(asia, 9, 10, 8, 9),
    candle(asia + 300, 9, 11, 8.5, 10),
    candle(asia + 600, 10, 10.5, 9, 10),
    candle(asia + 900, 10.2, 12, 10, 11.6),
  ];
  const hit = buildSignals({
    fine: [...base, candle(asia + 1200, 11.6, 13.2, 11.4, 13)],
    levels: [level({ id: "tp", price: 13, side: "buy" })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 1500,
  });
  assert.equal(hit[0]?.status, "target");
  assert.equal(hit[0]?.tpHit, 1);

  const stopped = buildSignals({
    fine: [...base, candle(asia + 1200, 11.6, 12, 7.5, 8)],
    levels: [level({ id: "tp", price: 13, side: "buy" })],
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
      candle(asia, 9, 10, 8, 9),
      candle(asia + 300, 9, 11, 8.5, 10),
      candle(asia + 600, 10, 10.5, 9, 10),
      candle(asia + 900, 10.2, 12, 10, 11.6),
      candle(asia + 1200, 11.6, 13.4, 7.5, 12),
    ],
    levels: [level({ id: "tp", price: 13, side: "buy" })],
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
      candle(asia, 9, 10, 8, 9),
      candle(asia + 300, 9, 11, 8.5, 10),
      candle(asia + 600, 10, 10.5, 9, 10),
      candle(asia + 100 * 60, 10, 12, 10, 11.8),
    ],
    levels: [level({ id: "tp", price: 13, side: "buy" })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 110 * 60,
  });
  assert.equal(signals.length, 0);
});

test("a sweep needs a real liquidity level and does not invent a target", () => {
  const swept = buildSignals({
    fine: [candle(asia + 300, 10, 10.4, 8.4, 9.8)],
    levels: [
      level({ id: "ssl", price: 9, side: "sell", formedAt: asia - 60 }),
      level({ id: "bsl", price: 12, side: "buy", formedAt: asia - 60 }),
    ],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 600,
  });
  const sweep = swept.find((signal) => signal.kind === "sweep");
  assert.ok(sweep);
  assert.equal(sweep?.direction, "buy");
  assert.equal(sweep?.entry, 9.8);
  assert.equal(sweep?.stop, 8.4);
  assert.equal(sweep?.targets[0]?.price, 12);

  const noTarget = buildSignals({
    fine: [candle(asia + 300, 10, 10.4, 8.4, 9.8)],
    levels: [level({ id: "ssl", price: 9, side: "sell", formedAt: asia - 60 })],
    zones: [],
    gaps: [],
    events: [],
    nowSec: asia + 600,
  });
  assert.equal(noTarget.length, 0);
});
