import type { Candle } from "./types";

/** What a fresh forming-bar quote should do to the chart already on screen. */
export function quoteAction(lastTime: number | undefined, tickTime: number): "update" | "roll" | "ignore" {
  if (lastTime === undefined) return "ignore";
  if (tickTime < lastTime) return "ignore";
  if (tickTime > lastTime) return "roll";
  return "update";
}

/** Put the last live quote onto the candle that just closed, so its wick is what gets swept. */
export function sealClosedBar(candles: Candle[], sealed: Candle | null): Candle[] {
  if (!sealed || candles.length < 2) return candles;
  const index = candles.length - 2;
  const prior = candles[index];
  if (!prior || prior.time !== sealed.time) return candles;
  const next = candles.slice();
  next[index] = {
    ...prior,
    open: sealed.open,
    high: Math.max(prior.high, sealed.high),
    low: Math.min(prior.low, sealed.low),
    close: sealed.close,
    volume: sealed.volume,
    closed: true,
  };
  return next;
}

/** The bar that was forming is now closed, and `next` is the new open bar. */
export function rollChart(candles: Candle[], next: Candle): Candle[] {
  const last = candles[candles.length - 1];
  if (!last || next.time <= last.time) return candles;
  return [...candles.slice(0, -1), { ...last, closed: true }, { ...next, closed: false }];
}

/**
 * Keep a candle the quote already rolled locally when a refetch is still on the previous bar.
 * A newer server series replaces the local one.
 */
export function mergeRolledChart(local: Candle[], incoming: Candle[]): Candle[] {
  if (!local.length) return incoming;
  if (!incoming.length) return local;
  const localLast = local[local.length - 1].time;
  const incomingLast = incoming[incoming.length - 1].time;
  if (incomingLast >= localLast) return incoming;
  const byTime = new Map(local.map((candle) => [candle.time, candle]));
  const base = incoming.map((candle) => byTime.get(candle.time) ?? candle);
  const extra = local.filter((candle) => candle.time > incomingLast);
  if (!extra.length) return base;
  const closedBase = base.map((candle, index) => (index === base.length - 1 ? { ...candle, closed: true } : candle));
  return [...closedBase, ...extra];
}

/** Replace the open candle's prices. History before it is left untouched. */
export function applyCandleTick(candles: Candle[], tick: Candle): Candle[] {
  if (quoteAction(candles[candles.length - 1]?.time, tick.time) !== "update") return candles;
  const last = candles[candles.length - 1];
  return [
    ...candles.slice(0, -1),
    { ...last, open: tick.open, high: tick.high, low: tick.low, close: tick.close, volume: tick.volume },
  ];
}
