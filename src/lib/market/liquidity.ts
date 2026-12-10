import { closedCandles } from "./candles";
import { detectSwings } from "./structure";
import type {
  Candle,
  DealingRange,
  JournalEntry,
  LiqBox,
  LiquidityLevel,
  PrevDay,
  SessionWindow,
  StructureResult,
  Swing,
  Trend,
  VwapPoint,
} from "./types";
import { tradingDayId } from "./time";

export type Cluster = {
  kind: "high" | "low";
  price: number;
  high: number;
  low: number;
  start: number;
  formedAt: number;
  indexes: number[];
};

export function equalClusters(swings: Swing[], tolerance: number): Cluster[] {
  const clusters: Cluster[] = [];
  const used = new Set<string>();
  const byKind = (kind: Swing["kind"]) => swings.filter((s) => s.kind === kind);
  for (const kind of ["high", "low"] as const) {
    const rows = byKind(kind);
    for (let i = 0; i < rows.length; i += 1) {
      const group = [rows[i]];
      for (let j = i + 1; j < rows.length; j += 1) {
        if (rows[j].index - rows[i].index < 3) continue;
        if (Math.abs(rows[j].price - rows[i].price) <= tolerance) group.push(rows[j]);
      }
      if (group.length < 2) continue;
      const key = group.map((s) => s.index).join("-");
      if (used.has(key)) continue;
      const subsetKey = `${kind}-${group[0].index}-${group[group.length - 1].index}`;
      if (used.has(subsetKey)) continue;
      used.add(subsetKey);
      const prices = group.map((s) => s.price);
      const high = Math.max(...prices);
      const low = Math.min(...prices);
      const later = group[group.length - 1];
      clusters.push({
        kind,
        price: kind === "high" ? high : low,
        high,
        low,
        start: group[0].time,
        formedAt: later.time,
        indexes: group.map((s) => s.index),
      });
    }
  }
  const ranked = clusters.sort((a, b) => b.formedAt - a.formedAt);
  const highs = ranked.filter((c) => c.kind === "high").slice(0, 6);
  const lows = ranked.filter((c) => c.kind === "low").slice(0, 6);
  return [...highs, ...lows];
}

function level(partial: Omit<LiquidityLevel, "hit">): LiquidityLevel {
  return { ...partial, hit: false };
}

export function buildLevels(input: {
  fine: Candle[];
  h4Structure: StructureResult;
  chartSwings: Swing[];
  atr: number;
  prev: PrevDay | null;
  nowSec: number;
  sessions: SessionWindow[];
}): LiquidityLevel[] {
  const levels: LiquidityLevel[] = [];
  if (input.prev) {
    levels.push(
      level({
        id: `pdh-${input.prev.date}`,
        price: input.prev.high,
        kind: "pdh",
        side: "buy",
        formedAt: input.prev.end,
      }),
      level({
        id: `pdl-${input.prev.date}`,
        price: input.prev.low,
        kind: "pdl",
        side: "sell",
        formedAt: input.prev.end,
      }),
    );
  }

  const today = tradingDayId(input.nowSec);
  for (const window of input.sessions) {
    if (window.end > input.nowSec) continue;
    if (tradingDayId(window.start) !== today && tradingDayId(window.start) !== input.prev?.date) continue;
    const rows = input.fine.filter((c) => c.time >= window.start && c.time < window.end);
    if (rows.length < 2) continue;
    if (rows[0].time - window.start > 10 * 60) continue;
    if (window.end - rows[rows.length - 1].time > 10 * 60) continue;
    const high = Math.max(...rows.map((c) => c.high));
    const low = Math.min(...rows.map((c) => c.low));
    const formedAt = rows[rows.length - 1].time;
    levels.push(
      level({
        id: `sh-${window.id}-${window.start}`,
        price: high,
        kind: "sessionHigh",
        side: "buy",
        formedAt,
        session: window.id,
      }),
      level({
        id: `sl-${window.id}-${window.start}`,
        price: low,
        kind: "sessionLow",
        side: "sell",
        formedAt,
        session: window.id,
      }),
    );
  }

  const h4Highs = input.h4Structure.swings.filter((s) => s.kind === "high").slice(-4);
  const h4Lows = input.h4Structure.swings.filter((s) => s.kind === "low").slice(-4);
  for (const swing of h4Highs) {
    levels.push(
      level({
        id: `h4h-${swing.time}`,
        price: swing.price,
        kind: "h4High",
        side: "buy",
        formedAt: swing.time,
      }),
    );
  }
  for (const swing of h4Lows) {
    levels.push(
      level({
        id: `h4l-${swing.time}`,
        price: swing.price,
        kind: "h4Low",
        side: "sell",
        formedAt: swing.time,
      }),
    );
  }

  const tolerance = Math.max(input.atr * 0.22, 1.2);
  for (const cluster of equalClusters(input.chartSwings, tolerance)) {
    levels.push(
      level({
        id: `eq-${cluster.kind}-${cluster.formedAt}`,
        price: cluster.price,
        kind: cluster.kind === "high" ? "eqHigh" : "eqLow",
        side: cluster.kind === "high" ? "buy" : "sell",
        formedAt: cluster.formedAt,
      }),
    );
  }

  return levels.filter((item) => Number.isFinite(item.price));
}

export function markHits(levels: LiquidityLevel[], series: Candle[][]) {
  for (const item of levels) {
    let best: number | null = null;
    for (const candles of series) {
      for (const candle of candles) {
        if (!candle.closed || candle.time <= item.formedAt) continue;
        const touched = item.side === "buy" ? candle.high >= item.price : candle.low <= item.price;
        if (!touched) continue;
        if (best === null || candle.time < best) best = candle.time;
        break;
      }
    }
    if (best !== null) {
      item.hit = true;
      item.hitAt = best;
    }
  }
}

const LEVEL_RANK: Record<LiquidityLevel["kind"], number> = {
  pdh: 0,
  pdl: 0,
  sessionHigh: 1,
  sessionLow: 1,
  eqHigh: 2,
  eqLow: 2,
  h4High: 3,
  h4Low: 3,
  swingHigh: 4,
  swingLow: 4,
  dailyHigh: 3,
  dailyLow: 3,
  weekHigh: 1,
  weekLow: 1,
  monthHigh: 1,
  monthLow: 1,
  round: 8,
};

function uniquePrices(levels: LiquidityLevel[], tolerance = 0.3) {
  const sorted = [...levels].sort((a, b) => LEVEL_RANK[a.kind] - LEVEL_RANK[b.kind]);
  const kept: LiquidityLevel[] = [];
  for (const level of sorted) {
    if (kept.some((item) => item.side === level.side && Math.abs(item.price - level.price) <= tolerance)) continue;
    kept.push(level);
  }
  return kept;
}

function nearestUnhit(levels: LiquidityLevel[], side: "buy" | "sell", price: number, count: number) {
  return uniquePrices(levels)
    .filter((item) => !item.hit && item.side === side && Math.abs(item.price - price) > 0.2)
    .filter((item) => (side === "buy" ? item.price > price : item.price < price))
    .sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))
    .slice(0, count);
}

export function projectPath(levels: LiquidityLevel[], trend: Trend, price: number) {
  const above = nearestUnhit(levels, "buy", price, 3);
  const below = nearestUnhit(levels, "sell", price, 3);
  if (trend === "up") return { path: above, mode: "with" as const };
  if (trend === "down") return { path: below, mode: "with" as const };
  const both = [...below.slice(0, 1), ...above.slice(0, 1)];
  return { path: both, mode: "flat" as const };
}

export function pickNearest(levels: LiquidityLevel[], trend: Trend, price: number): LiquidityLevel | null {
  const { path } = projectPath(levels, trend, price);
  if (path[0]) return path[0];
  const either = [...nearestUnhit(levels, "buy", price, 1), ...nearestUnhit(levels, "sell", price, 1)].sort(
    (a, b) => Math.abs(a.price - price) - Math.abs(b.price - price),
  );
  return either[0] ?? null;
}

/**
 * Chart drawing only. The full level list used for targets is left as it is.
 * One unswept level above the price and one below. The newest sweep is returned
 * so the chart can mark it without keeping every old line.
 */
/**
 * Levels the chart may show. The list passed into signals is not modified.
 * Adds confirmed swing highs and lows, and the running high and low of a session
 * that is still open, from closed candles only.
 */
export function displayLiquidityCandidates(input: {
  levels: LiquidityLevel[];
  candles: Candle[];
  swings: Swing[];
  sessions: SessionWindow[];
  nowSec: number;
}): LiquidityLevel[] {
  const closed = closedCandles(input.candles).filter((candle) => candle.closed);
  const extras: LiquidityLevel[] = [];
  for (const swing of input.swings) {
    extras.push({
      id: `swing-${swing.kind}-${swing.time}`,
      price: swing.price,
      kind: swing.kind === "high" ? "swingHigh" : "swingLow",
      side: swing.kind === "high" ? "buy" : "sell",
      formedAt: swing.time,
      hit: false,
    });
  }
  for (const window of input.sessions) {
    if (window.start > input.nowSec || window.end <= input.nowSec) continue;
    const rows = closed.filter((candle) => candle.time >= window.start && candle.time <= input.nowSec);
    if (rows.length < 2) continue;
    const formedAt = rows[rows.length - 1].time;
    extras.push(
      {
        id: `sh-live-${window.id}-${window.start}`,
        price: Math.max(...rows.map((candle) => candle.high)),
        kind: "sessionHigh",
        side: "buy",
        formedAt,
        session: window.id,
        hit: false,
      },
      {
        id: `sl-live-${window.id}-${window.start}`,
        price: Math.min(...rows.map((candle) => candle.low)),
        kind: "sessionLow",
        side: "sell",
        formedAt,
        session: window.id,
        hit: false,
      },
    );
  }
  markHits(extras, [closed]);
  return [...input.levels, ...extras];
}

function roundLevel(price: number, side: "buy" | "sell"): LiquidityLevel {
  return { id: `round-${side}-${price}`, price, kind: "round", side, formedAt: 0, hit: false };
}

export function chartLiquidity(levels: LiquidityLevel[], price: number) {
  const pick = (source: LiquidityLevel[]) => {
    const open = uniquePrices(source).filter((item) => !item.hit);
    const above = open.filter((item) => item.price > price + 0.05).sort((a, b) => a.price - b.price)[0] ?? null;
    const below = open.filter((item) => item.price < price - 0.05).sort((a, b) => b.price - a.price)[0] ?? null;
    return { above, below };
  };
  const real = pick(levels.filter((item) => item.kind !== "round"));
  const aboveDist = real.above ? real.above.price - price : Number.POSITIVE_INFINITY;
  const belowDist = real.below ? price - real.below.price : Number.POSITIVE_INFINITY;
  const extras: LiquidityLevel[] = [];
  if (aboveDist > 15) {
    const round = Math.ceil((price + 0.01) / 10) * 10;
    if (round - price > 0.2 && round - price < aboveDist) extras.push(roundLevel(round, "buy"));
  }
  if (belowDist > 15) {
    const round = Math.floor((price - 0.01) / 10) * 10;
    if (price - round > 0.2 && price - round < belowDist) extras.push(roundLevel(round, "sell"));
  }
  const chosen = pick([...levels, ...extras]);
  const swept = [...levels].filter((item) => item.hit && item.hitAt !== undefined).sort((a, b) => (b.hitAt ?? 0) - (a.hitAt ?? 0))[0] ?? null;
  return { above: chosen.above, below: chosen.below, swept };
}

export function displayLevels(levels: LiquidityLevel[], trend: Trend, price: number, dayStart: number) {
  const above = nearestUnhit(levels, "buy", price, 3);
  const below = nearestUnhit(levels, "sell", price, 3);
  const anchors = levels.filter((item) => item.kind === "pdh" || item.kind === "pdl");
  const hitToday = levels.filter((item) => item.hit && item.hitAt !== undefined && item.hitAt >= dayStart);
  const chart = uniquePrices(dedupe([...above, ...below, ...anchors.filter((item) => !item.hit)])).slice(0, 8);
  const table = uniquePrices(dedupe([...chart, ...anchors, ...hitToday])).sort((a, b) => b.price - a.price);
  return { chart, table };
}

function dedupe(levels: LiquidityLevel[]) {
  const map = new Map<string, LiquidityLevel>();
  for (const item of levels) map.set(item.id, item);
  return [...map.values()];
}

export function sessionVwap(candles: Candle[]): { points: VwapPoint[]; mode: "volume" | "equal" } {
  const usable = candles.filter((c) => c.volume > 0).length;
  const mode = candles.length > 0 && usable / candles.length >= 0.6 ? "volume" : "equal";
  const points: VwapPoint[] = [];
  let day = "";
  let pv = 0;
  let volume = 0;
  for (const candle of candles) {
    const nextDay = tradingDayId(candle.time);
    if (nextDay !== day) {
      day = nextDay;
      pv = 0;
      volume = 0;
    }
    const vol = mode === "volume" ? candle.volume : 1;
    const typical = (candle.high + candle.low + candle.close) / 3;
    pv += typical * vol;
    volume += vol;
    if (volume > 0) points.push({ time: candle.time, value: pv / volume });
  }
  return { points, mode };
}

export function dealingRange(candles: Candle[], structure: StructureResult): DealingRange | null {
  const highSwing = [...structure.swings].reverse().find((s) => s.kind === "high");
  const lowSwing = [...structure.swings].reverse().find((s) => s.kind === "low");
  let high = highSwing?.price ?? NaN;
  let low = lowSwing?.price ?? NaN;
  let start = Math.min(highSwing?.time ?? Number.POSITIVE_INFINITY, lowSwing?.time ?? Number.POSITIVE_INFINITY);
  if (highSwing && lowSwing) {
    const slice = candles.filter((candle) => candle.time >= start);
    if (slice.length) {
      high = Math.max(high, ...slice.map((candle) => candle.high));
      low = Math.min(low, ...slice.map((candle) => candle.low));
    }
  }
  if (!(high > low)) {
    const slice = closedCandles(candles).slice(-80);
    if (slice.length < 5) return null;
    high = Math.max(...slice.map((c) => c.high));
    low = Math.min(...slice.map((c) => c.low));
    start = slice[0].time;
  }
  if (!(high > low) || !Number.isFinite(high) || !Number.isFinite(low)) return null;
  const span = high - low;
  return {
    high,
    low,
    eq: low + span * 0.5,
    premium: low + span * 0.75,
    discount: low + span * 0.25,
    start,
  };
}

export function buildBoxes(candles: Candle[], volatility: number, clusters: Cluster[]): LiqBox[] {
  const closed = closedCandles(candles);
  const boxes: LiqBox[] = [];
  const covered: Array<[number, number]> = [];
  let end = closed.length - 1;
  while (end >= 16 && boxes.length < 2) {
    let placed = false;
    for (let len = 18; len >= 10; len -= 1) {
      const start = end - len + 1;
      if (start < 0) continue;
      if (covered.some(([a, b]) => start <= b && end >= a)) continue;
      let hi = -Infinity;
      let lo = Infinity;
      for (let i = start; i <= end; i += 1) {
        hi = Math.max(hi, closed[i].high);
        lo = Math.min(lo, closed[i].low);
      }
      if (!(hi > lo) || hi - lo > Math.max(volatility * 1.35, 0.8)) continue;
      let status: LiqBox["status"] = "active";
      let eventTime: number | undefined;
      let boxEnd = candles[candles.length - 1]?.time ?? closed[end].time;
      for (let i = end + 1; i < candles.length; i += 1) {
        const bar = candles[i];
        if (!bar.closed) break;
        if (bar.close > hi) {
          status = "breakout";
          eventTime = bar.time;
          boxEnd = bar.time;
          break;
        }
        if (bar.close < lo) {
          status = "breakdown";
          eventTime = bar.time;
          boxEnd = bar.time;
          break;
        }
      }
      boxes.push({
        id: `range-${closed[start].time}`,
        start: closed[start].time,
        end: boxEnd,
        high: hi,
        low: lo,
        status,
        eventTime,
        reason: "range",
      });
      covered.push([start, end]);
      placed = true;
      break;
    }
    end -= placed ? 8 : 4;
  }

  const pad = Math.max(volatility * 0.05, 0.3);
  for (const kind of ["high", "low"] as const) {
    const cluster = clusters
      .filter((item) => item.kind === kind)
      .sort((a, b) => b.formedAt - a.formedAt)[0];
    if (!cluster || cluster.high - cluster.low < 0.3) continue;
    const hi = cluster.high + pad;
    const lo = cluster.low - pad;
    let status: LiqBox["status"] = "active";
    let eventTime: number | undefined;
    let boxEnd = candles[candles.length - 1]?.time ?? cluster.formedAt;
    for (const bar of candles) {
      if (bar.time <= cluster.formedAt || !bar.closed) continue;
      if (bar.close > hi) {
        status = "breakout";
        eventTime = bar.time;
        boxEnd = bar.time;
        break;
      }
      if (bar.close < lo) {
        status = "breakdown";
        eventTime = bar.time;
        boxEnd = bar.time;
        break;
      }
    }
    boxes.push({
      id: `eqbox-${kind}-${cluster.formedAt}`,
      start: cluster.start,
      end: boxEnd,
      high: hi,
      low: lo,
      status,
      eventTime,
      reason: kind === "high" ? "equalHighs" : "equalLows",
    });
  }
  return boxes;
}

export function rawSwingsForClusters(candles: Candle[], pivot: number): Swing[] {
  return detectSwings(closedCandles(candles), pivot);
}

export function buildJournal(input: {
  events: StructureResult["events"];
  levels: LiquidityLevel[];
  boxes: LiqBox[];
  dayStart: number;
}): { entries: JournalEntry[]; trendChanges: number; targetsHit: number } {
  const entries: JournalEntry[] = [];
  let trend: Trend = "flat";
  for (const event of input.events) {
    const changed = trend !== event.direction;
    trend = event.direction;
    if (!changed || event.time < input.dayStart) continue;
    entries.push({ time: event.time, kind: "trend", direction: event.direction, price: event.level });
  }
  for (const item of input.levels) {
    if (!item.hit || item.hitAt === undefined || item.hitAt < input.dayStart) continue;
    entries.push({
      time: item.hitAt,
      kind: "target",
      direction: item.side === "buy" ? "up" : "down",
      price: item.price,
      levelKind: item.kind,
      session: item.session,
    });
  }
  for (const box of input.boxes) {
    if (!box.eventTime || box.eventTime < input.dayStart || box.status === "active") continue;
    entries.push({
      time: box.eventTime,
      kind: "break",
      direction: box.status === "breakout" ? "up" : "down",
      price: box.status === "breakout" ? box.high : box.low,
    });
  }
  entries.sort((a, b) => a.time - b.time);
  return {
    entries,
    trendChanges: entries.filter((e) => e.kind === "trend").length,
    targetsHit: entries.filter((e) => e.kind === "target").length,
  };
}

