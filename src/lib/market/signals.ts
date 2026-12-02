import { atr } from "./candles";
import { detectSwings, readStructure } from "./structure";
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
  Swing,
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

type Anchor = { price: number; kind?: LiquidityLevel["kind"]; session?: SessionId };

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
    if (!candle.closed || candle.time <= signal.time) continue;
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
  if (signal.extensionExit === "trail") return true;
  if (signal.stopHitAt !== undefined) return true;
  if (signal.extended) return signal.tpHit >= signal.targets.length;
  return signal.targets.length > 0 && signal.tpHit >= signal.targets.length;
}

/** Newest signal that is still open. A finished newer trade does not hide an older open one. */
export function chartSignal(signals: Signal[]): Signal | null {
  return signals.find((signal) => !tradeFinished(signal)) ?? null;
}

function samePlan(left: Signal, right: Signal) {
  const count = Math.min(3, left.targets.length, right.targets.length);
  if (left.entry !== right.entry || left.direction !== right.direction) return false;
  if (Math.min(3, left.targets.length) !== Math.min(3, right.targets.length)) return false;
  for (let index = 0; index < count; index += 1) {
    if (left.targets[index]?.price !== right.targets[index]?.price) return false;
  }
  return true;
}

/**
 * Keep a signal after it has been emitted. A later compute may drop it when the
 * candle window shifts, or may redraw its targets. The original plan stays.
 * Progress (a target or the stop) is taken only when the new copy has the same plan.
 */
export function stabilizeSignals(previous: Signal[], computed: Signal[]): Signal[] {
  const priorById = new Map(previous.map((signal) => [signal.id, signal]));
  const merged: Signal[] = [];
  const seen = new Set<string>();
  for (const signal of computed) {
    const prior = priorById.get(signal.id);
    if (!prior) {
      merged.push(signal);
    } else if (prior.extended && !signal.extended && signal.extensionExit !== "trail" && signal.stopHitAt === undefined) {
      merged.push(prior);
    } else if (samePlan(prior, signal)) {
      merged.push(signal);
    } else {
      merged.push(prior);
    }
    seen.add(signal.id);
  }
  for (const prior of previous) {
    if (!seen.has(prior.id)) merged.push(prior);
  }
  return merged.sort((a, b) => b.time - a.time);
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
  const rows = candles.filter((candle) => candle.closed && candle.time >= start && candle.time < end);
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
  minRisk = TIGHT_STOP,
): Signal | null {
  const risk = Math.abs(partial.entry - partial.stop);
  if (risk + 1e-6 < minRisk) return null;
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
        const signal = makeSignal(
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
      const signal = makeSignal(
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
      );
      if (signal) {
        signals.push(signal);
        break;
      }
    }

    const retest = firstRetest(inside, window.start, input.zones, input.gaps, input.events);
    if (retest) {
      const placed = placeTargets(input, retest.direction, retest.entry, retest.stop);
      const signal = makeSignal(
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
      );
      if (signal) signals.push(signal);
    }
  }

  const structure = readStructure(candles, 3);
  signals.push(...liquiditySweepReversals(candles, input, structure.swings));
  return signals
    .map((signal) => extendSignal(signal, candles, structure.events, structure.swings, input.levels, input.vwap ?? []))
    .sort((a, b) => b.time - a.time);
}

const STRETCH_ATR = 2;
const SWEEP_GAP = 6;

type PriceZone = { low: number; high: number; time: number };

function causalEquilibrium(swings: Swing[], index: number) {
  let high: number | null = null;
  let low: number | null = null;
  for (const swing of swings) {
    if (swing.index + 3 > index) continue;
    if (swing.kind === "high") high = swing.price;
    else low = swing.price;
  }
  if (high === null || low === null || !(high > low)) return null;
  return (high + low) / 2;
}

function roundLevelNear(price: number) {
  const round = Math.round(price / 10) * 10;
  return Math.abs(round - price) <= 3 ? round : null;
}

function strongZones(input: { levels: LiquidityLevel[]; gaps: Gap[]; zones: Zone[] }, candles: Candle[], swings: Swing[], index: number, direction: "buy" | "sell", eq: number): PriceZone[] {
  const time = candles[index].time;
  const zones: PriceZone[] = [];
  const premium = direction === "sell";
  for (const gap of causalBands(candles, index)) {
    const ce = (gap.low + gap.high) / 2;
    if (premium ? ce > eq : ce < eq) zones.push(gap);
  }
  for (const gap of input.gaps) {
    if (gap.start >= time) continue;
    const ce = (gap.low + gap.high) / 2;
    if (premium ? ce > eq : ce < eq) zones.push({ low: gap.low, high: gap.high, time: gap.start });
  }
  const highKinds = new Set<LiquidityLevel["kind"]>(["sessionHigh", "pdh", "eqHigh", "h4High"]);
  const lowKinds = new Set<LiquidityLevel["kind"]>(["sessionLow", "pdl", "eqLow", "h4Low"]);
  for (const level of input.levels) {
    if (level.formedAt >= time) continue;
    const wanted = premium ? highKinds.has(level.kind) : lowKinds.has(level.kind);
    if (!wanted) continue;
    if (premium ? level.price <= eq : level.price >= eq) continue;
    zones.push({ low: level.price, high: level.price, time: level.formedAt });
  }
  for (const swing of swings) {
    if (swing.index + 3 > index) continue;
    if (premium && swing.kind === "high" && swing.price > eq) zones.push({ low: swing.price, high: swing.price, time: swing.time });
    if (!premium && swing.kind === "low" && swing.price < eq) zones.push({ low: swing.price, high: swing.price, time: swing.time });
  }
  const withRounds = [...zones];
  for (const zone of zones) {
    const round = roundLevelNear(zone.high);
    if (round !== null && (premium ? round > eq : round < eq)) withRounds.push({ low: round, high: round, time: zone.time });
  }
  return withRounds;
}

function causalBands(candles: Candle[], index: number): PriceZone[] {
  const raw: { dir: "up" | "down"; low: number; high: number; time: number; index: number }[] = [];
  for (let cursor = 2; cursor <= index; cursor += 1) {
    if (!candles[cursor].closed) continue;
    const left = candles[cursor - 2];
    const right = candles[cursor];
    if (right.low > left.high) raw.push({ dir: "up", low: left.high, high: right.low, time: right.time, index: cursor });
    else if (right.high < left.low) raw.push({ dir: "down", low: right.high, high: left.low, time: right.time, index: cursor });
  }
  const bands: PriceZone[] = raw.map((gap) => ({ low: gap.low, high: gap.high, time: gap.time }));
  for (let left = 0; left < raw.length; left += 1) {
    for (let right = left + 1; right < raw.length && raw[right].index - raw[left].index <= 30; right += 1) {
      if (raw[left].dir === raw[right].dir) continue;
      const low = Math.max(raw[left].low, raw[right].low);
      const high = Math.min(raw[left].high, raw[right].high);
      if (high - low > 0.2) bands.push({ low, high, time: raw[right].time });
    }
  }
  return bands;
}

function latestHigherLow(candles: Candle[], index: number): { price: number; origin: number } | null {
  const lows = detectSwings(candles, 1).filter((swing) => swing.kind === "low" && swing.index + 1 < index && swing.index > index - 24);
  for (let cursor = lows.length - 1; cursor >= 1; cursor -= 1) {
    if (lows[cursor].price > lows[cursor - 1].price) return { price: lows[cursor].price, origin: lows[cursor - 1].price };
  }
  return null;
}

function latestLowerHigh(candles: Candle[], index: number): { price: number; origin: number } | null {
  const highs = detectSwings(candles, 1).filter((swing) => swing.kind === "high" && swing.index + 1 < index && swing.index > index - 24);
  for (let cursor = highs.length - 1; cursor >= 1; cursor -= 1) {
    if (highs[cursor].price < highs[cursor - 1].price) return { price: highs[cursor].price, origin: highs[cursor - 1].price };
  }
  return null;
}

function liquiditySweepReversals(
  candles: Candle[],
  input: { levels: LiquidityLevel[]; gaps: Gap[]; zones: Zone[]; nowSec: number; range?: DealingRange | null; vwap?: VwapPoint[]; orbs?: Orb[] },
  swings: Swing[],
) {
  const found: Signal[] = [];
  let lastSell = -SWEEP_GAP;
  let lastBuy = -SWEEP_GAP;
  for (let index = 20; index < candles.length; index += 1) {
    const candle = candles[index];
    if (!candle.closed) continue;
    const eq = causalEquilibrium(swings, index);
    if (eq === null) continue;
    const volatility = atr(candles.slice(0, index + 1));
    if (!(volatility > 0)) continue;
    if (index - lastSell >= SWEEP_GAP) {
      const signal = confirmedSweep(candles, input, swings, index, "sell", eq, volatility);
      if (signal) {
        found.push(signal);
        lastSell = index + SWEEP_GAP;
      }
    }
    if (index - lastBuy >= SWEEP_GAP) {
      const signal = confirmedSweep(candles, input, swings, index, "buy", eq, volatility);
      if (signal) {
        found.push(signal);
        lastBuy = index + SWEEP_GAP;
      }
    }
  }
  return found;
}

/**
 * Confirmation is two closed candles. The first rejects the sweep.
 * A later candle must then close through the nearest higher-low (sells)
 * or lower-high (buys). The entry is that second candle. One candle doing
 * both jobs is not enough.
 */
function confirmedSweep(
  candles: Candle[],
  input: { levels: LiquidityLevel[]; gaps: Gap[]; zones: Zone[]; nowSec: number; range?: DealingRange | null; vwap?: VwapPoint[]; orbs?: Orb[] },
  swings: Swing[],
  index: number,
  direction: "buy" | "sell",
  eq: number,
  volatility: number,
) {
  const rejection = candles[index];
  const zones = strongZones(input, candles, swings, index, direction, eq);
  const swept = zones.find((zone) => (direction === "sell" ? rejection.high > zone.high : rejection.low < zone.low));
  if (!swept) return null;
  const rejected = direction === "sell" ? rejection.close < swept.high : rejection.close > swept.low;
  if (!rejected) return null;
  const sweptLevel = direction === "sell" ? swept.high : swept.low;
  for (let cursor = index + 1; cursor < Math.min(candles.length, index + 7); cursor += 1) {
    const confirm = candles[cursor];
    if (!confirm.closed) return null;
    const pivot = direction === "sell" ? latestHigherLow(candles, cursor) : latestLowerHigh(candles, cursor);
    if (!pivot) continue;
    const broke = direction === "sell" ? confirm.close < pivot.price : confirm.close > pivot.price;
    const stillOut = direction === "sell" ? confirm.close < sweptLevel : confirm.close > sweptLevel;
    if (!broke || !stillOut) continue;
    const slice = candles.slice(index, cursor + 1);
    const extreme = direction === "sell" ? Math.max(...slice.map((item) => item.high)) : Math.min(...slice.map((item) => item.low));
    const stretched = Math.abs(extreme - eq) >= STRETCH_ATR * volatility || Math.abs(extreme - pivot.origin) >= STRETCH_ATR * volatility;
    if (!stretched) return null;
    const buffer = Math.max(0.5, volatility * 0.15);
    const stop = money(direction === "sell" ? extreme + buffer : extreme - buffer);
    const targets = selectTargets(chartAnchors(input, direction, confirm.close), direction, confirm.close, stop);
    return makeSignal(
      {
        id: `liq-${direction}-${rejection.time}`,
        session: sessionAt(confirm.time, input.nowSec),
        direction,
        kind: "liqSweep",
        time: confirm.time,
        entry: confirm.close,
        stop,
        targets,
        trend: direction === "buy" ? "down" : "up",
      },
      candles,
      1,
    );
  }
  return null;
}

function sessionAt(time: number, nowSec: number): SessionId {
  const windows = windowsAround(Math.max(time, nowSec), 3, 1)
    .filter((window) => time >= window.start && time < window.end)
    .sort((a, b) => b.start - a.start);
  return windows[0]?.id ?? "usMorning";
}

const LIQUIDITY_KINDS = new Set<LiquidityLevel["kind"]>(["pdh", "pdl", "sessionHigh", "sessionLow", "h4High", "h4Low", "eqHigh", "eqLow"]);

function structureHolds(swings: Swing[], direction: "buy" | "sell", from: number, until: number) {
  const after = swings.filter((swing) => swing.time > from && swing.time <= until);
  const highs = after.filter((swing) => swing.kind === "high");
  const lows = after.filter((swing) => swing.kind === "low");
  if (direction === "buy") {
    for (let index = 1; index < highs.length; index += 1) if (highs[index].price < highs[index - 1].price) return false;
    for (let index = 1; index < lows.length; index += 1) if (lows[index].price < lows[index - 1].price) return false;
    return true;
  }
  for (let index = 1; index < highs.length; index += 1) if (highs[index].price > highs[index - 1].price) return false;
  for (let index = 1; index < lows.length; index += 1) if (lows[index].price > lows[index - 1].price) return false;
  return true;
}

function opposingBreak(events: StructureEvent[], direction: "buy" | "sell", from: number, until: number) {
  const against = direction === "buy" ? "down" : "up";
  return events.some((event) => event.kind === "CHoCH" && event.direction === against && event.time > from && event.time <= until);
}

function vwapAllows(vwap: VwapPoint[], direction: "buy" | "sell", time: number, close: number) {
  const point = [...vwap].reverse().find((item) => item.time <= time);
  if (!point) return true;
  return direction === "buy" ? close >= point.value : close <= point.value;
}

/** Next pure liquidity level at least $2 past TP3. Not a gap, VWAP, or an R multiple. */
export function nextLiquidityTarget(
  levels: LiquidityLevel[],
  swings: Swing[],
  direction: "buy" | "sell",
  tp3: number,
  entry: number,
  stop: number,
  until: number,
): SignalTarget | null {
  const sign = direction === "buy" ? 1 : -1;
  const pool: SignalTarget[] = [];
  for (const level of levels) {
    if (!LIQUIDITY_KINDS.has(level.kind) || level.formedAt > until) continue;
    if ((level.price - tp3) * sign < 2 - 1e-6) continue;
    pool.push({
      price: money(level.price),
      rr: money(Math.abs(level.price - entry) / Math.abs(entry - stop)),
      source: "liquidity",
      kind: level.kind,
      session: level.session,
    });
  }
  for (const swing of swings) {
    if (swing.time > until) continue;
    if (direction === "buy" && swing.kind !== "high") continue;
    if (direction === "sell" && swing.kind !== "low") continue;
    if ((swing.price - tp3) * sign < 2 - 1e-6) continue;
    pool.push({
      price: money(swing.price),
      rr: money(Math.abs(swing.price - entry) / Math.abs(entry - stop)),
      source: "liquidity",
      swing: swing.kind,
    });
  }
  pool.sort((a, b) => (a.price - b.price) * sign);
  return pool[0] ?? null;
}

/**
 * After TP3, keep the trade open only when the closed candles still trend.
 * The stop then trails to TP2 and TP4 is the next liquidity level.
 */
export function extendSignal(
  signal: Signal,
  candles: Candle[],
  events: StructureEvent[],
  swings: Swing[],
  levels: LiquidityLevel[],
  vwap: VwapPoint[] = [],
): Signal {
  if (signal.targets.length < 3 || signal.tpHit < 3 || signal.stopHitAt !== undefined || signal.status === "unclear") return signal;
  const tp3 = signal.targets[2];
  const tp2 = signal.targets[1];
  if (!tp3 || !tp2) return signal;
  const hitTime = signal.targetHitAt[2];
  const hitCandle = candles.find((candle) => candle.closed && candle.time === hitTime);
  if (!hitCandle) return signal;
  const closedBeyond = signal.direction === "buy" ? hitCandle.close >= tp3.price : hitCandle.close <= tp3.price;
  const trailWouldHaveFailed = signal.direction === "buy" ? hitCandle.low <= tp2.price : hitCandle.high >= tp2.price;
  if (
    !closedBeyond ||
    trailWouldHaveFailed ||
    opposingBreak(events, signal.direction, signal.time, hitCandle.time) ||
    !structureHolds(swings, signal.direction, signal.time, hitCandle.time) ||
    !vwapAllows(vwap, signal.direction, hitCandle.time, hitCandle.close)
  ) {
    return signal;
  }
  const trail = tp2.price;
  const tp4 = nextLiquidityTarget(levels, swings, signal.direction, tp3.price, signal.entry, trail, hitCandle.time);
  if (!tp4) return signal;
  const extended: Signal = {
    ...signal,
    extended: true,
    stop: trail,
    targets: [...signal.targets.slice(0, 3), tp4],
    status: "target",
    stopHitAt: undefined,
    stoppedLater: false,
  };
  for (const candle of candles) {
    if (!candle.closed || candle.time <= hitCandle.time) continue;
    const stopHit = extended.direction === "buy" ? candle.low <= trail : candle.high >= trail;
    const reached = extended.direction === "buy" ? candle.high >= tp4.price : candle.low <= tp4.price;
    const broke = opposingBreak(events, extended.direction, hitCandle.time, candle.time) && events.some((event) => event.time === candle.time && event.kind === "CHoCH");
    if (reached && !stopHit) {
      extended.tpHit = 4;
      extended.targetHitAt = [...extended.targetHitAt, candle.time];
      extended.extensionExit = "tp4";
      extended.exitTime = candle.time;
      extended.status = "target";
      return extended;
    }
    if (stopHit || broke) {
      extended.extensionExit = "trail";
      extended.exitTime = candle.time;
      extended.status = "target";
      if (stopHit) {
        extended.stopHitAt = candle.time;
        extended.stoppedLater = true;
      }
      return extended;
    }
  }
  return extended;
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
