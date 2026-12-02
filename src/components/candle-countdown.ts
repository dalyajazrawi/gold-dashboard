import type { ISeriesApi, ISeriesPrimitive, ISeriesPrimitiveAxisView, SeriesAttachedParameter, Time } from "lightweight-charts";
import { candleRemaining, formatCountdown } from "@/lib/countdown";

const UP = "#3dbe86";
const DOWN = "#ef5b6a";

/**
 * A price-scale label sitting just under the current price, counting down to the candle close.
 * The background matches the price label: green when the bar is up, red when it is down.
 */
export class CandleCountdown implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<"Candlestick", Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private openTime = 0;
  private barSeconds = 300;
  private price: number | null = null;
  private up = true;
  private readonly views: readonly ISeriesPrimitiveAxisView[];

  constructor() {
    const view: ISeriesPrimitiveAxisView = {
      coordinate: () => -1_000_000,
      fixedCoordinate: () => {
        const y = this.y();
        return y === null ? undefined : y + 18;
      },
      text: () => formatCountdown(candleRemaining(this.openTime, this.barSeconds, Math.floor(Date.now() / 1000))),
      textColor: () => "#f7fff9",
      backColor: () => (this.up ? UP : DOWN),
      visible: () => this.y() !== null && this.openTime > 0,
      tickVisible: () => false,
    };
    this.views = [view];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.series = param.series as ISeriesApi<"Candlestick", Time>;
    this.requestUpdate = param.requestUpdate;
  }

  detached(): void {
    this.series = null;
    this.requestUpdate = null;
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this.views;
  }

  setCandle(openTime: number, barSeconds: number, price: number, up: boolean) {
    this.openTime = openTime;
    this.barSeconds = barSeconds;
    this.price = Number.isFinite(price) ? price : null;
    this.up = up;
    this.requestUpdate?.();
  }

  refresh() {
    this.requestUpdate?.();
  }

  private y(): number | null {
    if (this.price === null || !this.series) return null;
    const coordinate = this.series.priceToCoordinate(this.price);
    return coordinate === null ? null : coordinate;
  }
}
