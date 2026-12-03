import { atr } from "./candles";
import { detectSwings } from "./structure";
import { windowsAround } from "./time";
import type { Candle, SessionId, SignalTarget, Swing, Zone } from "./types";

/**
 * Fixed rules for the zone cycle. They are not fitted to a past day.
 *
 * Swings use a 2-bar fractal on 15m (strong) and 5m (medium).
 * Two swings within max(0.22×ATR, $0.80) are equal highs or lows (15m strong, 5m reaction).
 * An order block is the last opposite candle before a close that travels at least 1×ATR within 3 bars.
 * A fair value gap is a 3-candle gap of at least max(0.08×ATR, $0.30). A close through it turns it into an IFVG.
 * Confirmation is the first 1-minute candle, within 30 minutes, that closes through the last 1-minute fractal
 * of the move into the sweep (or, if that fractal does not exist, the first fractal after the wick) and
 * closes in the trade direction. That close is the entry. A fractal is known once the next 1-minute bar has closed.
 * The stop sits beyond the sweep wick by clamp(0.5×ATR, $2.50, $3.50). A stop farther than $4 cancels the setup.
 * Targets walk the opposing zones: the nearest one at least $3 away, then the next at least the wider of $3 and 1R.
 * The entry is at the zone when the close is inside it or within max($1, 0.5×ATR). A buy closer to supply than
 * to the swept demand is rejected, and a sell closer to demand than to the swept supply is rejected.
 * A sideways box is 12 closed 5-minute bars no taller than 1.5×ATR. A wick through one side that closes back
 * inside, then a 1-minute close through the other side, is the consolidation entry.
 */
export const ENTRY = {
  pivot: 2,
  equalAtr: 0.22,
  equalMin: 0.8,
  impulseAtr: 1,
  gapAtr: 0.08,
  gapMin: 0.3,
  confirmMinutes: 30,
  /** How far back the 1-minute swing of the move into the sweep may sit. */
  legMinutes: 30,
  stopAtr: 0.5,
  stopMin: 2.5,
  stopMax: 3.5,
  maxRisk: 4,
  atZone: 1,
  rangeBars: 12,
  rangeAtr: 1.5,
  minTarget: 3,
} as const;

export type EntryTrigger = "sweep" | "ob" | "fvg" | "consolidation";

export type EntrySetup = {
  direction: "buy" | "sell";
  trigger: EntryTrigger;
  time: number;
  entry: number;
  stop: number;
  wick: number;
  targets: SignalTarget[];
  session: SessionId;
};

type LiqZone = {
  id: string;
  side: "buy" | "sell";
  kind: "swing" | "equal" | "ob" | "fvg";
  rank: "strong" | "medium" | "reaction";
  time: number;
  ready: number;
  high: number;
  low: number;
  edge: number;
  invalidAt?: number;
};

function money(value: number) {
  return Math.round(value * 100) / 100;
}

function resample(candles: Candle[], seconds: number): Candle[] {
  const buckets = new Map<number, Candle>();
  for (const candle of candles) {
    if (!candle.closed) continue;
    const key = Math.floor(candle.time / seconds) * seconds;
    const row = buckets.get(key);
    if (!row) buckets.set(key, { ...candle, time: key, closed: true });
    else {
      row.high = Math.max(row.high, candle.high);
      row.low = Math.min(row.low, candle.low);
      row.close = candle.close;
      row.volume += candle.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

function sessionAt(time: number): SessionId {
  const windows = windowsAround(time, 2, 1)
    .filter((window) => time >= window.start && time < window.end)
    .sort((a, b) => b.start - a.start);
  return windows[0]?.id ?? "usMorning";
}

function buffer(volatility: number) {
  return Math.min(ENTRY.stopMax, Math.max(ENTRY.stopMin, volatility * ENTRY.stopAtr));
}

function stopBeyond(direction: "buy" | "sell", wick: number, volatility: number) {
  const pad = buffer(volatility);
  return money(direction === "buy" ? wick - pad : wick + pad);
}

function band(low: number, high: number) {
  if (high - low >= ENTRY.atZone) return { low, high };
  const mid = (high + low) / 2;
  return { low: mid - ENTRY.atZone / 2, high: mid + ENTRY.atZone / 2 };
}

function swingsOf(candles: Candle[], pivot: number, rank: LiqZone["rank"], seconds: number): LiqZone[] {
  const zones: LiqZone[] = [];
  const swings = detectSwings(candles, pivot);
  for (const swing of swings) {
    const candle = candles[swing.index];
    if (!candle) continue;
    const body = band(Math.min(candle.open, candle.close), Math.max(candle.open, candle.close));
    const ready = swing.time + pivot * seconds;
    if (swing.kind === "low") {
      const box = band(candle.low, Math.max(candle.low, body.high));
      zones.push({
        id: `sw-${rank}-${swing.time}-low`,
        side: "buy",
        kind: "swing",
        rank,
        time: swing.time,
        ready,
        low: box.low,
        high: box.high,
        edge: candle.low,
      });
    } else {
      const box = band(Math.min(candle.high, body.low), candle.high);
      zones.push({
        id: `sw-${rank}-${swing.time}-high`,
        side: "sell",
        kind: "swing",
        rank,
        time: swing.time,
        ready,
        low: box.low,
        high: box.high,
        edge: candle.high,
      });
    }
  }
  return zones;
}

function equalsOf(swings: Swing[], volatility: number, rank: LiqZone["rank"], seconds: number): LiqZone[] {
  const gap = Math.max(volatility * ENTRY.equalAtr, ENTRY.equalMin);
  const zones: LiqZone[] = [];
  for (const kind of ["high", "low"] as const) {
    const rows = swings.filter((swing) => swing.kind === kind);
    const used = new Set<number>();
    for (let i = 0; i < rows.length; i += 1) {
      if (used.has(i)) continue;
      const cluster = [rows[i]];
      for (let j = i + 1; j < rows.length; j += 1) {
        if (Math.abs(rows[j].price - rows[i].price) > gap) continue;
        cluster.push(rows[j]);
        used.add(j);
      }
      if (cluster.length < 2) continue;
      const edge = kind === "high" ? Math.max(...cluster.map((row) => row.price)) : Math.min(...cluster.map((row) => row.price));
      const last = cluster[cluster.length - 1];
      const box = band(edge - gap / 2, edge + gap / 2);
      zones.push({
        id: `eq-${rank}-${last.time}-${kind}`,
        side: kind === "low" ? "buy" : "sell",
        kind: "equal",
        rank,
        time: last.time,
        ready: last.time + ENTRY.pivot * seconds,
        low: kind === "low" ? Math.min(edge, box.low) : box.low,
        high: kind === "high" ? Math.max(edge, box.high) : box.high,
        edge,
      });
    }
  }
  return zones;
}

function orderBlocks(candles: Candle[], volatility: number, rank: LiqZone["rank"]): LiqZone[] {
  const zones: LiqZone[] = [];
  for (let index = 3; index < candles.length; index += 1) {
    if (!candles[index].closed) continue;
    const move = candles[index].close - candles[index - 3].close;
    if (Math.abs(move) < volatility * ENTRY.impulseAtr) continue;
    const up = move > 0;
    let source = -1;
    for (let cursor = index - 1; cursor >= index - 3; cursor -= 1) {
      const candle = candles[cursor];
      const opposite = up ? candle.close < candle.open : candle.close > candle.open;
      if (opposite) {
        source = cursor;
        break;
      }
    }
    if (source < 0) continue;
    const candle = candles[source];
    zones.push({
      id: `ob-${rank}-${candle.time}-${up ? "buy" : "sell"}`,
      side: up ? "buy" : "sell",
      kind: "ob",
      rank,
      time: candle.time,
      ready: candles[index].time,
      low: candle.low,
      high: candle.high,
      edge: up ? candle.low : candle.high,
    });
  }
  return zones;
}

function gapsOf(candles: Candle[], volatility: number, rank: LiqZone["rank"]): LiqZone[] {
  const minGap = Math.max(volatility * ENTRY.gapAtr, ENTRY.gapMin);
  const zones: LiqZone[] = [];
  for (let index = 2; index < candles.length; index += 1) {
    const left = candles[index - 2];
    const right = candles[index];
    if (!right.closed || !left.closed) continue;
    let side: "buy" | "sell" | null = null;
    let low = 0;
    let high = 0;
    if (right.low - left.high >= minGap) {
      side = "buy";
      low = left.high;
      high = right.low;
    } else if (left.low - right.high >= minGap) {
      side = "sell";
      low = right.high;
      high = left.low;
    }
    if (!side) continue;
    const zone: LiqZone = {
      id: `fvg-${rank}-${left.time}-${side}`,
      side,
      kind: "fvg",
      rank,
      time: left.time,
      ready: right.time,
      low,
      high,
      edge: side === "buy" ? low : high,
    };
    for (let later = index + 1; later < candles.length; later += 1) {
      const bar = candles[later];
      if (!bar.closed) continue;
      const through = side === "buy" ? bar.close < low : bar.close > high;
      if (!through) continue;
      zone.invalidAt = bar.time;
      zones.push({
        ...zone,
        id: `ifvg-${rank}-${bar.time}-${side === "buy" ? "sell" : "buy"}`,
        side: side === "buy" ? "sell" : "buy",
        time: bar.time,
        ready: bar.time,
        edge: side === "buy" ? high : low,
        invalidAt: undefined,
      });
      break;
    }
    zones.push(zone);
  }
  return zones;
}

export function buildLiqZones(candles: Candle[]): LiqZone[] {
  const closed = candles.filter((candle) => candle.closed);
  const volatility = atr(closed) || 1;
  const quarter = resample(closed, 15 * 60);
  const fiveSwings = detectSwings(closed, ENTRY.pivot);
  const quarterSwings = detectSwings(quarter, ENTRY.pivot);
  return [
    ...swingsOf(quarter, ENTRY.pivot, "strong", 15 * 60),
    ...equalsOf(quarterSwings, volatility, "strong", 15 * 60),
    ...swingsOf(closed, ENTRY.pivot, "medium", 5 * 60),
    ...equalsOf(fiveSwings, volatility, "reaction", 5 * 60),
    ...orderBlocks(closed, volatility, "medium"),
    ...gapsOf(closed, volatility, "reaction"),
  ];
}

export function chartZones(candles: Candle[]): Zone[] {
  const end = candles[candles.length - 1]?.time ?? 0;
  return buildLiqZones(candles).map((zone) => ({
    id: zone.id,
    kind: zone.side === "buy" ? "demand" : zone.kind === "equal" ? "reversal" : "supply",
    start: zone.time,
    end: zone.invalidAt ?? end,
    high: zone.high,
    low: zone.low,
  }));
}

function active(zones: LiqZone[], time: number) {
  return zones.filter((zone) => zone.ready <= time && (zone.invalidAt === undefined || zone.invalidAt > time));
}

function zoneDistance(price: number, zone: LiqZone) {
  if (price >= zone.low && price <= zone.high) return 0;
  return Math.min(Math.abs(price - zone.low), Math.abs(price - zone.high));
}

function atZone(price: number, zone: LiqZone, volatility: number) {
  return zoneDistance(price, zone) <= Math.max(ENTRY.atZone, volatility * ENTRY.stopAtr);
}

function targetsFor(direction: "buy" | "sell", entry: number, stop: number, zones: LiqZone[], time: number): SignalTarget[] {
  const risk = Math.abs(entry - stop);
  const sign = direction === "buy" ? 1 : -1;
  const want = direction === "buy" ? "sell" : "buy";
  const pools = active(zones, time)
    .filter((zone) => zone.side === want)
    .map((zone) => zone.edge)
    .filter((price) => (price - entry) * sign >= ENTRY.minTarget)
    .sort((a, b) => (a - b) * sign);
  const gap = Math.max(ENTRY.minTarget, risk);
  const picked: number[] = [];
  for (const price of pools) {
    const previous = picked[picked.length - 1] ?? entry;
    if ((price - previous) * sign < gap) continue;
    picked.push(price);
    if (picked.length === 4) break;
  }
  if (!picked.length) {
    const step = Math.max(risk, ENTRY.minTarget);
    return [1, 2, 3, 4].map((multiple) => ({
      price: money(entry + sign * multiple * step),
      rr: risk > 0 ? money((multiple * step) / risk) : multiple,
      source: "r" as const,
    }));
  }
  return picked.map((price) => ({
    price: money(price),
    rr: risk > 0 ? money(Math.abs(price - entry) / risk) : 0,
    source: "liquidity" as const,
    swing: direction === "buy" ? ("high" as const) : ("low" as const),
  }));
}

function latestSwing(swings: Swing[], from: number, until: number, before: number, kind: "high" | "low") {
  let lo = 0;
  let hi = swings.length - 1;
  let index = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (swings[mid].time < before) {
      index = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  for (let cursor = index; cursor >= 0 && swings[cursor].time >= from; cursor -= 1) {
    if (swings[cursor].time >= until) continue;
    if (swings[cursor].kind === kind && swings[cursor].time + 60 <= before) return swings[cursor];
  }
  return null;
}

export type EntryFunnel = {
  touches: number;
  noSwing: number;
  noBreak: number;
  tooFar: number;
  outsideZone: number;
  wrongEnd: number;
  taken: number;
};

function placeOf(price: number, zone: LiqZone, zones: LiqZone[], time: number, direction: "buy" | "sell", volatility: number) {
  if (!atZone(price, zone, volatility)) return "outside" as const;
  const own = zoneDistance(price, zone);
  const nearerOpposite = active(zones, time).some(
    (item) => item.side !== direction && item.id !== zone.id && zoneDistance(price, item) + 1e-9 < own,
  );
  return nearerOpposite ? ("end" as const) : ("ok" as const);
}

function minuteConfirm(
  minute: Candle[],
  swings: Swing[],
  from: number,
  direction: "buy" | "sell",
  wick: number,
  volatility: number,
  zone: LiqZone,
  zones: LiqZone[],
): { time: number; close: number; stop: number; wick: number } | "noSwing" | "noBreak" | "tooFar" | "outside" | "end" | null {
  const end = from + ENTRY.confirmMinutes * 60;
  const kind = direction === "buy" ? "high" : "low";
  const leg = from - ENTRY.legMinutes * 60;
  let extreme = wick;
  let extremeTime = from;
  let sawSwing = false;
  let sawBreak = false;
  for (const bar of minute) {
    if (!bar.closed || bar.time < from || bar.time > end) continue;
    if (direction === "buy" ? bar.low < extreme : bar.high > extreme) {
      extreme = direction === "buy" ? bar.low : bar.high;
      extremeTime = bar.time;
    }
    const prior = latestSwing(swings, leg, extremeTime, bar.time, kind);
    const after = latestSwing(swings, from, bar.time, bar.time, kind);
    const swing = prior ?? after;
    if (!swing) continue;
    sawSwing = true;
    const broke = direction === "buy" ? bar.close > swing.price : bar.close < swing.price;
    const withCandle = direction === "buy" ? bar.close > bar.open : bar.close < bar.open;
    if (!broke || !withCandle) continue;
    sawBreak = true;
    const stop = stopBeyond(direction, extreme, volatility);
    if (Math.abs(bar.close - stop) > ENTRY.maxRisk + 1e-9) return "tooFar";
    const place = placeOf(bar.close, zone, zones, bar.time, direction, volatility);
    if (place === "outside") return "outside";
    if (place === "end") return "end";
    if (direction === "buy" ? bar.low <= stop : bar.high >= stop) return "tooFar";
    return { time: bar.time, close: money(bar.close), stop, wick: extreme };
  }
  if (!sawSwing) return "noSwing";
  if (!sawBreak) return "noBreak";
  return null;
}

function touched(zone: LiqZone, bar: Candle, direction: "buy" | "sell") {
  if (zone.side !== direction) return false;
  if (zone.kind === "swing" || zone.kind === "equal") {
    return direction === "buy" ? bar.low < zone.edge : bar.high > zone.edge;
  }
  return bar.low <= zone.high && bar.high >= zone.low;
}

function consolidation(candles: Candle[], index: number, direction: "buy" | "sell", volatility: number, minute: Candle[], swings: Swing[], zones: LiqZone[]): EntrySetup | null {
  if (index < ENTRY.rangeBars) return null;
  const box = candles.slice(index - ENTRY.rangeBars, index).filter((candle) => candle.closed);
  if (box.length < ENTRY.rangeBars) return null;
  const high = Math.max(...box.map((candle) => candle.high));
  const low = Math.min(...box.map((candle) => candle.low));
  if (high - low > volatility * ENTRY.rangeAtr) return null;
  const bar = candles[index];
  const failed = direction === "buy" ? bar.low < low && bar.close > low : bar.high > high && bar.close < high;
  if (!failed) return null;
  let wick = direction === "buy" ? bar.low : bar.high;
  const edge = direction === "buy" ? high : low;
  const end = bar.time + ENTRY.confirmMinutes * 60;
  for (const row of minute) {
    if (!row.closed || row.time < bar.time || row.time > end) continue;
    if (direction === "buy" ? row.low < wick : row.high > wick) wick = direction === "buy" ? row.low : row.high;
    const broke = direction === "buy" ? row.close > edge : row.close < edge;
    const withCandle = direction === "buy" ? row.close > row.open : row.close < row.open;
    if (!broke || !withCandle || Math.abs(row.close - edge) > ENTRY.atZone) continue;
    const stop = stopBeyond(direction, wick, volatility);
    if (Math.abs(row.close - stop) > ENTRY.maxRisk + 1e-9) return null;
    if (direction === "buy" ? row.low <= stop : row.high >= stop) return null;
    return {
      direction,
      trigger: "consolidation",
      time: row.time,
      entry: money(row.close),
      stop,
      wick,
      targets: targetsFor(direction, row.close, stop, zones, row.time),
      session: sessionAt(row.time),
    };
  }
  return null;
}

function emptyFunnel(): EntryFunnel {
  return { touches: 0, noSwing: 0, noBreak: 0, tooFar: 0, outsideZone: 0, wrongEnd: 0, taken: 0 };
}

export function scanEntries(candles: Candle[], minute: Candle[]): { setups: EntrySetup[]; funnel: EntryFunnel } {
  const zones = buildLiqZones(candles);
  const swings = minute.length ? detectSwings(minute, 1) : [];
  const found: EntrySetup[] = [];
  const funnel = emptyFunnel();
  for (let index = 20; index < candles.length; index += 1) {
    const bar = candles[index];
    if (!bar.closed) continue;
    const volatility = atr(candles.slice(0, index + 1));
    if (!(volatility > 0)) continue;
    const live = active(zones, bar.time);
    const setups: EntrySetup[] = [];
    for (const direction of ["buy", "sell"] as const) {
      const range = consolidation(candles, index, direction, volatility, minute, swings, live);
      if (range) setups.push(range);
      for (const zone of live) {
        if (!touched(zone, bar, direction)) continue;
        funnel.touches += 1;
        const wick = direction === "buy" ? bar.low : bar.high;
        const trigger: EntryTrigger = zone.kind === "ob" ? "ob" : zone.kind === "fvg" ? "fvg" : "sweep";
        const confirmed = minuteConfirm(minute, swings, bar.time, direction, wick, volatility, zone, live);
        if (!confirmed || typeof confirmed === "string") {
          if (confirmed === "noSwing") funnel.noSwing += 1;
          else if (confirmed === "noBreak") funnel.noBreak += 1;
          else if (confirmed === "tooFar") funnel.tooFar += 1;
          else if (confirmed === "outside") funnel.outsideZone += 1;
          else if (confirmed === "end") funnel.wrongEnd += 1;
          continue;
        }
        funnel.taken += 1;
        setups.push({
          direction,
          trigger,
          time: confirmed.time,
          entry: confirmed.close,
          stop: confirmed.stop,
          wick: confirmed.wick,
          targets: targetsFor(direction, confirmed.close, confirmed.stop, live, confirmed.time),
          session: sessionAt(confirmed.time),
        });
      }
    }
    setups.sort((a, b) => a.time - b.time);
    const next = setups[0];
    if (!next) continue;
    const last = found[found.length - 1];
    if (last && Math.abs(last.time - next.time) < 60 && last.direction === next.direction) continue;
    found.push(next);
  }
  return { setups: found, funnel };
}

export function findSetups(candles: Candle[], minute: Candle[]): EntrySetup[] {
  return scanEntries(candles, minute).setups;
}
