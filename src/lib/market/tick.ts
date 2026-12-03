import type { Candle } from "./types";

/** What a fresh forming-bar quote should do to the chart already on screen. */
export function quoteAction(lastTime: number | undefined, tickTime: number): "update" | "roll" | "ignore" {
  if (lastTime === undefined) return "ignore";
  if (tickTime < lastTime) return "ignore";
  if (tickTime > lastTime) return "roll";
  return "update";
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
