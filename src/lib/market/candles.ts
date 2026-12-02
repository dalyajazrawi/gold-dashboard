import type { Candle, DayStats, PrevDay, Timeframe } from "./types";
import { tradingDayId, tradingDayStart } from "./time";

/** The 17:00 New York break means the first print can be up to an hour after the roll. */
const OPEN_TOLERANCE = 90 * 60;

export function validCandle(c: Candle): boolean {
  return [c.open, c.high, c.low, c.close, c.time].every((n) => Number.isFinite(n)) && c.high >= c.low;
}

export function closedCandles(candles: Candle[]): Candle[] {
  const last = candles[candles.length - 1];
  if (last && !last.closed) return candles.slice(0, -1);
  return candles;
}

export function atr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i];
    const prev = candles[i - 1].close;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev)));
  }
  const n = Math.min(period, trs.length);
  let value = trs.slice(0, n).reduce((sum, tr) => sum + tr, 0) / n;
  for (let i = n; i < trs.length; i += 1) value = (value * (period - 1) + trs[i]) / period;
  return value;
}

export function pivotFor(tf: Timeframe): number {
  if (tf === "1H" || tf === "4H") return 2;
  return 3;
}

export function dayStats(candles: Candle[], nowSec: number): DayStats {
  const date = tradingDayId(nowSec);
  const rows = candles.filter((c) => tradingDayId(c.time) === date);
  if (!rows.length) {
    return { date, open: null, high: null, low: null, last: null, change: null, changePct: null };
  }
  const dayStart = tradingDayStart(rows[0].time);
  const openIsReal = rows[0].time - dayStart <= OPEN_TOLERANCE;
  const open = openIsReal ? rows[0].open : null;
  const high = openIsReal ? Math.max(...rows.map((c) => c.high)) : null;
  const low = openIsReal ? Math.min(...rows.map((c) => c.low)) : null;
  const last = rows[rows.length - 1].close;
  const change = open === null ? null : last - open;
  const changePct = change === null || open === null || open === 0 ? null : (change / open) * 100;
  return {
    date,
    open,
    high,
    low,
    last,
    change,
    changePct,
  };
}

export function previousDay(candles: Candle[], today: string): PrevDay | null {
  const dates = [...new Set(candles.map((c) => tradingDayId(c.time)))].filter((d) => d < today).sort();
  const date = dates[dates.length - 1];
  if (!date) return null;
  const rows = candles.filter((c) => tradingDayId(c.time) === date);
  if (!rows.length) return null;
  const dayStart = tradingDayStart(rows[0].time);
  const coversStart = rows[0].time - dayStart <= OPEN_TOLERANCE;
  const coversEnd = rows[rows.length - 1].time >= dayStart + 23 * 60 * 60;
  if (!coversStart || !coversEnd) return null;
  return {
    date,
    high: Math.max(...rows.map((c) => c.high)),
    low: Math.min(...rows.map((c) => c.low)),
    close: rows[rows.length - 1].close,
    end: rows[rows.length - 1].time,
  };
}

export function latestCandle(series: Candle[][]): Candle | null {
  let best: Candle | null = null;
  for (const candles of series) {
    const last = candles[candles.length - 1];
    if (last && (!best || last.time >= best.time)) best = last;
  }
  return best;
}

export function resampleUtcDays(candles: Candle[]): Candle[] {
  const groups = new Map<string, Candle>();
  for (const c of candles) {
    if (!validCandle(c)) continue;
    const key = tradingDayId(c.time);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { ...c, time: tradingDayStart(c.time), closed: true });
      continue;
    }
    existing.high = Math.max(existing.high, c.high);
    existing.low = Math.min(existing.low, c.low);
    existing.close = c.close;
    existing.volume += c.volume;
    existing.closed = existing.closed && c.closed;
  }
  return [...groups.values()].sort((a, b) => a.time - b.time);
}

export function dedupeCandles(candles: Candle[]): Candle[] {
  const map = new Map<number, Candle>();
  for (const c of candles) {
    if (!validCandle(c)) continue;
    const prev = map.get(c.time);
    if (!prev || (c.closed && !prev.closed)) map.set(c.time, c);
  }
  return [...map.values()].sort((a, b) => a.time - b.time);
}
