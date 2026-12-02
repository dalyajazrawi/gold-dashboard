import { windowsAround } from "./time";
import type {
  Candle,
  Gap,
  JournalEntry,
  LiquidityLevel,
  SessionId,
  Signal,
  SignalStatus,
  SignalTarget,
  StructureEvent,
  Trend,
  Zone,
} from "./types";

const OPEN_SESSIONS: SessionId[] = ["asia", "europe", "usMorning"];
const OPEN_WINDOW = 90 * 60;
/** Skip liquidity that is only a couple of dollars past the entry or the previous target. */
const TARGET_GAP = 3;
/** Preferred stop distance. Drop to the tight floor when $10 would make TP1 pay less than 1R. */
const MIN_STOP = 10;
const TIGHT_STOP = 5;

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
 * Nearest real liquidity at least $3 past entry, then $3 past each previous target.
 * R multiples are used only when the trade direction has no liquidity at all.
 */
export function selectTargets(
  levels: LiquidityLevel[],
  direction: "buy" | "sell",
  entry: number,
  stop: number,
  entryTime: number,
): SignalTarget[] {
  const risk = Math.abs(entry - stop);
  const sign = direction === "buy" ? 1 : -1;
  const ordered = levels
    .filter((level) => level.formedAt < entryTime)
    .filter((level) => level.hitAt === undefined || level.hitAt > entryTime)
    .filter((level) => level.side === (direction === "buy" ? "buy" : "sell"))
    .filter((level) => (level.price - entry) * sign > 0)
    .sort((a, b) => Math.abs(a.price - entry) - Math.abs(b.price - entry));
  const picked: LiquidityLevel[] = [];
  for (let index = 0; index < 3; index += 1) {
    const floor = picked.length === 0 ? entry + sign * TARGET_GAP : picked[picked.length - 1].price + sign * TARGET_GAP;
    const level = ordered.find((item) => (sign > 0 ? item.price >= floor - 1e-6 : item.price <= floor + 1e-6));
    if (!level) break;
    picked.push(level);
  }
  if (picked.length) {
    return picked.map((level) => ({
      price: money(level.price),
      rr: money(Math.abs(level.price - entry) / risk),
      source: "liquidity" as const,
      kind: level.kind,
      session: level.session,
    }));
  }
  return [1, 2, 3].map((multiple) => ({
    price: money(entry + sign * multiple * risk),
    rr: multiple,
    source: "r" as const,
  }));
}

function settle(signal: Signal, candles: Candle[]) {
  let tpHit = 0;
  let status: SignalStatus = "active";
  let stoppedLater = false;
  let exitTime: number | undefined;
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
        signal.status = "unclear";
        signal.exitTime = candle.time;
        signal.stoppedLater = false;
        return;
      }
      tpHit += 1;
      advanced = true;
    }
    if (stopHit) {
      status = tpHit > 0 ? "target" : "stopped";
      stoppedLater = tpHit > 0;
      exitTime = candle.time;
      break;
    }
    if (advanced) {
      status = "target";
      exitTime = candle.time;
      if (tpHit >= signal.targets.length) break;
    }
  }
  signal.tpHit = tpHit;
  signal.status = status;
  signal.stoppedLater = stoppedLater;
  signal.exitTime = exitTime;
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
  partial: Omit<Signal, "tpHit" | "status" | "stoppedLater" | "exitTime">,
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
  const signal: Signal = { ...partial, tpHit: 0, status: "active", stoppedLater: false };
  settle(signal, candles);
  return signal;
}

export function buildSignals(input: {
  fine: Candle[];
  levels: LiquidityLevel[];
  zones: Zone[];
  gaps: Gap[];
  events: StructureEvent[];
  nowSec: number;
}): Signal[] {
  const candles = input.fine.filter((candle) => Number.isFinite(candle.close));
  if (!candles.length) return [];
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
        const preview = selectTargets(input.levels, direction, breakout.close, Math.max(Math.abs(breakout.close - structural), MIN_STOP), breakout.time);
        const stop = chooseStop(direction, breakout.close, structural, preview.find((item) => item.source === "liquidity")?.price ?? null);
        const signal = makeSignal(
          {
            id: `orb-${window.id}-${window.start}`,
            session: window.id,
            direction,
            kind: "orb",
            time: breakout.time,
            entry: breakout.close,
            stop,
            targets: selectTargets(input.levels, direction, breakout.close, stop, breakout.time),
            trend: trendAt(input.events, breakout.time),
          },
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
      const preview = selectTargets(input.levels, direction, candle.close, Math.max(Math.abs(candle.close - structural), MIN_STOP), candle.time);
      const stop = chooseStop(direction, candle.close, structural, preview.find((item) => item.source === "liquidity")?.price ?? null);
      const signal = makeSignal(
        {
          id: `sweep-${window.id}-${window.start}`,
          session: window.id,
          direction,
          kind: "sweep",
          time: candle.time,
          entry: candle.close,
          stop,
          targets: selectTargets(input.levels, direction, candle.close, stop, candle.time),
          trend: trendAt(input.events, candle.time),
        },
        candles,
      );
      if (signal) {
        signals.push(signal);
        break;
      }
    }

    const retest = firstRetest(inside, window.start, input.zones, input.gaps, input.events);
    if (retest) {
      const preview = selectTargets(input.levels, retest.direction, retest.entry, Math.max(Math.abs(retest.entry - retest.stop), MIN_STOP), retest.time);
      const stop = chooseStop(retest.direction, retest.entry, retest.stop, preview.find((item) => item.source === "liquidity")?.price ?? null);
      const signal = makeSignal(
        {
          id: `retest-${window.id}-${window.start}`,
          session: window.id,
          direction: retest.direction,
          kind: "retest",
          time: retest.time,
          entry: retest.entry,
          stop,
          targets: selectTargets(input.levels, retest.direction, retest.entry, stop, retest.time),
          trend: retest.trend,
          retest: retest.retest,
        },
        candles,
      );
      if (signal) signals.push(signal);
    }
  }

  return signals.sort((a, b) => b.time - a.time);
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
