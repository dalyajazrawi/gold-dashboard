import { findSetups } from "./entries";
import type { ObFvgSetup } from "./ob-fvg-bos";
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

/** First target has to clear the entry by at least this many dollars, and by half the risk. */
const MIN_TP1_DOLLARS = 3;
const MIN_TP1_R = 0.5;
/** Later targets sit at least one R apart. A strong trend uses the wider of that and 1.5 ATR. */
const TARGET_GAP_R = 1;
const STRONG_GAP_ATR = 1.5;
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
 * TP1 is the nearest zone at least max($3, 0.5R) beyond the entry.
 * Each later target is at least about 1R past the previous one. In a strong trend
 * that gap is the wider of 1R and 1.5 ATR, so the trade aims at the farther pools.
 * Levels within $1.50 belong to one zone. R multiples are used when that
 * direction has no zone far enough to be a target.
 */
export function selectTargets(
  anchors: Anchor[],
  direction: "buy" | "sell",
  entry: number,
  stop: number,
  options?: { strong?: boolean; atr?: number },
): SignalTarget[] {
  const risk = Math.abs(entry - stop);
  const sign = direction === "buy" ? 1 : -1;
  const beyond = anchors
    .filter((anchor) => Number.isFinite(anchor.price) && (anchor.price - entry) * sign > 1e-6)
    .sort((a, b) => (a.price - b.price) * sign);
  if (!beyond.length) {
    const step = Math.max(risk, MIN_TP1_DOLLARS);
    return [1, 2, 3].map((multiple) => ({
      price: money(entry + sign * multiple * step),
      rr: risk > 0 ? money((multiple * step) / risk) : multiple,
      source: "r" as const,
    }));
  }
  const minTp1 = Math.max(MIN_TP1_DOLLARS, MIN_TP1_R * risk);
  const gap = Math.max(risk * TARGET_GAP_R, options?.strong ? (options.atr ?? 0) * STRONG_GAP_ATR : 0);
  const eligible = beyond.filter((anchor) => (anchor.price - entry) * sign + 1e-9 >= minTp1);
  const zones: Anchor[] = [];
  let cluster = Number.NaN;
  for (const anchor of eligible) {
    if (zones.length && Math.abs(anchor.price - cluster) <= MERGE_GAP + 1e-9) {
      cluster = anchor.price;
      continue;
    }
    const previous = zones[zones.length - 1];
    if (previous && Math.abs(anchor.price - previous.price) + 1e-9 < gap) {
      cluster = anchor.price;
      continue;
    }
    zones.push(anchor);
    cluster = anchor.price;
    if (zones.length === 3) break;
  }
  if (!zones.length) {
    const step = Math.max(risk, MIN_TP1_DOLLARS);
    return [1, 2, 3].map((multiple) => ({
      price: money(entry + sign * multiple * step),
      rr: risk > 0 ? money((multiple * step) / risk) : multiple,
      source: "r" as const,
    }));
  }
  return zones.map((anchor) => ({
    price: money(anchor.price),
    rr: risk > 0 ? money(Math.abs(anchor.price - entry) / risk) : 0,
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
  options?: { fixedStop?: boolean; strong?: boolean; atr?: number },
) {
  const anchors = chartAnchors(input, direction, entry);
  const preview = selectTargets(anchors, direction, entry, Math.max(Math.abs(entry - structural), MIN_STOP), options);
  const stop = options?.fixedStop
    ? money(structural)
    : chooseStop(direction, entry, structural, preview.find((item) => item.source === "liquidity")?.price ?? null);
  return { stop, targets: selectTargets(anchors, direction, entry, stop, options) };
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
    const piercedStop = signal.direction === "buy" ? candle.low <= signal.stop : candle.high >= signal.stop;
    const stopHit = piercedStop && (candle.closed || tpHit >= 1);
    let advanced = false;
    while (tpHit < signal.targets.length) {
      const target = signal.targets[tpHit];
      const hit = signal.direction === "buy" ? candle.high >= target.price : candle.low <= target.price;
      if (!hit) break;
      if (!candle.closed && piercedStop && tpHit === 0) break;
      if (stopHit && tpHit === 0) {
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
      status = "stopped";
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

function freezePlan(prior: Signal, signal: Signal): Signal {
  if (prior.extended && !signal.extended && signal.extensionExit !== "trail" && signal.stopHitAt === undefined) return prior;
  if (!samePlan(prior, signal)) return prior;
  const extra = signal.targets.slice(prior.targets.length);
  return {
    ...signal,
    entry: prior.entry,
    targets: extra.length ? [...prior.targets, ...extra] : prior.targets,
    stop: signal.stop,
  };
}

/** Re-read hits on the frozen prices. A hit or a stop is never forgotten. */
function replayProgress(frozen: Signal, candles?: Candle[]): Signal {
  if (!candles?.length) return frozen;
  const replay: Signal = {
    ...frozen,
    tpHit: 0,
    targetHitAt: [],
    status: "active",
    stoppedLater: false,
    stopHitAt: undefined,
    exitTime: undefined,
    extensionExit: undefined,
  };
  settle(replay, candles);
  replay.extended = frozen.extended;
  if (!replay.extensionExit) replay.extensionExit = frozen.extensionExit;
  if (replay.stopHitAt === undefined && frozen.stopHitAt !== undefined) {
    replay.stopHitAt = frozen.stopHitAt;
    replay.status = frozen.status;
    replay.stoppedLater = frozen.stoppedLater;
    replay.exitTime = frozen.exitTime;
    replay.extensionExit = frozen.extensionExit;
  }
  if (replay.status !== "unclear" && replay.stopHitAt === undefined && frozen.tpHit > replay.tpHit) {
    replay.tpHit = frozen.tpHit;
    replay.targetHitAt = frozen.targetHitAt;
    replay.status = frozen.tpHit > 0 ? "target" : frozen.status;
    replay.exitTime = frozen.exitTime;
  }
  return replay;
}

/**
 * Keep a signal after it has been emitted. Targets stay at the prices from the
 * first time that signal was seen. Later refreshes can add a hit, including on
 * the forming candle, and cannot take one away.
 */
export function stabilizeSignals(previous: Signal[], computed: Signal[], candles?: Candle[]): Signal[] {
  const priorById = new Map(previous.map((signal) => [signal.id, signal]));
  const merged: Signal[] = [];
  const seen = new Set<string>();
  for (const signal of computed) {
    const prior = priorById.get(signal.id);
    merged.push(replayProgress(prior ? freezePlan(prior, signal) : signal, candles));
    seen.add(signal.id);
  }
  for (const prior of previous) {
    if (!seen.has(prior.id)) merged.push(replayProgress(prior, candles));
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

export type ZoneSkip = {
  time: number;
  direction: "buy" | "sell";
  trigger: "sweep" | "ob" | "fvg" | "consolidation";
  entry: number;
  stop: number;
  distance: number;
  reason: "stop" | "trend";
};

export function buildSignals(input: {
  fine: Candle[];
  /** Closed 1-minute bars used only to confirm a zone. */
  minute?: Candle[];
  /** Chart candles. The order-block engine reads these, because they are the candles on screen. */
  chart?: Candle[];
  engine?: "v13" | "obfvg";
  obSetups?: ObFvgSetup[];
  levels: LiquidityLevel[];
  zones: Zone[];
  gaps: Gap[];
  events: StructureEvent[];
  /** Kept so older callers still compile. The zone cycle does not read it. */
  htfEvents?: StructureEvent[];
  nowSec: number;
  range?: DealingRange | null;
  vwap?: VwapPoint[];
  orbs?: Orb[];
  zoneSkips?: ZoneSkip[];
}): Signal[] {
  const useBlocks = input.engine === "obfvg";
  const candles = (useBlocks && input.minute?.length ? input.minute : useBlocks ? input.chart ?? input.fine : input.fine).filter((candle) => Number.isFinite(candle.close));
  const setups = useBlocks
    ? (input.obSetups ?? []).map((setup) => ({ ...setup, wick: setup.stop }))
    : findSetups(candles, input.minute ?? []);
  const signals: Signal[] = [];
  for (const setup of setups) {
    const open = signals[signals.length - 1];
    if (useBlocks && open && !tradeFinished(open)) continue;
    const handingOff = !useBlocks && Boolean(open && !tradeFinished(open));
    if (handingOff && open) {
      const reached = open.targetHitAt[0];
      if (setup.direction === open.direction || reached === undefined || setup.time < reached) continue;
    } else if (open?.exitTime !== undefined && setup.time <= open.exitTime) {
      continue;
    }
    const signal = makeSignal(
      {
        id: `zone-${setup.direction}-${setup.time}`,
        session: setup.session,
        direction: setup.direction,
        kind: "zone",
        time: setup.time,
        entry: setup.entry,
        stop: setup.stop,
        targets: setup.targets,
        trend: useBlocks && "withTrend" in setup && setup.withTrend ? (setup.direction === "buy" ? "up" : "down") : "flat",
        trigger: setup.trigger,
      },
      candles,
      0,
    );
    if (!signal) continue;
    if (handingOff && open) {
      const prior = candles.filter((candle) => candle.time < setup.time);
      open.tpHit = 0;
      open.targetHitAt = [];
      open.status = "active";
      open.stoppedLater = false;
      open.stopHitAt = undefined;
      open.exitTime = undefined;
      open.extensionExit = undefined;
      settle(open, prior);
      open.exitTime = setup.time;
      if (open.status === "active") open.status = open.tpHit > 0 ? "target" : "stopped";
    }
    signals.push(signal);
  }
  return signals.sort((a, b) => b.time - a.time);
}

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

const LIQUIDITY_KINDS = new Set<LiquidityLevel["kind"]>(["pdh", "pdl", "sessionHigh", "sessionLow", "h4High", "h4Low", "eqHigh", "eqLow"]);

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
