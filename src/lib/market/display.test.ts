import assert from "node:assert/strict";
import test from "node:test";
import { visibleGaps, visibleOrbs, visibleZones } from "./display";
import { tradingDayStart } from "./time";
import type { Candle, Gap, Orb, Zone } from "./types";

function candle(time: number, high: number, low: number, close: number): Candle {
  return { time, open: close, high, low, close, volume: 1, closed: true };
}

test("a gap price has traded into is hidden", () => {
  const gap: Gap = { id: "fvg-1", kind: "FVG", direction: "up", start: 100, end: 400, high: 110, low: 105, ce: 107.5 };
  const kept = visibleGaps([gap], [candle(200, 112, 111, 111.5)]);
  assert.equal(kept.length, 1);
  const gone = visibleGaps([gap], [candle(200, 108, 104, 106)]);
  assert.equal(gone.length, 0);
});

test("only the current gold day's session ranges are drawn", () => {
  const now = Date.parse("2026-12-03T02:00:00Z") / 1000;
  const today = tradingDayStart(now);
  const orbs: Orb[] = [
    { id: "old", session: "asia", start: today - 86_400, end: today - 80_000, high: 10, low: 9, ce: 9.5 },
    { id: "now", session: "asia", start: today + 60, end: today + 900, high: 12, low: 11, ce: 11.5 },
  ];
  const shown = visibleOrbs(orbs, now);
  assert.deepEqual(shown.map((orb) => orb.id), ["now"]);
});

test("zones collapse to the nearest three above and below, and the open signal's zone stays", () => {
  const zones: Zone[] = [
    { id: "sw-medium-1", kind: "demand", start: 1, end: 10, high: 90, low: 88 },
    { id: "sw-medium-2", kind: "demand", start: 1, end: 10, high: 94, low: 92 },
    { id: "sw-medium-3", kind: "demand", start: 1, end: 10, high: 97, low: 96 },
    { id: "sw-medium-4", kind: "demand", start: 1, end: 10, high: 99, low: 98.2 },
    { id: "eq-reaction-x", kind: "demand", start: 1, end: 10, high: 95, low: 94.5 },
    { id: "sw-medium-a", kind: "supply", start: 1, end: 10, high: 110, low: 108 },
    { id: "sw-medium-b", kind: "supply", start: 1, end: 10, high: 114, low: 112 },
    { id: "sw-medium-c", kind: "supply", start: 1, end: 10, high: 118, low: 116 },
    { id: "sw-medium-d", kind: "supply", start: 1, end: 10, high: 130, low: 128 },
    { id: "sw-strong-pin", kind: "supply", start: 1, end: 10, high: 140, low: 138 },
  ];
  const shown = visibleZones(zones, [], 100, [139]);
  const ids = shown.map((zone) => zone.id);
  assert.equal(ids.includes("eq-reaction-x"), false);
  assert.equal(ids.includes("sw-medium-1"), false);
  assert.equal(ids.includes("sw-medium-d"), false);
  assert.equal(ids.includes("sw-strong-pin"), true);
  assert.equal(shown.filter((zone) => zone.kind === "supply" && zone.high <= 120).length, 3);
  assert.equal(shown.filter((zone) => zone.kind === "demand").length, 3);
});

test("overlapping zones of one side become a single rectangle", () => {
  const zones: Zone[] = [
    { id: "sw-medium-1", kind: "demand", start: 1, end: 5, high: 10, low: 8 },
    { id: "sw-medium-2", kind: "demand", start: 2, end: 6, high: 10.4, low: 9 },
  ];
  const shown = visibleZones(zones, [], 20, []);
  assert.equal(shown.length, 1);
  assert.equal(shown[0]?.low, 8);
  assert.equal(shown[0]?.high, 10.4);
});

test("a zone price has returned to is not drawn", () => {
  const zone: Zone = { id: "sw-medium-1", kind: "demand", start: 100, end: 400, high: 10, low: 8 };
  const candles = [candle(150, 12, 11, 11.5), candle(200, 10, 8.5, 9)];
  assert.equal(visibleZones([zone], candles, 15, []).length, 0);
});
