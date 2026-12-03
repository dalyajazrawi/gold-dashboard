import { tradingDayStart } from "./time";
import type { Candle, Gap, Orb, Zone } from "./types";

/** A gap is consumed once a later candle trades into its price. */
export function visibleGaps(gaps: Gap[], candles: Candle[]): Gap[] {
  return gaps.filter((gap) => !candles.some((candle) => candle.time > gap.start && overlaps(candle.high, candle.low, gap.high, gap.low)));
}

/** Session boxes belong to the gold day that is open now. Older days are not drawn. */
export function visibleOrbs(orbs: Orb[], nowSec: number): Orb[] {
  const start = tradingDayStart(nowSec);
  return orbs.filter((orb) => orb.start >= start);
}

/**
 * Draw the nearest unmitigated strong and medium zones: three above price and three below.
 * Overlapping zones of the same side collapse into one. Zones that hold the open signal stay.
 */
export function visibleZones(zones: Zone[], candles: Candle[], price: number | null, pins: number[] = []): Zone[] {
  const ranked = zones.filter((zone) => !zone.id.includes("-reaction-"));
  const fresh = mergeZones(ranked.filter((zone) => !zoneMitigated(zone, candles)));
  const pinned = mergeZones(ranked.filter((zone) => pins.some((pin) => pin >= zone.low && pin <= zone.high)));
  if (price === null) return uniqueZones([...fresh.slice(0, 6), ...pinned]);
  const above = fresh
    .filter((zone) => zone.low > price)
    .sort((a, b) => a.low - b.low)
    .slice(0, 3);
  const below = fresh
    .filter((zone) => zone.high < price)
    .sort((a, b) => b.high - a.high)
    .slice(0, 3);
  const around = fresh.filter((zone) => zone.low <= price && zone.high >= price);
  return uniqueZones([...around, ...above, ...below, ...pinned]);
}

function overlaps(high: number, low: number, otherHigh: number, otherLow: number) {
  return high >= otherLow && low <= otherHigh;
}

function zoneMitigated(zone: Zone, candles: Candle[]) {
  const demand = zone.kind === "demand";
  let left = false;
  for (const candle of candles) {
    if (candle.time <= zone.start) continue;
    if (demand ? candle.close < zone.low : candle.close > zone.high) return true;
    if (demand ? candle.close > zone.high : candle.close < zone.low) left = true;
    if (left && overlaps(candle.high, candle.low, zone.high, zone.low)) return true;
  }
  return false;
}

function mergeZones(zones: Zone[]): Zone[] {
  const groups = new Map<string, Zone[]>();
  for (const zone of zones) {
    const key = zone.kind;
    groups.set(key, [...(groups.get(key) ?? []), zone]);
  }
  const merged: Zone[] = [];
  for (const rows of groups.values()) {
    const sorted = [...rows].sort((a, b) => a.low - b.low || a.start - b.start);
    for (const zone of sorted) {
      const last = merged[merged.length - 1];
      if (last && last.kind === zone.kind && zone.low <= last.high + 0.5) {
        last.high = Math.max(last.high, zone.high);
        last.low = Math.min(last.low, zone.low);
        last.start = Math.min(last.start, zone.start);
        last.end = Math.max(last.end, zone.end);
        continue;
      }
      merged.push({ ...zone });
    }
  }
  return merged;
}

function uniqueZones(zones: Zone[]) {
  const seen = new Set<string>();
  return zones.filter((zone) => {
    const key = `${zone.kind}|${zone.low}|${zone.high}|${zone.start}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
