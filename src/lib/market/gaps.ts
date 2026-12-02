import { closedCandles } from "./candles";
import type { Candle, Gap, StructureEvent, StructureResult, Zone } from "./types";

type RawGap = {
  direction: "up" | "down";
  index: number;
  time: number;
  high: number;
  low: number;
};

function midpoint(high: number, low: number) {
  return (high + low) / 2;
}

export function rawGaps(candles: Candle[], minGap: number): RawGap[] {
  const gaps: RawGap[] = [];
  for (let i = 2; i < candles.length; i += 1) {
    const left = candles[i - 2];
    const right = candles[i];
    if (right.low - left.high >= minGap) {
      gaps.push({ direction: "up", index: i, time: left.time, high: right.low, low: left.high });
    } else if (left.low - right.high >= minGap) {
      gaps.push({ direction: "down", index: i, time: left.time, high: left.low, low: right.high });
    }
  }
  return gaps;
}

function distanceToPrice(high: number, low: number, price: number) {
  if (price >= low && price <= high) return 0;
  return Math.min(Math.abs(price - low), Math.abs(price - high));
}

export function buildGaps(candles: Candle[], volatility: number, price: number): Gap[] {
  const closed = closedCandles(candles);
  if (closed.length < 3) return [];
  const minGap = Math.max(volatility * 0.08, 0.3);
  const found = rawGaps(closed, minGap);
  const endTime = candles[candles.length - 1]?.time ?? closed[closed.length - 1].time;
  const open: Gap[] = [];
  const inverted: Gap[] = [];

  for (const gap of found) {
    let state: "open" | "filled" | "inverted" = "open";
    let inverseAt = -1;
    for (let i = gap.index + 1; i < closed.length; i += 1) {
      const bar = closed[i];
      if (gap.direction === "up") {
        if (bar.close < gap.low) {
          state = "inverted";
          inverseAt = i;
          break;
        }
        if (bar.low <= gap.low) {
          state = "filled";
          break;
        }
      } else if (bar.close > gap.high) {
        state = "inverted";
        inverseAt = i;
        break;
      } else if (bar.high >= gap.high) {
        state = "filled";
        break;
      }
    }
    if (state === "open") {
      open.push({
        id: `fvg-${gap.time}-${gap.direction}`,
        kind: "FVG",
        direction: gap.direction,
        start: gap.time,
        end: endTime,
        high: gap.high,
        low: gap.low,
        ce: midpoint(gap.high, gap.low),
      });
    } else if (state === "inverted" && inverseAt >= 0) {
      let dead = false;
      for (let i = inverseAt + 1; i < closed.length; i += 1) {
        const bar = closed[i];
        if (gap.direction === "up" && bar.close > gap.high) dead = true;
        if (gap.direction === "down" && bar.close < gap.low) dead = true;
        if (dead) break;
      }
      if (!dead) {
        inverted.push({
          id: `ifvg-${closed[inverseAt].time}-${gap.direction}`,
          kind: "IFVG",
          direction: gap.direction === "up" ? "down" : "up",
          start: closed[inverseAt].time,
          end: endTime,
          high: gap.high,
          low: gap.low,
          ce: midpoint(gap.high, gap.low),
        });
      }
    }
  }

  const bprs: Gap[] = [];
  for (let i = 0; i < found.length; i += 1) {
    for (let j = i + 1; j < found.length; j += 1) {
      const a = found[i];
      const b = found[j];
      if (a.direction === b.direction) continue;
      if (b.index - a.index > 40) continue;
      const low = Math.max(a.low, b.low);
      const high = Math.min(a.high, b.high);
      if (high - low < minGap * 0.5) continue;
      bprs.push({
        id: `bpr-${a.time}-${b.time}`,
        kind: "BPR",
        direction: b.direction,
        start: b.time,
        end: endTime,
        high,
        low,
        ce: midpoint(high, low),
      });
    }
  }

  const take = (items: Gap[], count: number) =>
    [...items]
      .sort((a, b) => distanceToPrice(a.high, a.low, price) - distanceToPrice(b.high, b.low, price))
      .slice(0, count);

  return [...take(open, 6), ...take(inverted, 4), ...take(bprs, 3)];
}

export function buildZones(candles: Candle[], structure: StructureResult): Zone[] {
  const closed = closedCandles(candles);
  if (!closed.length) return [];
  const endTime = candles[candles.length - 1].time;
  const volatility = Math.max(structure.atr, 0.4);
  const zones: Zone[] = [];
  const events = structure.events.slice(-12);

  for (const event of events) {
    const wantBear = event.direction === "up";
    let found = -1;
    for (let i = event.index - 1; i >= Math.max(0, event.index - 30); i -= 1) {
      const candle = closed[i];
      const bearish = candle.close < candle.open;
      const bullish = candle.close > candle.open;
      if (wantBear && bearish && candle.high - candle.low >= volatility * 0.05) {
        found = i;
        break;
      }
      if (!wantBear && bullish && candle.high - candle.low >= volatility * 0.05) {
        found = i;
        break;
      }
    }
    if (found < 0) continue;
    const candle = closed[found];
    let invalidated = false;
    for (let i = event.index + 1; i < closed.length; i += 1) {
      if (event.direction === "up" && closed[i].close < candle.low) invalidated = true;
      if (event.direction === "down" && closed[i].close > candle.high) invalidated = true;
      if (invalidated) break;
    }
    if (invalidated) continue;
    zones.push({
      id: `ob-${event.time}-${event.direction}`,
      kind: event.direction === "up" ? "demand" : "supply",
      start: candle.time,
      end: endTime,
      high: candle.high,
      low: candle.low,
    });
  }

  const pad = Math.max(volatility * 0.15, 0.4);
  const unbroken = structure.swings.filter((s) => !s.broken);
  const highs = unbroken.filter((s) => s.kind === "high").slice(-3);
  const lows = unbroken.filter((s) => s.kind === "low").slice(-3);
  for (const swing of highs) {
    zones.push({
      id: `rev-${swing.time}-high`,
      kind: "reversal",
      start: swing.time,
      end: endTime,
      high: swing.price,
      low: swing.price - pad,
    });
  }
  for (const swing of lows) {
    zones.push({
      id: `rev-${swing.time}-low`,
      kind: "reversal",
      start: swing.time,
      end: endTime,
      high: swing.price + pad,
      low: swing.price,
    });
  }

  const supplyDemand = zones.filter((z) => z.kind !== "reversal").slice(-6);
  const reversal = zones.filter((z) => z.kind === "reversal");
  return [...supplyDemand, ...reversal];
}

export function lastTrendChange(events: StructureEvent[]): StructureEvent | null {
  let trend: "up" | "down" | "flat" = "flat";
  let last: StructureEvent | null = null;
  for (const event of events) {
    if (trend !== event.direction) last = event;
    trend = event.direction;
  }
  return last;
}
