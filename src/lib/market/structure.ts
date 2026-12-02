import { atr, closedCandles } from "./candles";
import type { Candle, StructureEvent, StructureResult, Swing, Trend } from "./types";

export function detectSwings(candles: Candle[], pivot: number): Swing[] {
  const swings: Swing[] = [];
  for (let i = pivot; i < candles.length - pivot; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= pivot; j += 1) {
      if (!(candles[i].high > candles[i - j].high && candles[i].high >= candles[i + j].high)) isHigh = false;
      if (!(candles[i].low < candles[i - j].low && candles[i].low <= candles[i + j].low)) isLow = false;
    }
    if (isHigh === isLow) continue;
    swings.push({
      index: i,
      time: candles[i].time,
      price: isHigh ? candles[i].high : candles[i].low,
      kind: isHigh ? "high" : "low",
      broken: false,
    });
  }
  return swings;
}

export function filterSwings(swings: Swing[], minLeg: number): Swing[] {
  const out: Swing[] = [];
  for (const swing of swings) {
    const prev = out[out.length - 1];
    if (!prev) {
      out.push({ ...swing });
      continue;
    }
    if (prev.kind === swing.kind) {
      const moreExtreme =
        (swing.kind === "high" && swing.price >= prev.price) ||
        (swing.kind === "low" && swing.price <= prev.price);
      if (moreExtreme) out[out.length - 1] = { ...swing };
      continue;
    }
    if (Math.abs(swing.price - prev.price) < minLeg) continue;
    out.push({ ...swing });
  }
  return out;
}

/**
 * Break of structure is a close through the latest opposite swing.
 * The first break, and any break with the current trend, is BOS.
 * A break against the current trend is CHoCH and flips the trend.
 * The forming candle is ignored so a live wick cannot print a break.
 */
export function readStructure(candles: Candle[], pivot: number, minLeg?: number): StructureResult {
  const closed = closedCandles(candles);
  const volatility = atr(closed);
  const leg = minLeg ?? Math.max(volatility * 0.55, 0.4);
  const swings = filterSwings(detectSwings(closed, pivot), leg);
  const byConfirm = new Map<number, Swing[]>();
  for (const swing of swings) {
    const at = swing.index + pivot;
    const list = byConfirm.get(at) ?? [];
    list.push(swing);
    byConfirm.set(at, list);
  }

  let trend: Trend = "flat";
  let activeHigh: Swing | null = null;
  let activeLow: Swing | null = null;
  const events: StructureEvent[] = [];

  for (let i = 0; i < closed.length; i += 1) {
    for (const swing of byConfirm.get(i) ?? []) {
      if (swing.kind === "high") {
        if (!activeHigh || swing.index > activeHigh.index) activeHigh = swing;
      } else if (!activeLow || swing.index > activeLow.index) activeLow = swing;
    }
    const candle = closed[i];
    const brokeHigh = Boolean(activeHigh && !activeHigh.broken && candle.close > activeHigh.price);
    const brokeLow = Boolean(activeLow && !activeLow.broken && candle.close < activeLow.price);
    let side: "up" | "down" | null = null;
    if (brokeHigh && brokeLow) {
      if (trend === "up") side = "down";
      else if (trend === "down") side = "up";
      else {
        const upDist = Math.abs(candle.close - activeHigh!.price);
        const downDist = Math.abs(candle.close - activeLow!.price);
        side = upDist <= downDist ? "up" : "down";
      }
    } else if (brokeHigh) side = "up";
    else if (brokeLow) side = "down";

    if (side === "up" && activeHigh) {
      events.push({
        index: i,
        time: candle.time,
        kind: trend === "down" ? "CHoCH" : "BOS",
        direction: "up",
        level: activeHigh.price,
      });
      activeHigh.broken = true;
      trend = "up";
    } else if (side === "down" && activeLow) {
      events.push({
        index: i,
        time: candle.time,
        kind: trend === "up" ? "CHoCH" : "BOS",
        direction: "down",
        level: activeLow.price,
      });
      activeLow.broken = true;
      trend = "down";
    }
  }

  const protectedLow = [...swings].reverse().find((s) => s.kind === "low" && !s.broken)?.price ?? null;
  const protectedHigh = [...swings].reverse().find((s) => s.kind === "high" && !s.broken)?.price ?? null;

  return { trend, swings, events, protectedHigh, protectedLow, atr: volatility, pivot };
}
