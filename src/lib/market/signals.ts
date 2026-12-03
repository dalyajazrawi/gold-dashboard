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
/** First target has to clear the entry by at least this many dollars, and by half the risk. */
const MIN_TP1_DOLLARS = 3;
const MIN_TP1_R = 0.5;
/** Later targets sit at least one R apart. A strong trend uses the wider of that and 1.5 ATR. */
const TARGET_GAP_R = 1;
const STRONG_GAP_ATR = 1.5;
/** Prices this close are the same zone, so the trade does not stop twice inside it. */
const MERGE_GAP = 1.5;
/**
 * A zone entry may travel as far as the first IFVG or internal CHoCH, and at
 * least 1.2 ATR, but never more than half the path from the sweep to the next pool.
 */
/** A zone entry is ignored when the stop would sit more than $4 from the close. */
const MAX_ZONE_RISK = 4;
/** The first 1-minute IFVG or CHoCH has to print within half an hour of the wick. */
const SWEEP_FOLLOW = 30 * 60;
/** A retest of the reversal gap can arrive after that first window. */
const RETEST_FOLLOW = 90 * 60;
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
    const stopHit = candle.closed && piercedStop;
    let advanced = false;
    while (tpHit < signal.targets.length) {
      const target = signal.targets[tpHit];
      const hit = signal.direction === "buy" ? candle.high >= target.price : candle.low <= target.price;
      if (!hit) break;
      if (!candle.closed && piercedStop) break;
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

function resample(candles: Candle[], seconds: number, until: number): Candle[] {
  const buckets = new Map<number, Candle>();
  for (const candle of candles) {
    if (!candle.closed || candle.time > until) continue;
    const key = Math.floor(candle.time / seconds) * seconds;
    const bar = buckets.get(key);
    if (!bar) {
      buckets.set(key, { ...candle, time: key, volume: candle.volume });
      continue;
    }
    bar.high = Math.max(bar.high, candle.high);
    bar.low = Math.min(bar.low, candle.low);
    bar.close = candle.close;
    bar.volume += candle.volume;
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/** 15-minute and 1-hour structure, confirmed by the yellow session VWAP when it agrees. */
function marketBias(candles: Candle[], vwap: VwapPoint[] | undefined, time: number, close: number): Trend {
  const quarter = readStructure(resample(candles, 15 * 60, time), 2).trend;
  const hour = readStructure(resample(candles, 60 * 60, time), 2).trend;
  let down = 0;
  let up = 0;
  if (hour === "down") down += 1;
  if (hour === "up") up += 1;
  if (quarter === "down") down += 1;
  if (quarter === "up") up += 1;
  const points = (vwap ?? []).filter((point) => point.time <= time);
  const latest = points[points.length - 1];
  const earlier = [...points].reverse().find((point) => latest && latest.time - point.time >= 30 * 60);
  if (latest && earlier) {
    const slope = latest.value - earlier.value;
    if (slope <= -0.4 && close < latest.value) down += 1;
    if (slope >= 0.4 && close > latest.value) up += 1;
  }
  if (down > up) return "down";
  if (up > down) return "up";
  return "flat";
}

function againstTrend(trend: Trend, direction: "buy" | "sell") {
  return (trend === "down" && direction === "buy") || (trend === "up" && direction === "sell");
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
  /** Closed 1-minute bars used only to confirm a 5-minute sweep. */
  minute?: Candle[];
  levels: LiquidityLevel[];
  zones: Zone[];
  gaps: Gap[];
  events: StructureEvent[];
  /** Higher-timeframe breaks. Counter-trend trades are judged against this bias. */
  htfEvents?: StructureEvent[];
  nowSec: number;
  range?: DealingRange | null;
  vwap?: VwapPoint[];
  orbs?: Orb[];
  zoneSkips?: ZoneSkip[];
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
        const placed = placeTargets(input, direction, breakout.close, structural, { fixedStop: true });
        const distance = Math.abs(breakout.close - structural);
        const trend = marketBias(candles, input.vwap, breakout.time, breakout.close);
        if (distance > MAX_ZONE_RISK + 1e-9 || againstTrend(trend, direction)) {
          input.zoneSkips?.push({
            time: breakout.time,
            direction,
            trigger: "orb",
            entry: breakout.close,
            stop: placed.stop,
            distance,
            reason: againstTrend(trend, direction) ? "trend" : "stop",
          });
        } else {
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
              trend,
            },
            candles,
            1,
          );
          if (signal) signals.push(signal);
        }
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
      const trend = marketBias(candles, input.vwap, candle.time, candle.close);
      if (againstTrend(trend, direction)) {
        input.zoneSkips?.push({
          time: candle.time,
          direction,
          trigger: "sweep",
          entry: candle.close,
          stop: placed.stop,
          distance: Math.abs(candle.close - placed.stop),
          reason: "trend",
        });
        continue;
      }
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
          trend,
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
      const trend = marketBias(candles, input.vwap, retest.time, retest.entry);
      if (againstTrend(trend, retest.direction)) {
        input.zoneSkips?.push({
          time: retest.time,
          direction: retest.direction,
          trigger: "sweep",
          entry: retest.entry,
          stop: placed.stop,
          distance: Math.abs(retest.entry - placed.stop),
          reason: "trend",
        });
      } else {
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
          trend,
          retest: retest.retest,
        },
        candles,
      );
      if (signal) signals.push(signal);
      }
    }
  }

  const structure = readStructure(candles, 3);
  signals.push(...zoneReactions(candles, input.minute ?? [], input, structure.swings));
  return signals.map((signal) => extendSignal(signal, candles, structure.events, structure.swings, input.levels, input.vwap ?? [])).sort((a, b) => b.time - a.time);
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

const MINOR_PIVOT = 1;
const MINOR_BARS = 12;
const EXTREME = 0.75;
const ZONE_STOP_MIN = 2.5;
const ZONE_STOP_MAX = 3.5;
const STRONG_KINDS = new Set<LiquidityLevel["kind"]>(["pdh", "pdl", "sessionHigh", "sessionLow", "h4High", "h4Low", "eqHigh", "eqLow"]);

type ZoneHit = { key: string; edge: number; extreme: number; strong: boolean };

function biasBefore(events: StructureEvent[], htf: StructureEvent[] | undefined, time: number): Trend {
  let trend: Trend = "flat";
  for (const event of events) {
    if (event.time >= time) break;
    trend = event.direction;
  }
  if (trend !== "flat") return trend;
  return trendAt(htf ?? [], time);
}

function sessionAt(time: number, nowSec: number): SessionId {
  const windows = windowsAround(Math.max(time, nowSec), 3, 1)
    .filter((window) => time >= window.start && time < window.end)
    .sort((a, b) => b.start - a.start);
  return windows[0]?.id ?? "usMorning";
}

function causalRange(swings: Swing[], index: number) {
  let high: number | null = null;
  let low: number | null = null;
  for (const swing of swings) {
    if (swing.index + 3 > index) continue;
    if (swing.kind === "high") high = swing.price;
    else low = swing.price;
  }
  if (high === null || low === null || !(high > low)) return null;
  return { high, low };
}

/** Most recent 1-bar or 2-bar fractal of the push into the sweep. Known only after it confirms. */
function internalBreak(oneBar: Swing[], twoBar: Swing[], index: number, direction: "buy" | "sell", fromTime: number, close: number) {
  const kind = direction === "sell" ? "low" : "high";
  let swing: Swing | null = null;
  for (const item of oneBar) {
    if (item.kind !== kind || item.time < fromTime || item.index + 1 >= index || item.index <= index - 40) continue;
    if (!swing || item.index > swing.index) swing = item;
  }
  for (const item of twoBar) {
    if (item.kind !== kind || item.time < fromTime || item.index + 2 >= index || item.index <= index - 40) continue;
    if (!swing || item.index > swing.index) swing = item;
  }
  if (!swing) return false;
  return direction === "sell" ? close < swing.price : close > swing.price;
}

/**
 * The chart calls a gap an IFVG only when a later close goes through it
 * before a wick merely fills it. Sells invert a bullish gap; buys invert a bearish one.
 */
function invertsGap(candles: Candle[], index: number, direction: "buy" | "sell", volatility: number, lookback = 40) {
  const minGap = Math.max(volatility * 0.08, 0.3);
  const want = direction === "sell" ? "up" : "down";
  const close = candles[index].close;
  for (let cursor = Math.max(2, index - lookback); cursor < index; cursor += 1) {
    const left = candles[cursor - 2];
    const right = candles[cursor];
    if (!left?.closed || !right.closed) continue;
    let low = 0;
    let high = 0;
    let dir: "up" | "down" | null = null;
    if (right.low - left.high >= minGap) {
      dir = "up";
      low = left.high;
      high = right.low;
    } else if (left.low - right.high >= minGap) {
      dir = "down";
      low = right.high;
      high = left.low;
    }
    if (dir !== want) continue;
    let skipped = false;
    for (let later = cursor + 1; later < index; later += 1) {
      const bar = candles[later];
      if (dir === "up" ? bar.close < low || bar.low <= low : bar.close > high || bar.high >= high) skipped = true;
    }
    if (skipped) continue;
    if (dir === "up" ? close < low : close > high) return true;
  }
  return false;
}

function openBands(candles: Candle[], index: number, minGap: number) {
  const bands: { dir: "up" | "down"; low: number; high: number; index: number }[] = [];
  const from = Math.max(2, index - 40);
  for (let cursor = from; cursor < index; cursor += 1) {
    const left = candles[cursor - 2];
    const right = candles[cursor];
    if (!right.closed || !left.closed) continue;
    let band: { dir: "up" | "down"; low: number; high: number } | null = null;
    if (right.low - left.high >= minGap) band = { dir: "up", low: left.high, high: right.low };
    else if (left.low - right.high >= minGap) band = { dir: "down", low: right.high, high: left.low };
    if (!band) continue;
    let dead = false;
    for (let later = cursor + 1; later < index; later += 1) {
      const bar = candles[later];
      if (band.dir === "up" && (bar.close < band.low || bar.low <= band.low)) dead = true;
      if (band.dir === "down" && (bar.close > band.high || bar.high >= band.high)) dead = true;
      if (dead) break;
    }
    if (!dead) bands.push({ ...band, index: cursor });
  }
  const withBalance = [...bands];
  for (let left = 0; left < bands.length; left += 1) {
    for (let right = left + 1; right < bands.length && bands[right].index - bands[left].index <= 30; right += 1) {
      if (bands[left].dir === bands[right].dir) continue;
      const low = Math.max(bands[left].low, bands[right].low);
      const high = Math.min(bands[left].high, bands[right].high);
      if (high - low > 0.2) withBalance.push({ dir: bands[right].dir, low, high, index: bands[right].index });
    }
  }
  return withBalance;
}

function reactionZone(
  input: { levels: LiquidityLevel[]; orbs?: Orb[] },
  candles: Candle[],
  minor: Swing[],
  index: number,
  direction: "buy" | "sell",
  volatility: number,
): ZoneHit | null {
  const candle = candles[index];
  const extreme = direction === "buy" ? candle.low : candle.high;
  const hits: ZoneHit[] = [];
  const add = (key: string, edge: number, strong: boolean) => {
    const took = direction === "buy" ? extreme < edge : extreme > edge;
    if (!took) return;
    hits.push({ key, edge, extreme, strong });
  };
  for (const level of input.levels) {
    if (level.formedAt >= candle.time) continue;
    const sellSide = level.side === "sell";
    if (direction === "buy" ? !sellSide : sellSide) continue;
    add(`lvl-${level.id}`, level.price, STRONG_KINDS.has(level.kind));
  }
  for (const swing of minor) {
    const wanted = direction === "buy" ? "low" : "high";
    if (swing.kind !== wanted || swing.index + MINOR_PIVOT >= index || swing.index <= index - MINOR_BARS) continue;
    add(`sw-${swing.time}`, swing.price, false);
  }
  for (const band of openBands(candles, index, Math.max(volatility * 0.08, 0.3))) {
    const edge = direction === "buy" ? band.low : band.high;
    if (direction === "buy" && band.dir !== "up") continue;
    if (direction === "sell" && band.dir !== "down") continue;
    add(`band-${band.index}-${band.low.toFixed(2)}`, edge, false);
  }
  for (const orb of input.orbs ?? []) {
    if (candle.time <= orb.end) continue;
    add(`orb-${orb.id}`, direction === "buy" ? orb.low : orb.high, false);
  }
  hits.sort((a, b) => Math.abs(a.edge - extreme) - Math.abs(b.edge - extreme) || Number(b.strong) - Number(a.strong));
  const nearest = hits[0];
  if (!nearest) return null;
  return hits.find((hit) => hit.strong && Math.abs(hit.edge - extreme) <= Math.abs(nearest.edge - extreme) + 1.5) ?? nearest;
}

function atStrongExtreme(zone: ZoneHit, direction: "buy" | "sell", range: { high: number; low: number } | null) {
  if (!zone.strong || !range) return false;
  const span = range.high - range.low;
  if (!(span > 0)) return false;
  const position = (zone.extreme - range.low) / span;
  return direction === "sell" ? position >= EXTREME : position <= 1 - EXTREME;
}

function oppositePool(
  input: { levels: LiquidityLevel[]; zones: Zone[]; gaps: Gap[]; range?: DealingRange | null; vwap?: VwapPoint[]; orbs?: Orb[] },
  direction: "buy" | "sell",
  extreme: number,
) {
  const sign = direction === "buy" ? 1 : -1;
  const pools = chartAnchors(input, direction, extreme)
    .filter((anchor) => (anchor.price - extreme) * sign >= MIN_TP1_DOLLARS)
    .sort((a, b) => (a.price - b.price) * sign);
  return pools[0]?.price ?? null;
}

function zoneStop(direction: "buy" | "sell", extreme: number, volatility: number) {
  const buffer = Math.min(ZONE_STOP_MAX, Math.max(ZONE_STOP_MIN, volatility * 0.5));
  return direction === "sell" ? extreme + buffer : extreme - buffer;
}

function stopTooWide(close: number, stop: number) {
  return Math.abs(close - stop) > MAX_ZONE_RISK + 1e-9;
}

type MinuteGap = { low: number; high: number; index: number };

/** Bearish gaps after a swept high, bullish gaps after a swept low, including a gap that has just been inverted. */
function reversalGaps(minute: Candle[], index: number, direction: "buy" | "sell", volatility: number, fromTime: number) {
  const minGap = Math.max(volatility * 0.08, 0.3);
  const found: MinuteGap[] = [];
  for (let cursor = Math.max(2, index - 40); cursor < index; cursor += 1) {
    const left = minute[cursor - 2];
    const right = minute[cursor];
    if (!left?.closed || !right.closed || right.time < fromTime) continue;
    let low = 0;
    let high = 0;
    let dir: "up" | "down" | null = null;
    if (right.low - left.high >= minGap) {
      dir = "up";
      low = left.high;
      high = right.low;
    } else if (left.low - right.high >= minGap) {
      dir = "down";
      low = right.high;
      high = left.low;
    }
    if (!dir) continue;
    const want = direction === "sell" ? "down" : "up";
    let inverted = false;
    let dead = false;
    for (let later = cursor + 1; later < index; later += 1) {
      const bar = minute[later];
      if (dir === "up") {
        if (bar.close < low) inverted = true;
        if (bar.close > high && inverted) dead = true;
      } else if (bar.close > high) inverted = true;
      else if (bar.close < low && inverted) dead = true;
    }
    const reversal = dir === want || inverted;
    if (!reversal || dead) continue;
    found.push({ low, high, index: cursor });
  }
  return found;
}

function retestsGap(bar: Candle, gap: MinuteGap, direction: "buy" | "sell") {
  const tradedIn = bar.high >= gap.low && bar.low <= gap.high;
  const respects = direction === "sell" ? bar.close < gap.high : bar.close > gap.low;
  return tradedIn && respects;
}

function trendIsStrong(major: Swing[], index: number, direction: "buy" | "sell", bias: Trend, higher: Trend, volatility: number) {
  const range = causalRange(major, index);
  const impulse = range && volatility > 0 ? (range.high - range.low) / volatility : 0;
  const aligned = direction === "buy" ? higher === "up" || (higher === "flat" && bias === "up") : higher === "down" || (higher === "flat" && bias === "down");
  return aligned && impulse >= 2;
}

export type ZoneSkip = {
  time: number;
  direction: "buy" | "sell";
  trigger: "ifvg" | "choch" | "retest" | "orb" | "sweep";
  entry: number;
  stop: number;
  distance: number;
  reason: "stop" | "trend";
};

/**
 * All-day reactions. The sweep is a 5-minute wick. The entry is the first
 * closed 1-minute IFVG, internal swing break, or retest of the reversal gap.
 * Anything whose stop would sit more than $4 from that close is ignored.
 */
function minuteTrigger(
  minute: Candle[],
  oneBar: Swing[],
  twoBar: Swing[],
  sweepTime: number,
  direction: "buy" | "sell",
  edge: number,
  extreme: number,
  volatility: number,
  skips: ZoneSkip[],
) {
  const pushFrom = sweepTime - SWEEP_FOLLOW;
  const stop = zoneStop(direction, extreme, volatility);
  let swept = false;
  let tookFirst = false;
  let notedRetest = false;
  for (let index = 0; index < minute.length; index += 1) {
    const bar = minute[index];
    if (!bar.closed || bar.time < sweepTime || bar.time > sweepTime + RETEST_FOLLOW) continue;
    if (direction === "sell" ? bar.high >= edge : bar.low <= edge) swept = true;
    if (!swept) continue;
    const oneMinute = atr(minute.slice(Math.max(0, index - 40), index + 1));
    const gapVol = oneMinute > 0 ? oneMinute : volatility;
    const inWindow = bar.time <= sweepTime + SWEEP_FOLLOW;
    const gap = inWindow && invertsGap(minute, index, direction, gapVol);
    const broke = inWindow && internalBreak(oneBar, twoBar, index, direction, pushFrom, bar.close);
    const reversed = direction === "sell" ? bar.close < edge : bar.close > edge;
    const throughStop = direction === "sell" ? bar.high >= stop : bar.low <= stop;
    if (!tookFirst && (gap || broke) && reversed) {
      tookFirst = true;
      const distance = Math.abs(bar.close - stop);
      if (!throughStop && !stopTooWide(bar.close, stop)) {
        return { time: bar.time, close: bar.close, trigger: gap ? ("ifvg" as const) : ("choch" as const), stop };
      }
      if (stopTooWide(bar.close, stop)) skips.push({ time: bar.time, direction, trigger: gap ? "ifvg" : "choch", entry: bar.close, stop, distance, reason: "stop" });
    }
    if (!reversed || throughStop) continue;
    const retest = reversalGaps(minute, index, direction, gapVol, sweepTime).some((item) => retestsGap(bar, item, direction));
    if (!retest) continue;
    const distance = Math.abs(bar.close - stop);
    if (stopTooWide(bar.close, stop)) {
      if (!notedRetest) skips.push({ time: bar.time, direction, trigger: "retest", entry: bar.close, stop, distance, reason: "stop" });
      notedRetest = true;
      continue;
    }
    return { time: bar.time, close: bar.close, trigger: "retest" as const, stop };
  }
  return null;
}

function zoneReactions(
  candles: Candle[],
  minute: Candle[],
  input: {
    levels: LiquidityLevel[];
    zones: Zone[];
    gaps: Gap[];
    events: StructureEvent[];
    htfEvents?: StructureEvent[];
    nowSec: number;
    range?: DealingRange | null;
    vwap?: VwapPoint[];
    orbs?: Orb[];
    zoneSkips?: ZoneSkip[];
  },
  major: Swing[],
) {
  const minor = detectSwings(candles, MINOR_PIVOT);
  const oneBar = minute.length ? detectSwings(minute, 1) : [];
  const twoBar = minute.length ? detectSwings(minute, 2) : [];
  const found: Signal[] = [];
  let resumeAt = 0;
  let lastKey = "";
  let lastIndex = -1;
  let lastTime = 0;
  let lastEdge = 0;
  let lastDirection: "buy" | "sell" = "buy";

  for (let index = 24; index < candles.length; index += 1) {
    const candle = candles[index];
    if (!candle.closed || index < resumeAt) continue;
    const volatility = atr(candles.slice(0, index + 1));
    if (!(volatility > 0)) continue;
    const bias = marketBias(candles, input.vwap, candle.time, candle.close);
    const higher = trendAt(input.htfEvents ?? [], candle.time);
    const candidates: { direction: "buy" | "sell"; zone: ZoneHit; trigger: "ifvg" | "choch" | "retest"; time: number; close: number; stop: number }[] = [];
    for (const direction of ["buy", "sell"] as const) {
      const zone = reactionZone(input, candles, minor, index, direction, volatility);
      if (!zone) continue;
      if (againstTrend(bias, direction) && !zone.strong) continue;
      const trigger = minuteTrigger(
        minute,
        oneBar,
        twoBar,
        candle.time,
        direction,
        zone.edge,
        zone.extreme,
        volatility,
        input.zoneSkips ?? [],
      );
      if (!trigger || trigger.time <= lastTime) continue;
      candidates.push({ direction, zone, ...trigger });
    }
    const chosen = candidates.sort((a, b) => {
      const rank = (direction: "buy" | "sell") => (bias === "flat" ? 0 : direction === "buy" ? (bias === "up" ? 0 : 1) : bias === "down" ? 0 : 1);
      if (a.time !== b.time) return a.time - b.time;
      return rank(a.direction) - rank(b.direction);
    })[0];
    if (!chosen) continue;
    if (chosen.zone.key === lastKey && index - lastIndex < 6) {
      let leftTheZone = false;
      for (let cursor = 0; cursor < index; cursor += 1) {
        const bar = candles[cursor];
        if (bar.time <= lastTime || !bar.closed) continue;
        if (lastDirection === "buy" ? bar.close < lastEdge : bar.close > lastEdge) leftTheZone = true;
      }
      if (!leftTheZone) continue;
    }
    const strong = trendIsStrong(major, index, chosen.direction, bias, higher, volatility);
    const placed = placeTargets(input, chosen.direction, chosen.close, chosen.stop, { fixedStop: true, strong, atr: volatility });
    const signal = makeSignal(
      {
        id: `zone-${chosen.direction}-${chosen.time}`,
        session: sessionAt(chosen.time, input.nowSec),
        direction: chosen.direction,
        kind: "zone",
        time: chosen.time,
        entry: chosen.close,
        stop: placed.stop,
        targets: placed.targets,
        trend: bias,
        trigger: chosen.trigger,
      },
      candles,
      ZONE_STOP_MIN,
    );
    if (!signal) continue;
    found.push(signal);
    lastKey = chosen.zone.key;
    lastIndex = index;
    lastTime = chosen.time;
    lastEdge = chosen.zone.edge;
    lastDirection = chosen.direction;
    if (tradeFinished(signal) && signal.exitTime !== undefined) {
      const exitIndex = candles.findIndex((item) => item.time === signal.exitTime);
      resumeAt = exitIndex >= 0 ? exitIndex + 1 : index + 1;
    } else {
      break;
    }
  }
  return found;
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
