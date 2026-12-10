import { atr, closedCandles } from "./candles";
import { equalClusters, markHits, rawSwingsForClusters } from "./liquidity";
import { buildObFvgBos, type ObFvgBox } from "./ob-fvg-bos";
import { detectSwings } from "./structure";
import { tradingDayId } from "./time";
import type { Candle, LiquidityLevel } from "./types";

const NEAR = 200;
const EACH = 6;

function dayKey(time: number) {
  return tradingDayId(time);
}

function weekKey(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const stamp = new Date(Date.UTC(year, month - 1, date));
  const weekday = stamp.getUTCDay() || 7;
  stamp.setUTCDate(stamp.getUTCDate() - weekday + 1);
  return stamp.toISOString().slice(0, 10);
}

function note(day: string) {
  return day.length > 7 ? day.slice(5) : day;
}

function level(
  id: string,
  price: number,
  kind: LiquidityLevel["kind"],
  side: "buy" | "sell",
  formedAt: number,
  day: string,
): LiquidityLevel {
  return { id, price, kind, side, formedAt, hit: false, note: note(day) };
}

function completedPeriod(candles: Candle[], keyOf: (day: string) => string, kindHigh: LiquidityLevel["kind"], kindLow: LiquidityLevel["kind"], name: string) {
  const groups = new Map<string, Candle[]>();
  for (const candle of candles) {
    const key = keyOf(dayKey(candle.time));
    const rows = groups.get(key) ?? [];
    rows.push(candle);
    groups.set(key, rows);
  }
  const keys = [...groups.keys()].sort();
  if (keys.length < 2) return [];
  const key = keys[keys.length - 2];
  const rows = groups.get(key) ?? [];
  if (!rows.length) return [];
  const formedAt = rows[rows.length - 1].time;
  return [
    level(`${name}-high-${key}`, Math.max(...rows.map((row) => row.high)), kindHigh, "buy", formedAt, key),
    level(`${name}-low-${key}`, Math.min(...rows.map((row) => row.low)), kindLow, "sell", formedAt, key),
  ];
}

function swings(candles: Candle[], prefix: string, highKind: LiquidityLevel["kind"], lowKind: LiquidityLevel["kind"]) {
  return detectSwings(candles, 3).map((swing) =>
    level(
      `${prefix}-${swing.kind}-${swing.time}`,
      swing.price,
      swing.kind === "high" ? highKind : lowKind,
      swing.kind === "high" ? "buy" : "sell",
      swing.time,
      dayKey(swing.time),
    ),
  );
}

function equals(candles: Candle[], prefix: string, tag: string) {
  const volatility = Math.max(atr(candles) * 0.12, 1.5);
  return equalClusters(rawSwingsForClusters(candles, 3), volatility).map((cluster) => {
    const row = level(
      `${prefix}-eq-${cluster.kind}-${cluster.formedAt}`,
      cluster.price,
      cluster.kind === "high" ? "eqHigh" : "eqLow",
      cluster.kind === "high" ? "buy" : "sell",
      cluster.formedAt,
      dayKey(cluster.formedAt),
    );
    if (tag && row.note) row.note = `${row.note} ${tag}`;
    return row;
  });
}

function seriesStamp(candles: Candle[]) {
  const last = candles[candles.length - 1];
  return `${candles.length}:${last?.time ?? 0}:${last?.high ?? 0}:${last?.low ?? 0}`;
}

let liquidityCache: { stamp: string; levels: LiquidityLevel[] } | null = null;
let zoneCache: { stamp: string; boxes: ObFvgBox[] } | null = null;

export function higherLiquidity(daily: Candle[], h4: Candle[], intraday: Candle[]): LiquidityLevel[] {
  const stamp = `${seriesStamp(daily)}|${seriesStamp(h4)}|${seriesStamp(intraday)}`;
  if (liquidityCache?.stamp === stamp) return liquidityCache.levels;
  const days = closedCandles(daily).filter((candle) => candle.closed);
  const fours = closedCandles(h4).filter((candle) => candle.closed);
  const levels = [
    ...swings(days, "day", "dailyHigh", "dailyLow"),
    ...equals(days, "day", ""),
    ...equals(fours, "h4", "4س"),
    ...completedPeriod(days, (day) => day, "dailyHigh", "dailyLow", "prev-day"),
    ...completedPeriod(days, weekKey, "weekHigh", "weekLow", "week"),
    ...completedPeriod(days, (day) => day.slice(0, 7), "monthHigh", "monthLow", "month"),
  ];
  markHits(levels, [days, fours, intraday]);
  liquidityCache = { stamp, levels };
  return levels;
}

function soften(color: string, alpha: number) {
  return color.replace(/rgba\(([^)]+?)\s*,\s*[\d.]+\)/, `rgba($1, ${alpha})`);
}

function titled(label: string | undefined, tag: string) {
  if (!label) return label;
  if (label.startsWith("أوردر بلوك شراء")) return `أوردر بلوك شراء ${tag}`;
  if (label.startsWith("أوردر بلوك بيع")) return `أوردر بلوك بيع ${tag}`;
  if (label.startsWith("فجوة شراء")) return `فجوة شراء ${tag}`;
  if (label.startsWith("فجوة بيع")) return `فجوة بيع ${tag}`;
  if (label.startsWith("فجوة معكوسة")) return `فجوة معكوسة ${tag}`;
  return label;
}

function distance(box: ObFvgBox, price: number) {
  const top = Math.max(box.high, box.low);
  const bottom = Math.min(box.high, box.low);
  if (price >= bottom && price <= top) return 0;
  return price > top ? price - top : bottom - price;
}

function present(candles: Candle[], price: number, chartEnd: number, tag: string) {
  if (candles.length < 40) return [];
  const model = buildObFvgBos(candles, { retain: 400 });
  const colored = model.boxes.filter((box) => box.open && box.fill !== "rgba(0,0,0,0)");
  const labeled = model.boxes.filter((box) => box.open && box.label);
  const boxes = labeled.map((box) => {
    const paint = box.fill === "rgba(0,0,0,0)" ? colored.find((item) => item.t1 === box.t1 && item.high === box.high && item.low === box.low) : box;
    return {
      ...box,
      t2: chartEnd,
      fill: soften(paint?.fill && paint.fill !== "rgba(0,0,0,0)" ? paint.fill : box.fill, 0.16),
      stroke: paint?.stroke ? soften(paint.stroke, 0.55) : box.stroke,
      label: titled(box.label, tag),
      open: true,
      labelEnd: true,
    };
  });
  return boxes
    .filter((box) => distance(box, price) <= NEAR)
    .sort((a, b) => distance(a, price) - distance(b, price))
    .slice(0, EACH);
}

export function higherZones(daily: Candle[], h4: Candle[], price: number, chartEnd: number): ObFvgBox[] {
  const stamp = `${seriesStamp(daily)}|${seriesStamp(h4)}|${price.toFixed(2)}|${chartEnd}`;
  if (zoneCache?.stamp === stamp) return zoneCache.boxes;
  const boxes = [...present(daily, price, chartEnd, "يومي"), ...present(h4, price, chartEnd, "4س")];
  zoneCache = { stamp, boxes };
  return boxes;
}
