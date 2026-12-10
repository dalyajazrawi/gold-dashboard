/**
 * Order Blocks, FVG and BOS for the chart.
 * Port of the TradingView indicator "Order Blocks FVG & BOS" by md65.
 * The original Pine script is © md65 and is subject to the Mozilla Public License 2.0
 * (https://mozilla.org/MPL/2.0/). Defaults below match that script's inputs.
 * Drawings use only closed candles, so a live quote cannot add or remove a box.
 * Volume is the chart candle's volume (OANDA publishes tick volume). The script's
 * lower-timeframe delta input is blank by default, so an up candle counts as bullish
 * volume and a down candle as bearish volume.
 */

import { closedCandles } from "./candles";
import { windowsAround } from "./time";
import type { Candle, SessionId, SignalTarget } from "./types";

const PIVOT = 5;
const SHOW_NEAREST = 3;
/** A filled zone farther than this from the last close is not drawn. Open zones are not aged out. */
const NEAR_PRICE = 80;
/** Filled zones kept on the chart, nearest first. Open zones are not counted against this. */
const MITIGATED_DRAWN = 4;
const EXTEND_BARS = 10;
const DOMINANT_MIN = 0;
const FVG_SENSITIVITY = 5;
const FVG_STORED = 20;
const OB_STORED = 50;
const CONFLUENCE_WINDOW = 20;
const STRUCTURE_PIVOT = 14;
const EQ_ATR = 0.1;

const TEAL = "rgba(0, 137, 123, 0.45)";
const RED = "rgba(242, 54, 69, 0.45)";
const VD_TEAL = "rgba(0, 137, 123, 0.40)";
const VD_RED = "rgba(242, 54, 69, 0.40)";
const LIME = "rgba(0, 230, 118, 0.40)";
const ORANGE = "rgba(255, 152, 0, 0.42)";
const LIME_EDGE = "rgba(0, 230, 118, 0.95)";
const ORANGE_EDGE = "rgba(255, 183, 77, 0.95)";
const TEAL_EDGE = "rgba(0, 137, 123, 0.95)";
const RED_EDGE = "rgba(242, 54, 69, 0.95)";
const POC = "rgba(255, 235, 59, 0.95)";
const LIME_LINE = "rgba(0, 230, 118, 1)";
const RED_LINE = "rgba(242, 54, 69, 1)";

export type ObFvgBox = {
  t1: number;
  t2: number;
  high: number;
  low: number;
  fill: string;
  stroke?: string;
  label?: string;
  labelCenter?: boolean;
  /** Draw the name at the right end, just outside the box, instead of over the candles. */
  labelEnd?: boolean;
  /** Keep the box running to the right edge of the pane while it is still open. */
  extendRight?: boolean;
  /** Still unmitigated. The rectangle ends at the current bar, not past it. */
  open?: boolean;
};

export type ObFvgLine = {
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  color: string;
  dash?: boolean;
  width?: number;
  label?: string;
  extendRight?: boolean;
  labelEnd?: boolean;
  labelPriority?: number;
};

export type ObFvgMarker = {
  time: number;
  position: "belowBar" | "aboveBar";
  color: string;
  shape: "arrowUp" | "arrowDown";
  text: string;
};

export type ObFvgSetup = {
  direction: "buy" | "sell";
  trigger: "ob" | "fvg";
  time: number;
  entry: number;
  stop: number;
  targets: SignalTarget[];
  session: SessionId;
  /** True when the trade agrees with the latest كسر هيكل, or no break exists yet. */
  withTrend: boolean;
};

export type LevelSeed = { price: number; time: number; direction: "buy" | "sell" };

export type ObFvgBosModel = {
  boxes: ObFvgBox[];
  lines: ObFvgLine[];
  markers: ObFvgMarker[];
  setups: ObFvgSetup[];
};

type Swing = { price: number; index: number; time: number };

type ObRec = {
  leftIndex: number;
  createdIndex: number;
  top: number;
  bottom: number;
  isBull: boolean;
  active: boolean;
  bullVol: number;
  bearVol: number;
  totalVol: number;
  bullPct: number;
  bearPct: number;
  poc: number;
  hasDelta: boolean;
  /** Closed candle that pierced the block. Entries ignore this and still use `active`. */
  mitigatedIndex?: number;
};

type FvgRec = {
  leftIndex: number;
  top: number;
  bottom: number;
  isBull: boolean;
  active: boolean;
  isInversion: boolean;
  /** Closed candle that filled the gap. Entries ignore this and still use `active`. */
  mitigatedIndex?: number;
};
type BosRec = { startIndex: number; endIndex: number; level: number; isBull: boolean };
type EqRec = { startIndex: number; endIndex: number; level: number; isHigh: boolean };
type RetestRec = { barIndex: number; isBull: boolean; obLeftIndex: number; obCreatedIndex: number };

export function buildObFvgBos(
  candles: Candle[],
  options: { showInversion?: boolean; levels?: LevelSeed[]; requireTrend?: boolean; minute?: Candle[]; retain?: number } = {},
): ObFvgBosModel {
  const closed = closedCandles(candles).filter((candle) => candle.closed);
  if (closed.length < PIVOT * 2 + 2) return { boxes: [], lines: [], markers: [], setups: [] };
  const atr = runningAtr(closed, 14);
  const step = closed.length > 1 ? closed[closed.length - 1].time - closed[closed.length - 2].time : 300;
  const last = closed.length - 1;
  const rightTime = closed[last].time + step * EXTEND_BARS;
  const fvgRight = closed[last].time + step;
  const price = closed[last].close;

  const fvgKeep = options.retain ?? FVG_STORED;
  const obKeep = options.retain ?? OB_STORED;
  const obs: ObRec[] = [];
  const fvgs: FvgRec[] = [];
  const bos: BosRec[] = [];
  const eqs: EqRec[] = [];
  const retests: RetestRec[] = [];
  const confluence: { index: number; isBull: boolean }[] = [];
  const setups: ObFvgSetup[] = [];
  const taken = new Set<string>();

  let sh: Swing | null = null;
  let sl: Swing | null = null;
  let prevBosBull = false;
  let prevBosBear = false;
  let prevSh: Swing | null = null;
  let prevSl: Swing | null = null;
  let lastBullRetest = -1_000;
  let lastBearRetest = -1_000;
  let eqHigh: Swing | null = null;
  let eqLow: Swing | null = null;
  let rangeHigh: number | null = null;
  let rangeLow: number | null = null;
  let lastBos: "buy" | "sell" | null = null;

  for (let index = 0; index < closed.length; index += 1) {
    const pivotHigh = pivotAt(closed, index, PIVOT, true);
    const pivotLow = pivotAt(closed, index, PIVOT, false);
    if (pivotHigh) sh = pivotHigh;
    if (pivotLow) sl = pivotLow;

    const previous = index > 0 ? closed[index - 1] : null;
    const bosBullNow = Boolean(sh && index > sh.index && closed[index].close > sh.price && (!previous || previous.close <= sh.price));
    const bosBearNow = Boolean(sl && index > sl.index && closed[index].close < sl.price && (!previous || previous.close >= sl.price));

    if (prevBosBull && prevSh) {
      bos.unshift({ startIndex: prevSh.index, endIndex: index, level: prevSh.price, isBull: true });
      lastBos = "buy";
      addBullOb(closed, obs, prevSh.index, index - 1, obKeep);
      sh = null;
    }
    if (prevBosBear && prevSl) {
      bos.unshift({ startIndex: prevSl.index, endIndex: index, level: prevSl.price, isBull: false });
      lastBos = "sell";
      addBearOb(closed, obs, prevSl.index, index - 1, obKeep);
      sl = null;
    }
    while (bos.length > 100) bos.pop();

    const newBull = Boolean(prevBosBull && obs.some((ob) => ob.isBull && ob.createdIndex === index - 1));
    const newBear = Boolean(prevBosBear && obs.some((ob) => !ob.isBull && ob.createdIndex === index - 1));
    const logged = updateObs(closed, index, obs, retests, lastBullRetest, lastBearRetest);
    lastBullRetest = logged.lastBull;
    lastBearRetest = logged.lastBear;

    const minGap = atr[index] === null ? Number.POSITIVE_INFINITY : (atr[index] as number) / FVG_SENSITIVITY;
    if (index >= 2) {
      const sameBull = up(closed[index]) && up(closed[index - 1]) && up(closed[index - 2]);
      const sameBear = down(closed[index]) && down(closed[index - 1]) && down(closed[index - 2]);
      const bullGap = closed[index].low - closed[index - 2].high;
      const bearGap = closed[index - 2].low - closed[index].high;
      if (closed[index].low > closed[index - 2].high && bullGap >= minGap && sameBull && !overlapsFvg(fvgs, true, closed[index].low, closed[index - 2].high)) {
        fvgs.unshift({ leftIndex: index - 2, top: closed[index].low, bottom: closed[index - 2].high, isBull: true, active: true, isInversion: false });
      }
      if (closed[index].high < closed[index - 2].low && bearGap >= minGap && sameBear && !overlapsFvg(fvgs, false, closed[index - 2].low, closed[index].high)) {
        fvgs.unshift({ leftIndex: index - 2, top: closed[index - 2].low, bottom: closed[index].high, isBull: false, active: true, isInversion: false });
      }
    }
    const inverted: FvgRec[] = [];
    for (const gap of fvgs) {
      if (!gap.active) continue;
      const filled = gap.isInversion
        ? gap.isBull
          ? closed[index].low <= gap.bottom
          : closed[index].high >= gap.top
        : gap.isBull
          ? closed[index].close <= gap.bottom
          : closed[index].close >= gap.top;
      if (!filled) continue;
      gap.active = false;
      if (gap.mitigatedIndex === undefined) gap.mitigatedIndex = index;
      if (options.showInversion && !gap.isInversion) {
        inverted.push({ ...gap, isBull: !gap.isBull, active: true, isInversion: true, mitigatedIndex: undefined });
      }
    }
    for (const gap of inverted) fvgs.unshift(gap);
    while (fvgs.length > fvgKeep) fvgs.pop();

    if (newBull && recentFvg(fvgs, true, index)) confluence.push({ index, isBull: true });
    if (newBear && recentFvg(fvgs, false, index)) confluence.push({ index, isBull: false });

    const structureHigh = pivotAt(closed, index, STRUCTURE_PIVOT, true);
    const structureLow = pivotAt(closed, index, STRUCTURE_PIVOT, false);
    const tolerance = atr[index] === null ? Number.POSITIVE_INFINITY : (atr[index] as number) * EQ_ATR;
    if (structureHigh && eqHigh && Math.abs(structureHigh.price - eqHigh.price) <= tolerance) {
      eqs.unshift({ startIndex: eqHigh.index, endIndex: index, level: structureHigh.price, isHigh: true });
    }
    if (structureLow && eqLow && Math.abs(structureLow.price - eqLow.price) <= tolerance) {
      eqs.unshift({ startIndex: eqLow.index, endIndex: index, level: structureLow.price, isHigh: false });
    }
    while (eqs.length > 100) eqs.pop();
    if (structureHigh) {
      eqHigh = structureHigh;
      rangeHigh = structureHigh.price;
    }
    if (structureLow) {
      eqLow = structureLow;
      rangeLow = structureLow.price;
    }
    considerEntries(closed, index, step, atr[index], obs, fvgs, eqs, rangeHigh, rangeLow, lastBos, options.levels ?? [], options.minute ?? [], taken, setups, options.requireTrend === true);

    prevBosBull = bosBullNow;
    prevBosBear = bosBearNow;
    prevSh = sh ? { ...sh } : null;
    prevSl = sl ? { ...sl } : null;
  }

  return { ...draw(closed, obs, fvgs, bos, eqs, retests, confluence, price, rightTime, fvgRight, step), setups };
}

function considerEntries(
  candles: Candle[],
  index: number,
  step: number,
  volatility: number | null,
  obs: ObRec[],
  fvgs: FvgRec[],
  eqs: EqRec[],
  rangeHigh: number | null,
  rangeLow: number | null,
  lastBos: "buy" | "sell" | null,
  levels: LevelSeed[],
  minute: Candle[],
  taken: Set<string>,
  setups: ObFvgSetup[],
  requireTrend: boolean,
) {
  const candle = candles[index];
  const quarter = step < 900 ? quarterBar(candles, index) : null;
  const zones: { top: number; bottom: number; isBull: boolean; trigger: "ob" | "fvg"; key: string }[] = [];
  for (const ob of nearest(obs, true, candle.close)) {
    if (candle.time <= candles[ob.createdIndex]?.time) continue;
    zones.push({ top: ob.top, bottom: ob.bottom, isBull: true, trigger: "ob", key: `${ob.leftIndex}:${ob.createdIndex}` });
  }
  for (const ob of nearest(obs, false, candle.close)) {
    if (candle.time <= candles[ob.createdIndex]?.time) continue;
    zones.push({ top: ob.top, bottom: ob.bottom, isBull: false, trigger: "ob", key: `${ob.leftIndex}:${ob.createdIndex}` });
  }
  for (const gap of fvgs) {
    if (!gap.active || gap.isInversion || index <= gap.leftIndex + 2) continue;
    zones.push({ top: gap.top, bottom: gap.bottom, isBull: gap.isBull, trigger: "fvg", key: `fvg-${gap.leftIndex}-${gap.top}` });
  }
  for (const zone of zones) {
    const fiveTap = overlaps(candle, zone.top, zone.bottom);
    const quarterTap = quarter ? overlaps(quarter, zone.top, zone.bottom) : false;
    if (!fiveTap && !quarterTap) continue;
    const from = fiveTap ? candle.time : quarter!.time;
    const until = fiveTap ? candle.time + step : quarter!.time + 900;
    const confirm = minuteRejection(minute, from, until, zone.top, zone.bottom, zone.isBull);
    if (!confirm) continue;
    tryZone(candles, index, confirm, zone.top, zone.bottom, zone.isBull, zone.trigger, zone.key, volatility, rangeHigh, rangeLow, lastBos, obs, fvgs, eqs, levels, taken, setups, requireTrend);
  }
}

function tryZone(
  candles: Candle[],
  index: number,
  candle: Candle,
  top: number,
  bottom: number,
  isBull: boolean,
  trigger: "ob" | "fvg",
  key: string,
  volatility: number | null,
  rangeHigh: number | null,
  rangeLow: number | null,
  lastBos: "buy" | "sell" | null,
  obs: ObRec[],
  fvgs: FvgRec[],
  eqs: EqRec[],
  levels: LevelSeed[],
  taken: Set<string>,
  setups: ObFvgSetup[],
  requireTrend: boolean,
) {
  const direction = isBull ? "buy" : "sell";
  if (taken.has(`${trigger}:${key}`)) return;
  const inside = candle.close <= top && candle.close >= bottom;
  const rejected = isBull ? candle.close > candle.open : candle.close < candle.open;
  if (!inside || !rejected) return;
  const inPlace = placed(direction, isBull ? top : bottom, rangeHigh, rangeLow);
  const withTrend = lastBos === null || lastBos === direction;
  const wick = isBull ? candle.low : candle.high;
  const pad = stopPad(volatility, wick, isBull, candles, index);
  const stop = money(isBull ? wick - pad : wick + pad);
  const entry = money(candle.close);
  if (!inPlace || (requireTrend && !withTrend) || Math.abs(entry - stop) > 4) return;
  if (isBull ? candle.low <= stop : candle.high >= stop) return;
  const pools = oppositePools(direction, entry, candle.time, obs, fvgs, eqs, levels);
  const targets = farTargets(direction, entry, stop, pools);
  taken.add(`${trigger}:${key}`);
  setups.push({ direction, trigger, time: candle.time, entry, stop, targets, session: sessionAt(candle.time), withTrend });
}

function overlaps(candle: Candle, top: number, bottom: number) {
  return candle.high >= bottom && candle.low <= top;
}

function quarterBar(candles: Candle[], index: number): Candle | null {
  const open = Math.floor(candles[index].time / 900) * 900;
  const rows = candles.filter((candle) => candle.time >= open && candle.time <= candles[index].time);
  if (rows.length < 2) return null;
  return {
    time: open,
    open: rows[0].open,
    high: Math.max(...rows.map((row) => row.high)),
    low: Math.min(...rows.map((row) => row.low)),
    close: rows[rows.length - 1].close,
    volume: rows.reduce((sum, row) => sum + row.volume, 0),
    closed: true,
  };
}

function minuteRejection(minute: Candle[], from: number, until: number, top: number, bottom: number, isBull: boolean) {
  for (const row of minute) {
    if (!row.closed || row.time < from || row.time >= until) continue;
    const inside = row.close <= top && row.close >= bottom;
    const reject = isBull ? row.close > row.open : row.close < row.open;
    if (inside && reject) return row;
  }
  return null;
}

function stopPad(volatility: number | null, wick: number, isBull: boolean, candles: Candle[], index: number) {
  let pad = Math.min(3.5, Math.max(2.5, (volatility ?? 0) * 0.5));
  const recent = candles.slice(Math.max(0, index - 5), index + 1);
  if (isBull) {
    const structure = Math.min(...recent.map((candle) => candle.low));
    const need = wick - structure;
    if (need > pad && need <= 3.5) pad = need;
  } else {
    const structure = Math.max(...recent.map((candle) => candle.high));
    const need = structure - wick;
    if (need > pad && need <= 3.5) pad = need;
  }
  return Math.min(3.5, pad);
}

function placed(direction: "buy" | "sell", edge: number, rangeHigh: number | null, rangeLow: number | null) {
  if (rangeHigh === null || rangeLow === null || !(rangeHigh > rangeLow)) return true;
  const middle = (rangeHigh + rangeLow) / 2;
  return direction === "buy" ? edge <= middle : edge >= middle;
}

function oppositePools(direction: "buy" | "sell", entry: number, time: number, obs: ObRec[], fvgs: FvgRec[], eqs: EqRec[], levels: LevelSeed[]) {
  const sign = direction === "buy" ? 1 : -1;
  const prices: number[] = [];
  const add = (price: number) => {
    if ((price - entry) * sign > 0) prices.push(price);
  };
  for (const ob of obs) {
    if (!ob.active || (direction === "buy") === ob.isBull) continue;
    add(direction === "buy" ? ob.bottom : ob.top);
  }
  for (const gap of fvgs) {
    if (!gap.active || gap.isInversion || (direction === "buy") === gap.isBull) continue;
    add(direction === "buy" ? gap.bottom : gap.top);
  }
  for (const mark of eqs) {
    if ((direction === "buy") !== mark.isHigh) continue;
    add(mark.level);
  }
  for (const level of levels) {
    if (level.time > time || level.direction !== direction) continue;
    add(level.price);
  }
  return prices;
}

export function farTargets(direction: "buy" | "sell", entry: number, stop: number, pools: number[]): SignalTarget[] {
  const risk = Math.abs(entry - stop);
  const sign = direction === "buy" ? 1 : -1;
  const distance = (price: number) => (price - entry) * sign;
  const levels = [...new Set(pools.map((price) => money(price)))].filter((price) => distance(price) > 0).sort((a, b) => distance(a) - distance(b));
  const firstBand = levels.filter((price) => distance(price) >= 1.5 * risk - 1e-9 && distance(price) <= 2.5 * risk + 1e-9);
  const prices = [firstBand[0] ?? money(entry + sign * 2 * risk)];
  for (const multiple of [3, 4, 5]) {
    const previous = prices[prices.length - 1];
    const cap = money(entry + sign * multiple * risk);
    const next = levels.find((price) => distance(price) > distance(previous) + 1e-9 && distance(price) <= distance(cap) + 1e-9);
    prices.push(next ?? (distance(cap) > distance(previous) + 1e-9 ? cap : money(previous + sign * risk)));
  }
  return prices.map((price) => ({
    price,
    rr: money(Math.abs(price - entry) / risk),
    source: levels.includes(price) ? ("liquidity" as const) : ("r" as const),
  }));
}

function draw(
  candles: Candle[],
  obs: ObRec[],
  fvgs: FvgRec[],
  bos: BosRec[],
  eqs: EqRec[],
  retests: RetestRec[],
  confluence: { index: number; isBull: boolean }[],
  price: number,
  rightTime: number,
  fvgRight: number,
  step: number,
): Omit<ObFvgBosModel, "setups"> {
  const boxes: ObFvgBox[] = [];
  const lines: ObFvgLine[] = [];
  const markers: ObFvgMarker[] = [];
  const shown = new Set(chartZones(obs, price, (ob) => ob.top, (ob) => ob.bottom, (ob) => ob.mitigatedIndex === undefined, (ob) => ob.createdIndex));

  for (const ob of shown) {
    const t1 = candles[ob.leftIndex].time;
    const ended = zoneEnd(candles, ob.mitigatedIndex, t1, step);
    const split = fade(ob.hasDelta ? VD_TEAL : TEAL, ended.open);
    const bearFill = fade(ob.hasDelta ? VD_RED : RED, ended.open);
    const edge = fade(ob.isBull ? TEAL_EDGE : RED_EDGE, ended.open);
    if (ob.hasDelta) {
      const span = Math.max(ended.time - t1, step);
      const cut = t1 + span * (ob.bullPct / 100);
      boxes.push({ t1, t2: Math.min(Math.max(cut, t1), ended.time), high: ob.top, low: ob.bottom, fill: split, stroke: edge });
      boxes.push({
        t1: Math.min(cut, ended.time),
        t2: ended.time,
        high: ob.top,
        low: ob.bottom,
        fill: bearFill,
        stroke: edge,
        open: ended.open,
      });
    } else {
      boxes.push({
        t1,
        t2: ended.time,
        high: ob.top,
        low: ob.bottom,
        fill: fade(ob.isBull ? TEAL : RED, ended.open),
        stroke: edge,
        open: ended.open,
      });
    }
    boxes.push({
      t1,
      t2: ended.time,
      high: ob.top,
      low: ob.bottom,
      fill: "rgba(0,0,0,0)",
      label: obLabel(ob),
      labelEnd: true,
      open: ended.open,
    });
    if (ob.hasDelta) lines.push({ t1, p1: ob.poc, t2: ended.time, p2: ob.poc, color: POC, dash: true, width: 1 });
  }

  for (const gap of chartZones(fvgs, price, (zone) => zone.top, (zone) => zone.bottom, (zone) => zone.mitigatedIndex === undefined, (zone) => zone.leftIndex)) {
    if (!gap.active && fvgs.some((other) => other.isInversion && other.active && other.top === gap.top && other.bottom === gap.bottom)) continue;
    const t1 = candles[gap.leftIndex].time;
    const ended = zoneEnd(candles, gap.mitigatedIndex, t1, step);
    const mid = (gap.top + gap.bottom) / 2;
    const bullGap = gap.isBull;
    const fill = gap.isInversion ? (bullGap ? "rgba(0, 137, 123, 0.38)" : "rgba(242, 54, 69, 0.38)") : bullGap ? LIME : ORANGE;
    const stroke = gap.isInversion ? (bullGap ? TEAL_EDGE : RED_EDGE) : bullGap ? LIME_EDGE : ORANGE_EDGE;
    boxes.push({
      t1,
      t2: ended.time,
      high: gap.top,
      low: gap.bottom,
      fill: fade(fill, ended.open),
      stroke: fade(stroke, ended.open),
      label: gap.isInversion ? "فجوة معكوسة" : bullGap ? "فجوة شراء" : "فجوة بيع",
      labelEnd: true,
      open: ended.open,
    });
    if (!gap.isInversion) {
      lines.push({
        t1,
        p1: mid,
        t2: ended.time,
        p2: mid,
        color: bullGap ? LIME_LINE : "rgba(255, 152, 0, 0.95)",
        dash: true,
        width: 1,
      });
    }
  }

  for (const event of bos) {
    lines.push({
      t1: candles[event.startIndex].time,
      p1: event.level,
      t2: candles[event.endIndex].time,
      p2: event.level,
      color: event.isBull ? LIME_LINE : RED_LINE,
      dash: true,
      label: "كسر هيكل",
    });
  }

  for (const event of eqs) {
    lines.push({
      t1: candles[event.startIndex].time,
      p1: event.level,
      t2: candles[event.endIndex].time,
      p2: event.level,
      color: event.isHigh ? RED_LINE : LIME_LINE,
      dash: true,
      label: event.isHigh ? "EQH" : "EQL",
    });
  }

  let lastBull = -1_000;
  let lastBear = -1_000;
  for (const mark of [...retests].reverse()) {
    const parent = obs.find((ob) => ob.leftIndex === mark.obLeftIndex && ob.createdIndex === mark.obCreatedIndex);
    if (!parent || !shown.has(parent)) continue;
    if (mark.isBull) {
      if (mark.barIndex - lastBull < 3) continue;
      lastBull = mark.barIndex;
    } else {
      if (mark.barIndex - lastBear < 3) continue;
      lastBear = mark.barIndex;
    }
    markers.push({
      time: candles[mark.barIndex].time,
      position: mark.isBull ? "belowBar" : "aboveBar",
      color: mark.isBull ? "#00897b" : "#f23645",
      shape: mark.isBull ? "arrowUp" : "arrowDown",
      text: "",
    });
  }

  for (const signal of confluence) {
    markers.push({
      time: candles[signal.index].time,
      position: signal.isBull ? "belowBar" : "aboveBar",
      color: signal.isBull ? "#00e676" : "#f23645",
      shape: signal.isBull ? "arrowUp" : "arrowDown",
      text: signal.isBull ? "شراء" : "بيع",
    });
  }

  return { boxes, lines, markers };
}

function obLabel(ob: ObRec) {
  const name = ob.isBull ? "أوردر بلوك شراء" : "أوردر بلوك بيع";
  if (!ob.hasDelta) return name;
  return `${name}  ${ob.bullPct}%/${ob.bearPct}%  ${formatVol(ob.totalVol)}`;
}

function addBullOb(candles: Candle[], obs: ObRec[], from: number, to: number, limit = OB_STORED) {
  const touched = volumePoc(candles, from, to);
  if (!touched) return;
  let best: number | null = null;
  let runMin = Number.POSITIVE_INFINITY;
  for (let index = to; index >= from; index -= 1) {
    const low = candles[index].low;
    const high = candles[index].high;
    runMin = Math.min(runMin, low);
    if (low <= touched.poc && high >= touched.poc && low === runMin) best = index;
  }
  if (best === null || hasGap(candles, best, to, true) || overlapsOb(obs, candles[best].high, candles[best].low)) return;
  obs.unshift(seed(candles, best, to, true, touched));
  prune(obs, candles.length - 1, limit);
}

function addBearOb(candles: Candle[], obs: ObRec[], from: number, to: number, limit = OB_STORED) {
  const touched = volumePoc(candles, from, to);
  if (!touched) return;
  let best: number | null = null;
  let runMax = Number.NEGATIVE_INFINITY;
  for (let index = to; index >= from; index -= 1) {
    const low = candles[index].low;
    const high = candles[index].high;
    runMax = Math.max(runMax, high);
    if (low <= touched.poc && high >= touched.poc && high === runMax) best = index;
  }
  if (best === null || hasGap(candles, best, to, false) || overlapsOb(obs, candles[best].high, candles[best].low)) return;
  obs.unshift(seed(candles, best, to, false, touched));
  prune(obs, candles.length - 1, limit);
}

function seed(candles: Candle[], left: number, created: number, isBull: boolean, touched: PocVol): ObRec {
  const hasDelta = touched.total > 0;
  const bullPct = hasDelta ? Math.round((touched.bull / touched.total) * 100) : 50;
  return {
    leftIndex: left,
    createdIndex: created,
    top: candles[left].high,
    bottom: candles[left].low,
    isBull,
    active: true,
    bullVol: touched.bull,
    bearVol: touched.bear,
    totalVol: touched.total,
    bullPct,
    bearPct: hasDelta ? 100 - bullPct : 50,
    poc: touched.poc,
    hasDelta,
  };
}

function updateObs(candles: Candle[], index: number, obs: ObRec[], retests: RetestRec[], lastBull: number, lastBear: number) {
  const bar = candles[index];
  const prev = index > 0 ? candles[index - 1] : null;
  for (const ob of obs) {
    if (!ob.active) continue;
    const pierced = ob.isBull ? bar.low < ob.bottom : bar.high > ob.top;
    if (pierced) {
      ob.active = false;
      if (ob.mitigatedIndex === undefined) ob.mitigatedIndex = index;
    }
    if (!prev || index - 1 <= ob.createdIndex) continue;
    const retest = ob.isBull
      ? prev.open > ob.top && prev.close > ob.top && prev.low <= ob.top && prev.low >= ob.bottom
      : prev.open < ob.bottom && prev.close < ob.bottom && prev.high >= ob.bottom && prev.high <= ob.top;
    if (!retest) continue;
    const previous = ob.isBull ? lastBull : lastBear;
    if (index - 1 - previous < 4) continue;
    retests.unshift({ barIndex: index - 1, isBull: ob.isBull, obLeftIndex: ob.leftIndex, obCreatedIndex: ob.createdIndex });
    if (ob.isBull) lastBull = index - 1;
    else lastBear = index - 1;
  }
  return { lastBull, lastBear };
}

function recentFvg(fvgs: FvgRec[], isBull: boolean, index: number) {
  return fvgs.some((gap) => gap.active && gap.isBull === isBull && index - gap.leftIndex <= CONFLUENCE_WINDOW);
}

function chartZones<T>(
  zones: T[],
  price: number,
  highOf: (zone: T) => number,
  lowOf: (zone: T) => number,
  isOpen: (zone: T) => boolean,
  born: (zone: T) => number,
): T[] {
  const distance = (zone: T) => {
    const top = Math.max(highOf(zone), lowOf(zone));
    const bottom = Math.min(highOf(zone), lowOf(zone));
    if (price >= bottom && price <= top) return 0;
    return price > top ? price - top : bottom - price;
  };
  const open = zones.filter(isOpen);
  const mitigated = zones
    .filter((zone) => !isOpen(zone) && distance(zone) <= NEAR_PRICE)
    .sort((a, b) => distance(a) - distance(b) || born(b) - born(a))
    .slice(0, MITIGATED_DRAWN);
  return [...open, ...mitigated];
}

function zoneEnd(candles: Candle[], mitigatedIndex: number | undefined, origin: number, step: number) {
  const last = candles[candles.length - 1]?.time ?? origin;
  if (mitigatedIndex !== undefined) return { time: candles[mitigatedIndex]?.time ?? last, open: false };
  return { time: last + step, open: true };
}

function fade(color: string, open: boolean) {
  if (open) return color;
  return color.replace(/rgba\(([^)]+?)\s*,\s*[\d.]+\)/, "rgba($1, 0.16)");
}

function nearest(obs: ObRec[], isBull: boolean, price: number) {
  return obs
    .filter((ob) => ob.active && ob.isBull === isBull && (isBull ? ob.bullPct : ob.bearPct) >= DOMINANT_MIN)
    .map((ob) => ({ ob, distance: price > ob.top ? price - ob.top : price < ob.bottom ? ob.bottom - price : 0 }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, SHOW_NEAREST)
    .map((item) => item.ob);
}

function overlapsFvg(fvgs: FvgRec[], isBull: boolean, top: number, bottom: number) {
  const high = Math.max(top, bottom);
  const low = Math.min(top, bottom);
  return fvgs.some((gap) => gap.active && gap.isBull === isBull && high >= gap.bottom && low <= gap.top);
}

function overlapsOb(obs: ObRec[], top: number, bottom: number) {
  const high = Math.max(top, bottom);
  const low = Math.min(top, bottom);
  return obs.some((ob) => ob.active && high >= Math.min(ob.top, ob.bottom) && low <= Math.max(ob.top, ob.bottom));
}

function hasGap(candles: Candle[], anchor: number, bos: number, isBull: boolean) {
  const from = Math.min(anchor, bos);
  const to = Math.max(anchor, bos);
  for (let index = from + 1; index <= to; index += 1) {
    const previous = candles[index - 1];
    const bar = candles[index];
    if (isBull ? bar.low > previous.high : bar.high < previous.low) return true;
  }
  return false;
}

type PocVol = { poc: number; total: number; bull: number; bear: number };

function volumePoc(candles: Candle[], from: number, to: number): PocVol | null {
  if (to < from) return null;
  let minP = Number.POSITIVE_INFINITY;
  let maxP = Number.NEGATIVE_INFINITY;
  for (let index = from; index <= to; index += 1) {
    minP = Math.min(minP, candles[index].low);
    maxP = Math.max(maxP, candles[index].high);
  }
  if (!(minP < maxP)) return null;
  const bins = 40;
  const step = (maxP - minP) / bins;
  const diff = new Array<number>(bins).fill(0);
  for (let index = from; index <= to; index += 1) {
    let start = Math.floor((candles[index].low - minP) / step);
    let end = Math.floor((candles[index].high - minP) / step);
    start = Math.max(0, Math.min(bins - 1, start));
    end = Math.max(0, Math.min(bins - 1, end));
    diff[start] += 1;
    if (end + 1 < bins) diff[end + 1] -= 1;
  }
  let best = 0;
  let bestCount = 0;
  let run = 0;
  for (let bin = 0; bin < bins; bin += 1) {
    run += diff[bin];
    if (run > bestCount) {
      bestCount = run;
      best = bin;
    }
  }
  if (bestCount <= 0) return null;
  const poc = minP + (best + 0.5) * step;
  let total = 0;
  let bull = 0;
  let bear = 0;
  let touches = 0;
  for (let index = from; index <= to; index += 1) {
    const bar = candles[index];
    if (bar.low > poc || bar.high < poc) continue;
    touches += 1;
    total += bar.volume;
    if (bar.close > bar.open) bull += bar.volume;
    else if (bar.close < bar.open) bear += bar.volume;
  }
  if (touches <= 0) return null;
  return { poc, total, bull, bear };
}

function prune(obs: ObRec[], lastIndex: number, limit = OB_STORED) {
  for (let index = obs.length - 1; index >= 0; index -= 1) {
    if (obs[index].leftIndex < lastIndex - 4999) obs.splice(index, 1);
  }
  while (obs.length > limit) {
    let inactive = -1;
    for (let index = obs.length - 1; index >= 0; index -= 1) {
      if (!obs[index].active) {
        inactive = index;
        break;
      }
    }
    if (inactive >= 0) obs.splice(inactive, 1);
    else obs.pop();
  }
}

function pivotAt(candles: Candle[], index: number, length: number, high: boolean): Swing | null {
  const center = index - length;
  if (center < length) return null;
  const price = high ? candles[center].high : candles[center].low;
  for (let offset = 1; offset <= length; offset += 1) {
    const left = high ? candles[center - offset].high : candles[center - offset].low;
    const right = high ? candles[center + offset].high : candles[center + offset].low;
    if (high ? !(price > left && price >= right) : !(price < left && price <= right)) return null;
  }
  return { price, index: center, time: candles[center].time };
}

function runningAtr(candles: Candle[], period: number): Array<number | null> {
  const values: Array<number | null> = new Array(candles.length).fill(null);
  const ranges: number[] = [];
  for (let index = 1; index < candles.length; index += 1) {
    const bar = candles[index];
    const previous = candles[index - 1].close;
    ranges.push(Math.max(bar.high - bar.low, Math.abs(bar.high - previous), Math.abs(bar.low - previous)));
    if (ranges.length < period) continue;
    if (ranges.length === period) {
      values[index] = ranges.reduce((sum, value) => sum + value, 0) / period;
    } else {
      const prior = values[index - 1] as number;
      values[index] = (prior * (period - 1) + ranges[ranges.length - 1]) / period;
    }
  }
  return values;
}

function money(value: number) {
  return Math.round(value * 100) / 100;
}

function sessionAt(time: number): SessionId {
  const windows = windowsAround(time, 2, 1)
    .filter((window) => time >= window.start && time < window.end)
    .sort((a, b) => b.start - a.start);
  return windows[0]?.id ?? "usMorning";
}

function up(candle: Candle) {
  return candle.close > candle.open;
}

function down(candle: Candle) {
  return candle.close < candle.open;
}

function formatVol(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)}K`;
  return `${Math.round(value)}`;
}
