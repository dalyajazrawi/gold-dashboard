import assert from "node:assert/strict";
import test from "node:test";
import { analyze } from "./analyze";
import { tradingDayId, tradingDayStart } from "./time";
import { atr } from "./candles";
import { buildGaps, rawGaps } from "./gaps";
import { markHits, sessionVwap } from "./liquidity";
import { readStructure } from "./structure";
import { clockFace, zonedToUtc } from "./time";
import type { Candle, LiquidityLevel, MarketBundle } from "./types";

function candle(
  time: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 1,
  closed = true,
): Candle {
  return { time, open, high, low, close, volume, closed };
}

test("converts New York and London civil time across daylight saving", () => {
  assert.equal(zonedToUtc(2026, 12, 2, 9, 30, "America/New_York"), Date.parse("2026-12-02T14:30:00Z") / 1000);
  assert.equal(zonedToUtc(2026, 7, 15, 9, 30, "America/New_York"), Date.parse("2026-07-15T13:30:00Z") / 1000);
  assert.equal(zonedToUtc(2026, 12, 2, 8, 0, "Europe/London"), Date.parse("2026-12-02T08:00:00Z") / 1000);
  assert.equal(zonedToUtc(2026, 7, 15, 8, 0, "Europe/London"), Date.parse("2026-07-15T07:00:00Z") / 1000);
});

test("the gold day rolls at 17:00 New York and is labeled like TradingView", () => {
  const winterMorning = Date.parse("2026-12-02T14:30:00Z") / 1000;
  assert.equal(tradingDayStart(winterMorning), Date.parse("2026-12-01T22:00:00Z") / 1000);
  assert.equal(tradingDayId(winterMorning), "2026-12-02");
  const summerEvening = Date.parse("2026-07-15T21:30:00Z") / 1000;
  assert.equal(tradingDayStart(summerEvening), Date.parse("2026-07-15T21:00:00Z") / 1000);
  assert.equal(tradingDayId(summerEvening), "2026-07-16");
});

test("finds a bullish fair value gap and its midpoint", () => {
  const candles = [
    candle(0, 10, 10, 9, 9.5),
    candle(60, 11, 12, 10.5, 11.5),
    candle(120, 13, 14, 12.5, 13.5),
  ];
  const gaps = rawGaps(candles, 0.2);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].direction, "up");
  assert.equal(gaps[0].low, 10);
  assert.equal(gaps[0].high, 12.5);
  const drawn = buildGaps(candles, 1, 13);
  assert.equal(drawn[0].kind, "FVG");
  assert.equal(drawn[0].ce, 11.25);
});

test("inverts a fair value gap only after a close through it", () => {
  const candles = [
    candle(0, 10, 10, 9, 9.5),
    candle(60, 11, 12, 10.5, 11.5),
    candle(120, 13, 14, 12.5, 13.5),
    candle(180, 13, 13.2, 12.6, 12.8),
    candle(240, 12, 14, 8.5, 9),
  ];
  const drawn = buildGaps(candles, 1, 9);
  assert.equal(drawn.some((gap) => gap.kind === "FVG"), false);
  const ifvg = drawn.find((gap) => gap.kind === "IFVG");
  assert.ok(ifvg);
  assert.equal(ifvg?.direction, "down");
  assert.equal(ifvg?.low, 10);
  assert.equal(ifvg?.high, 12.5);
});

test("builds a balanced price range from overlapping opposite gaps", () => {
  const candles = [
    candle(0, 9, 10, 9, 9.5),
    candle(60, 11, 12, 10.5, 11.5),
    candle(120, 13, 14, 12.5, 13),
    candle(180, 13.2, 13.4, 13, 13.1),
    candle(240, 12, 12.4, 11.5, 11.8),
    candle(300, 11, 11.2, 10.5, 10.8),
  ];
  const drawn = buildGaps(candles, 1, 11.5);
  const bpr = drawn.find((gap) => gap.kind === "BPR");
  assert.ok(bpr);
  assert.ok((bpr?.high ?? 0) > (bpr?.low ?? 0));
  assert.ok((bpr?.low ?? 0) >= 10);
  assert.ok((bpr?.high ?? 0) <= 13);
});

test("session VWAP uses typical price and volume", () => {
  const day = Date.parse("2026-12-02T00:00:00Z") / 1000;
  const candles = [
    candle(day, 9, 10, 8, 9, 2),
    candle(day + 60, 10, 12, 10, 11, 2),
  ];
  const { points, mode } = sessionVwap(candles);
  assert.equal(mode, "volume");
  assert.equal(points[0].value, 9);
  assert.equal(points[1].value, 10);
});

test("falls back to equal weight when volume is missing", () => {
  const day = Date.parse("2026-12-02T00:00:00Z") / 1000;
  const candles = [candle(day, 9, 10, 8, 9, 0), candle(day + 60, 10, 12, 10, 11, 0)];
  const { mode, points } = sessionVwap(candles);
  assert.equal(mode, "equal");
  assert.equal(points[1].value, 10);
});

test("a close through the prior day high is a hit, and the prior day itself is not", () => {
  const level: LiquidityLevel = {
    id: "pdh",
    price: 120,
    kind: "pdh",
    side: "buy",
    formedAt: 100,
    hit: false,
  };
  markHits(
    [level],
    [[candle(50, 118, 120, 117, 119), candle(150, 119, 119.5, 118, 119), candle(200, 119, 121, 119, 120.5)]],
  );
  assert.equal(level.hit, true);
  assert.equal(level.hitAt, 200);
});

test("structure flips to up on a close through a swing high and ignores a forming candle", () => {
  const rows: Candle[] = [];
  const shape = [100, 98, 96, 99, 104, 110, 107, 103, 106, 112, 108, 105, 109, 116, 114, 111, 118];
  shape.forEach((price, index) => {
    rows.push(candle(index * 300, price - 1, price + 0.6, price - 1.4, price));
  });
  rows.push(candle(rows.length * 300, 130, 140, 129, 139, 1, false));
  const structure = readStructure(rows, 2, 1);
  assert.equal(structure.trend, "up");
  assert.ok(structure.events.some((event) => event.direction === "up"));
  assert.ok(structure.events.every((event) => event.time !== rows[rows.length - 1].time));
});

test("opening range uses only the first 15 minutes of Asia", () => {
  const start = Date.parse("2026-12-02T00:00:00Z") / 1000;
  const fine = [
    candle(start, 10, 12, 9, 11),
    candle(start + 300, 11, 13, 10, 12),
    candle(start + 600, 12, 14, 11, 13),
    candle(start + 900, 13, 20, 8, 19),
  ];
  const bundle: MarketBundle = {
    symbol: "XAU-USDT-SWAP",
    displaySymbol: "XAUUSDT",
    venue: "OKX",
    timeframe: "5m",
    fetchedAt: start + 3600,
    chart: fine,
    fine,
    h4: fine,
  };
  const result = analyze(bundle, start + 3600);
  const asia = result.orbs.find((orb) => orb.session === "asia" && orb.start === start);
  assert.ok(asia);
  assert.equal(asia?.high, 14);
  assert.equal(asia?.low, 9);
  assert.equal(asia?.ce, 11.5);
});

test("today's open is the first UTC candle and change is not invented when today is empty", () => {
  const yesterday = Date.parse("2026-12-01T12:00:00Z") / 1000;
  const rows = [candle(yesterday, 100, 110, 90, 105)];
  const bundle: MarketBundle = {
    symbol: "XAU-USDT-SWAP",
    displaySymbol: "XAUUSDT",
    venue: "OKX",
    timeframe: "5m",
    fetchedAt: Date.parse("2026-12-02T08:00:00Z"),
    chart: rows,
    fine: rows,
    h4: rows,
  };
  const result = analyze(bundle, Date.parse("2026-12-02T08:00:00Z") / 1000);
  assert.equal(result.day.open, null);
  assert.equal(result.day.change, null);
  assert.equal(result.price, 105);
});

test("analysis prices stay finite", () => {
  const start = Date.parse("2026-12-02T00:00:00Z") / 1000;
  const candles: Candle[] = [];
  for (let i = 0; i < 80; i += 1) {
    const base = 3600 + Math.sin(i / 4) * 8 + i * 0.05;
    candles.push(candle(start + i * 300, base, base + 1.2, base - 1.1, base + 0.2, 3));
  }
  const bundle: MarketBundle = {
    symbol: "XAU-USDT-SWAP",
    displaySymbol: "XAUUSDT",
    venue: "OKX",
    timeframe: "5m",
    fetchedAt: start + 80 * 300,
    chart: candles,
    fine: candles,
    h4: candles.filter((_, index) => index % 12 === 0).map((c) => ({ ...c })),
  };
  const result = analyze(bundle, start + 79 * 300);
  const prices = [
    result.price,
    result.day.open,
    result.range?.eq,
    result.range?.premium,
    result.range?.discount,
    result.invalidation?.price,
    result.nearest?.price,
    ...result.levels.map((level) => level.price),
    ...result.vwap.map((point) => point.value),
  ].filter((value): value is number => value !== null && value !== undefined);
  assert.ok(prices.length > 0);
  assert.ok(prices.every((value) => Number.isFinite(value)));
  assert.ok(atr(candles) > 0);
});

test("clock countdown points at a real session boundary", () => {
  const now = Date.parse("2026-12-02T15:00:00Z") / 1000;
  const face = clockFace(now);
  assert.ok(face.active.some((window) => window.id === "europe" || window.id === "usMorning"));
  assert.ok(face.countdownTo > now);
});
