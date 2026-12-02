import { atr, closedCandles } from "./candles";
import { readStructure } from "./structure";
import { windowsAround } from "./time";
import type {
  Candle,
  DealingRange,
  Gap,
  JournalEntry,
  LiquidityLevel,
  Orb,
  SessionId,
  Signal,
  SignalStatus,
  SignalTarget,
  StructureEvent,
  Trend,
  VwapPoint,
  Zone,
} from "./types";

const OPEN_SESSIONS: SessionId[] = ["asia", "europe", "usMorning"];
const OPEN_WINDOW = 90 * 60;
/** First target has to clear the entry by about two dollars. Nearer prices are noise. */
const MIN_BEYOND = 2;
/** Prices this close are the same zone, so the trade does not stop twice inside it. */
const MERGE_GAP = 1.5;
/** Preferred stop distance. Drop to the tight floor when $10 would make TP1 pay less than 1R. */
const MIN_STOP = 10;
const TIGHT_STOP = 5;
/** An entry past this share of the path from the sweep to TP1 is already late. */
const LATE_FRACTION = 0.45;
/**
 * Swings on this timeframe are already about half an ATR apart, and the break
 * closes just beyond that swing. 1.25 ATR still rejects a chase, without
 * discarding the break candle itself.
 */
const LATE_ATR = 1.25;
const STOP_BUFFER_ATR = 0.15;

type Anchor = { price: number; kind?: LiquidityLevel["kind"]; session?: SessionId };

/**
 * Reject an entry that has already used up the reversal.
 * Late means more than about half the path to TP1, more than one ATR off the
 * sweep, or a buy already in premium / a sell already in discount.
 */
export function tooLate(input: {
  direction: "buy" | "sell";
  entry: number;
  extreme: number;
  tp1: number | null;
  atr: number;
  equilibrium: number | null;
}) {
  const sign = input.direction === "buy" ? 1 : -1;
  const traveled = (input.entry - input.extreme) * sign;
  if (!(traveled >= -1e-9)) return true;
  if (input.tp1 !== null) {
    const span = (input.tp1 - input.extreme) * sign;
    if (span > 1e-6 && traveled / span > LATE_FRACTION) return true;
  }
  if (input.atr > 0 && traveled > input.atr * LATE_ATR + 1e-6) return true;
  if (input.equilibrium !== null) {
    if (input.direction === "buy" && input.entry > input.equilibrium + 1e-6) return true;
    if (input.direction === "sell" && input.entry < input.equilibrium - 1e-6) return true;
  }
  return false;
}

function money(value: number) {
  return Math.round(value * 100) / 100;
}

function trendAt(events: StructureEvent[], time: number): Trend {
  let trend: Trend = "flat";
  for (const event of events) {
    if (event.time > time) break;
    trend = event.direction;
  }
  return trend;
}

function placeStop(direction: "buy" | "sell", entry: number, structural: number, minDistance: number) {
  const risk = Math.max(Math.abs(entry - structural), minDistance);
  if (direction === "buy") return money(Math.min(structural, entry - risk));
  return money(Math.max(structural, entry + risk));
}

/** $10 beyond entry, unless that makes the first liquidity target pay less than 1R. */
export function chooseStop(direction: "buy" | "sell", entry: number, structural: number, tp1: number | null) {
  const wide = Math.max(Math.abs(entry - structural), MIN_STOP);
  if (tp1 !== null && Math.abs(tp1 - entry) / wide < 1) {
    return placeStop(direction, entry, structural, TIGHT_STOP);
  }
  return placeStop(direction, entry, structural, MIN_STOP);
}

/**
 * Walk the chart zone by zone. TP1 is the nearest zone at least $2 beyond the entry.
 * The next two targets are the next distinct zones. Levels within $1.50 belong to one zone.
 * R multiples are used only when that direction has no chart level at all.
 */
export function selectTargets(
  anchors: Anchor[],
  direction: "buy" | "sell",
  entry: number,
  stop: number,
): SignalTarget[] {
  const risk = Math.abs(entry - stop);
  const sign = direction === "buy" ? 1 : -1;
  const beyond = anchors
    .filter((anchor) => Number.isFinite(anchor.price) && (anchor.price - entry) * sign > 1e-6)
    .sort((a, b) => (a.price - b.price) * sign);
  if (!beyond.length) {
    return [1, 2, 3].map((multiple) => ({
      price: money(entry + sign * multiple * risk),
      rr: multiple,
      source: "r" as const,
    }));
  }
  const eligible = beyond.filter((anchor) => (anchor.price - entry) * sign + 1e-9 >= MIN_BEYOND);
  const zones: Anchor[] = [];
  let lastPrice: number | null = null;
  for (const anchor of eligible) {
    if (lastPrice === null || Math.abs(anchor.price - lastPrice) > MERGE_GAP + 1e-9) zones.push(anchor);
    lastPrice = anchor.price;
  }
  return zones.slice(0, 3).map((anchor) => ({
    price: money(anchor.price),
    rr: money(Math.abs(anchor.price - entry) / risk),
    source: "liquidity" as const,
    kind: anchor.kind,
    session: anchor.session,
  }));
}

function chartAnchors(
  input: {
    levels: LiquidityLevel[];
    zones: Zone[];
    gaps: Gap[];
    range?: DealingRange | null;
    vwap?: VwapPoint[];
    orbs?: Orb[];
  },
  direction: "buy" | "sell",
  entry: number,
): Anchor[] {
  const sign = direction === "buy" ? 1 : -1;
  const anchors: Anchor[] = [];
  const add = (price: number, kind?: LiquidityLevel["kind"], session?: SessionId) => {
    if (!Number.isFinite(price) || (price - entry) * sign <= 1e-6) return;
    anchors.push({ price, kind, session });
  };
  const addBand = (low: number, high: number, ce?: number) => {
    const near = direction === "buy" ? Math.min(low, high) : Math.max(low, high);
    const far = direction === "buy" ? Math.max(low, high) : Math.min(low, high);
    if ((near - entry) * sign > 1e-6) add(near);
    else if ((far - entry) * sign > 1e-6) add(far);
    if (ce !== undefined) add(ce);
  };
  // Equal highs and lows, session extremes, prior-day high and low, and 4H swings
  // already live on these levels. Every minor pivot is not added: a staircase of
  // them would glue separate zones into one target.
  for (const level of input.levels) add(level.price, level.kind, level.session);
  for (const gap of input.gaps) addBand(gap.low, gap.high, gap.ce);
  for (const zone of input.zones) addBand(zone.low, zone.high);
  for (const orb of input.orbs ?? []) addBand(orb.low, orb.high, orb.ce);
  if (input.range) {
    add(input.range.eq);
    add(input.range.premium);
    add(input.range.discount);
    add(input.range.high);
    add(input.range.low);
  }
  const latestVwap = input.vwap?.length ? input.vwap[input.vwap.length - 1].value : undefined;
  if (latestVwap !== undefined) add(latestVwap);
  return anchors;
}

function placeTargets(
  input: {
    levels: LiquidityLevel[];
    zones: Zone[];
    gaps: Gap[];
    range?: DealingRange | null;
    vwap?: VwapPoint[];
    orbs?: Orb[];
  },
  direction: "buy" | "sell",
  entry: number,
  structural: number,
) {
  const anchors = chartAnchors(input, direction, entry);
  const preview = selectTargets(anchors, direction, entry, Math.max(Math.abs(entry - structural), MIN_STOP));
  const stop = chooseStop(direction, entry, structural, preview.find((item) => item.source === "liquidity")?.price ?? null);
  return { stop, targets: selectTargets(anchors, direction, entry, stop) };
}

function settle(signal: Signal, candles: Candle[]) {
  const targetHitAt: number[] = [];
  let tpHit = 0;
  let status: SignalStatus = "active";
  let stoppedLater = false;
  let exitTime: number | undefined;
  let stopHitAt: number | undefined;
  for (const candle of candles) {
    if (candle.time <= signal.time) continue;
    const stopHit = signal.direction === "buy" ? candle.low <= signal.stop : candle.high >= signal.stop;
    let advanced = false;
    while (tpHit < signal.targets.length) {
      const target = signal.targets[tpHit];
      const hit = signal.direction === "buy" ? candle.high >= target.price : candle.low <= target.price;
      if (!hit) break;
      if (stopHit) {
        signal.tpHit = tpHit;
        signal.targetHitAt = targetHitAt;
        signal.status = "unclear";
        signal.exitTime = candle.time;
        signal.stopHitAt = candle.time;
        signal.stoppedLater = false;
        return;
      }
      targetHitAt.push(candle.time);
      tpHit += 1;
      advanced = true;
    }
    if (stopHit) {
      status = tpHit > 0 ? "target" : "stopped";
      stoppedLater = tpHit > 0;
      exitTime = candle.time;
      stopHitAt = candle.time;
      break;
    }
    if (advanced) {
      status = "target";
      exitTime = candle.time;
      if (tpHit >= signal.targets.length) break;
    }
  }
  signal.tpHit = tpHit;
  signal.targetHitAt = targetHitAt;
  signal.status = status;
  signal.stoppedLater = stoppedLater;
  signal.exitTime = exitTime;
  signal.stopHitAt = stopHitAt;
}

export function tradeFinished(signal: Signal) {
  if (signal.stopHitAt !== undefined) return true;
  return signal.targets.length > 0 && signal.tpHit >= signal.targets.length;
}

/** Newest signal that is still open. A finished or older trade leaves the chart. */
export function chartSignal(signals: Signal[]): Signal | null {
  const latest = signals[0];
  if (!latest || tradeFinished(latest)) return null;
  return latest;
}

export function entryOnChart(signal: Signal) {
  return !tradeFinished(signal);
}

export function stopOnChart(signal: Signal) {
  return !tradeFinished(signal);
}

/** Hit targets stay on the chart, with a check, until the whole signal is finished. */
export function targetOnChart(signal: Signal, index: number) {
  if (tradeFinished(signal)) return false;
  return index >= 0 && index < signal.targets.length;
}

function orbOf(candles: Candle[], start: number) {
  const end = start + 15 * 60;
  const rows = candles.filter((candle) => candle.time >= start && candle.time < end);
  if (rows.length < 2) return null;
  if (rows[0].time - start > 5 * 60) return null;
  if (rows[rows.length - 1].time < start + 10 * 60) return null;
  return {
    high: Math.max(...rows.map((candle) => candle.high)),
    low: Math.min(...rows.map((candle) => candle.low)),
  };
}

function makeSignal(
  partial: Omit<Signal, "tpHit" | "targetHitAt" | "status" | "stoppedLater" | "exitTime" | "stopHitAt">,
  candles: Candle[],
): Signal | null {
  const risk = Math.abs(partial.entry - partial.stop);
  if (risk + 1e-6 < TIGHT_STOP) return null;
  if (partial.direction === "buy" && !(partial.stop < partial.entry)) return null;
  if (partial.direction === "sell" && !(partial.stop > partial.entry)) return null;
  if (!partial.targets.length) return null;
  const entryCandle = candles.find((candle) => candle.time === partial.time);
  if (entryCandle) {
    const ranStop = partial.direction === "buy" ? entryCandle.low < partial.stop : entryCandle.high > partial.stop;
    if (ranStop) return null;
  }
  const signal: Signal = { ...partial, tpHit: 0, targetHitAt: [], status: "active", stoppedLater: false };
  settle(signal, candles);
  return signal;
}

function atrAt(candles: Candle[], time: number) {
  const slice = candles.filter((candle) => candle.time <= time);
  const value = atr(slice);
  return Number.isFinite(value) ? value : 0;
}

function sessionAt(time: number, nowSec: number): SessionId {
  const windows = windowsAround(Math.max(time, nowSec), 3, 1)
    .filter((window) => time >= window.start && time < window.end)
    .sort((a, b) => b.start - a.start);
  return windows[0]?.id ?? "usMorning";
}

function freshEnough(signal: Signal | null, extreme: number, rangeEq: number | null, candles: Candle[]) {
  if (!signal) return null;
  const equilibrium = rangeEq;
  if (
    tooLate({
      direction: signal.direction,
      entry: signal.entry,
      extreme,
      tp1: signal.targets[0]?.price ?? null,
      atr: atrAt(candles, signal.time),
      equilibrium,
    })
  ) {
    return null;
  }
  return signal;
}

function tapped(candle: Candle, direction: "buy" | "sell", zone: { low: number; high: number }) {
  if (direction === "buy") return candle.low <= zone.high && candle.close > zone.low;
  return candle.high >= zone.low && candle.close < zone.high;
}

function reversalStop(direction: "buy" | "sell", entry: number, extreme: number, volatility: number) {
  const buffer = Math.max(0.5, volatility * STOP_BUFFER_ATR);
  const structural = direction === "buy" ? extreme - buffer : extreme + buffer;
  return placeStop(direction, entry, structural, TIGHT_STOP);
}

export function buildSignals(input: {
  fine: Candle[];
  levels: LiquidityLevel[];
  zones: Zone[];
  gaps: Gap[];
  events: StructureEvent[];
  nowSec: number;
  range?: DealingRange | null;
  vwap?: VwapPoint[];
  orbs?: Orb[];
}): Signal[] {
  const candles = input.fine.filter((candle) => Number.isFinite(candle.close));
  if (!candles.length) return [];
  const structure = readStructure(candles, 3);
  const rangeEq = input.range?.eq ?? null;
  const signals: Signal[] = [];
  const windows = windowsAround(input.nowSec, 2, 0).filter(
    (window) => OPEN_SESSIONS.includes(window.id) && window.start <= input.nowSec,
  );

  for (const window of windows) {
    const orb = orbOf(candles, window.start);
    const windowEnd = window.start + OPEN_WINDOW;
    const inside = candles.filter((candle) => candle.time >= window.start && candle.time < windowEnd && candle.closed);

    if (orb) {
      const breakout = inside.find(
        (candle) => candle.time >= window.start + 15 * 60 && (candle.close > orb.high || candle.close < orb.low),
      );
      if (breakout) {
        const direction = breakout.close > orb.high ? "buy" : "sell";
        const structural = direction === "buy" ? orb.low : orb.high;
        const placed = placeTargets(input, direction, breakout.close, structural);
        const signal = freshEnough(
          makeSignal(
            {
              id: `orb-${window.id}-${window.start}`,
              session: window.id,
              direction,
              kind: "orb",
              time: breakout.time,
              entry: breakout.close,
              stop: placed.stop,
              targets: placed.targets,
              trend: trendAt(input.events, breakout.time),
            },
            candles,
          ),
          structural,
          rangeEq,
          candles,
        );
        if (signal) signals.push(signal);
      }
    }

    for (const candle of inside) {
      const sellSide = input.levels.filter(
        (level) =>
          level.side === "sell" &&
          level.formedAt < candle.time &&
          (level.hitAt === undefined || level.hitAt >= candle.time) &&
          candle.low < level.price &&
          candle.close > level.price,
      );
      const buySide = input.levels.filter(
        (level) =>
          level.side === "buy" &&
          level.formedAt < candle.time &&
          (level.hitAt === undefined || level.hitAt >= candle.time) &&
          candle.high > level.price &&
          candle.close < level.price,
      );
      const swept = sellSide.sort((a, b) => b.price - a.price)[0] ?? buySide.sort((a, b) => a.price - b.price)[0];
      if (!swept) continue;
      const direction = swept.side === "sell" ? "buy" : "sell";
      const structural = direction === "buy" ? candle.low : candle.high;
      const placed = placeTargets(input, direction, candle.close, structural);
      const signal = freshEnough(
        makeSignal(
          {
            id: `sweep-${window.id}-${window.start}`,
            session: window.id,
            direction,
            kind: "sweep",
            time: candle.time,
            entry: candle.close,
            stop: placed.stop,
            targets: placed.targets,
            trend: trendAt(input.events, candle.time),
          },
          candles,
        ),
        structural,
        rangeEq,
        candles,
      );
      if (signal) {
        signals.push(signal);
        break;
      }
    }

    const retest = firstRetest(inside, window.start, input.zones, input.gaps, input.events);
    if (retest) {
      const placed = placeTargets(input, retest.direction, retest.entry, retest.stop);
      const signal = freshEnough(
        makeSignal(
          {
            id: `retest-${window.id}-${window.start}`,
            session: window.id,
            direction: retest.direction,
            kind: "retest",
            time: retest.time,
            entry: retest.entry,
            stop: placed.stop,
            targets: placed.targets,
            trend: retest.trend,
            retest: retest.retest,
          },
          candles,
        ),
        retest.stop,
        rangeEq,
        candles,
      );
      if (signal) signals.push(signal);
    }
  }

  signals.push(...reversalSignals(input, candles, structure.events, rangeEq));
  return signals.sort((a, b) => b.time - a.time);
}

function reversalSignals(
  input: {
    levels: LiquidityLevel[];
    zones: Zone[];
    gaps: Gap[];
    range?: DealingRange | null;
    vwap?: VwapPoint[];
    orbs?: Orb[];
    nowSec: number;
  },
  candles: Candle[],
  events: StructureEvent[],
  rangeEq: number | null,
) {
  const closed = closedCandles(candles);
  const indexOf = new Map(closed.map((candle, index) => [candle.time, index]));
  const out: Signal[] = [];
  for (const event of events) {
    if (event.kind !== "CHoCH") continue;
    const index = indexOf.get(event.time);
    if (index === undefined) continue;
    const direction = event.direction === "up" ? "buy" : "sell";
    const lookback = closed.slice(Math.max(0, index - 48), index + 1);
    const sweep = latestTap(lookback, direction, input, closed[index].close);
    if (!sweep) continue;
    const gap = displacementGap(closed, index, direction);
    const candidates = [{ time: closed[index].time, entry: closed[index].close }];
    for (let cursor = index + 1; cursor < Math.min(closed.length, index + 9); cursor += 1) {
      const candle = closed[cursor];
      const tagsBreak = direction === "buy" ? candle.low <= event.level && candle.close > event.level : candle.high >= event.level && candle.close < event.level;
      const tagsGap =
        gap !== null &&
        (direction === "buy" ? candle.low <= gap.high && candle.close > gap.high : candle.high >= gap.low && candle.close < gap.low);
      if (tagsBreak || tagsGap) candidates.push({ time: candle.time, entry: candle.close });
    }
    for (const candidate of candidates) {
      const volatility = atrAt(candles, candidate.time);
      const stop = reversalStop(direction, candidate.entry, sweep.extreme, volatility);
      const targets = selectTargets(chartAnchors(input, direction, candidate.entry), direction, candidate.entry, stop);
      const signal = freshEnough(
        makeSignal(
          {
            id: `rev-${event.time}`,
            session: sessionAt(candidate.time, input.nowSec),
            direction,
            kind: "reversal",
            time: candidate.time,
            entry: candidate.entry,
            stop,
            targets,
            trend: direction === "buy" ? "up" : "down",
          },
          candles,
        ),
        sweep.extreme,
        rangeEq,
        candles,
      );
      if (signal) {
        out.push(signal);
        break;
      }
    }
  }
  return out;
}

function latestTap(
  candles: Candle[],
  direction: "buy" | "sell",
  input: { levels: LiquidityLevel[]; zones: Zone[]; gaps: Gap[] },
  reference: number,
) {
  let extreme: number | null = null;
  for (const candle of candles) {
    const zones = reversalZones(input, direction, candle.time);
    if (!zones.some((zone) => tapped(candle, direction, zone))) continue;
    const wick = direction === "buy" ? candle.low : candle.high;
    if (direction === "buy" && wick >= reference) continue;
    if (direction === "sell" && wick <= reference) continue;
    extreme = wick;
  }
  if (extreme === null) return null;
  return { extreme };
}

function reversalZones(
  input: { levels: LiquidityLevel[]; zones: Zone[]; gaps: Gap[] },
  direction: "buy" | "sell",
  time: number,
) {
  const zones: { low: number; high: number }[] = [];
  for (const level of input.levels) {
    if (level.formedAt >= time) continue;
    if (direction === "buy" && level.side === "sell") zones.push({ low: level.price, high: level.price });
    if (direction === "sell" && level.side === "buy") zones.push({ low: level.price, high: level.price });
  }
  for (const zone of input.zones) {
    if (zone.start >= time) continue;
    if (direction === "buy" && (zone.kind === "demand" || zone.kind === "reversal")) zones.push({ low: zone.low, high: zone.high });
    if (direction === "sell" && (zone.kind === "supply" || zone.kind === "reversal")) zones.push({ low: zone.low, high: zone.high });
  }
  for (const gap of input.gaps) {
    if (gap.start >= time) continue;
    if (direction === "buy" && gap.direction === "up") zones.push({ low: gap.low, high: gap.high });
    if (direction === "sell" && gap.direction === "down") zones.push({ low: gap.low, high: gap.high });
  }
  return zones;
}

function displacementGap(candles: Candle[], index: number, direction: "buy" | "sell") {
  if (index < 2) return null;
  if (direction === "buy" && candles[index].low > candles[index - 2].high) {
    return { low: candles[index - 2].high, high: candles[index].low };
  }
  if (direction === "sell" && candles[index].high < candles[index - 2].low) {
    return { low: candles[index].high, high: candles[index - 2].low };
  }
  return null;
}

function firstRetest(
  candles: Candle[],
  windowStart: number,
  zones: Zone[],
  gaps: Gap[],
  events: StructureEvent[],
) {
  for (const candle of candles) {
    const trend = trendAt(events, candle.time);
    if (trend === "up") {
      const zone = zones.find(
        (item) =>
          item.kind === "demand" &&
          item.start < candle.time &&
          item.start >= windowStart - 12 * 60 * 60 &&
          candle.low <= item.high &&
          candle.close > item.high,
      );
      if (zone) {
        return { direction: "buy" as const, time: candle.time, entry: candle.close, stop: zone.low, trend, retest: "demand" as const };
      }
      const gap = gaps.find(
        (item) =>
          item.kind === "FVG" &&
          item.direction === "up" &&
          item.start < candle.time &&
          item.start >= windowStart - 12 * 60 * 60 &&
          candle.low <= item.high &&
          candle.close > item.high,
      );
      if (gap) {
        return { direction: "buy" as const, time: candle.time, entry: candle.close, stop: gap.low, trend, retest: "fvg" as const };
      }
    }
    if (trend === "down") {
      const zone = zones.find(
        (item) =>
          item.kind === "supply" &&
          item.start < candle.time &&
          item.start >= windowStart - 12 * 60 * 60 &&
          candle.high >= item.low &&
          candle.close < item.low,
      );
      if (zone) {
        return { direction: "sell" as const, time: candle.time, entry: candle.close, stop: zone.high, trend, retest: "supply" as const };
      }
      const gap = gaps.find(
        (item) =>
          item.kind === "FVG" &&
          item.direction === "down" &&
          item.start < candle.time &&
          item.start >= windowStart - 12 * 60 * 60 &&
          candle.high >= item.low &&
          candle.close < item.low,
      );
      if (gap) {
        return { direction: "sell" as const, time: candle.time, entry: candle.close, stop: gap.high, trend, retest: "fvg" as const };
      }
    }
  }
  return null;
}

export function signalJournal(signals: Signal[], dayStart: number): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (const signal of signals) {
    if (signal.time >= dayStart) {
      entries.push({
        time: signal.time,
        kind: "signal",
        direction: signal.direction === "buy" ? "up" : "down",
        price: signal.entry,
        session: signal.session,
        signalKind: signal.kind,
      });
    }
    if (signal.exitTime !== undefined && signal.exitTime >= dayStart && signal.status !== "active") {
      entries.push({
        time: signal.exitTime,
        kind: "signalExit",
        direction: signal.direction === "buy" ? "up" : "down",
        price: signal.status === "stopped" ? signal.stop : signal.targets[Math.max(0, signal.tpHit - 1)]?.price,
        session: signal.session,
        signalKind: signal.kind,
        signalStatus: signal.status,
      });
    }
  }
  return entries;
}
