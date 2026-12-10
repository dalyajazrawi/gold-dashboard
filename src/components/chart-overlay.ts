import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type {
  AutoscaleInfo,
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from "lightweight-charts";

export type Shade = {
  t1: number;
  t2: number;
  p1: number;
  p2: number;
  fill: string;
  stroke?: string;
  label?: string;
  labelCenter?: boolean;
  /** Name sits at the right end of the box, just outside it, instead of over the candles. */
  labelEnd?: boolean;
  /** Run the rectangle to the right edge of the pane. */
  extendRight?: boolean;
  fullWidth?: boolean;
  behind?: boolean;
  mid?: boolean;
};

export type OverlayLine = {
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  color: string;
  dash?: boolean;
  width?: number;
  label?: string;
  extendRight?: boolean;
  /** Pill sits at the right edge of the pane, off the candles. */
  labelEnd?: boolean;
  /** Lower numbers are drawn first, so a liquidity pill keeps its place among zone names. */
  labelPriority?: number;
};

export type Band = {
  t1: number;
  t2: number;
  fill: string;
  label?: string;
};

type CandleTime = { time: number };

export type GlowLabel = {
  price: number;
  lead: string;
  word: string;
  color: string;
};

export type BarSpan = { time: number; high: number; low: number; closed: boolean };

/** A liquidity level or the near edge of an open zone. Drawn in full when it fits, or pinned to the edge when it does not. */
export type EdgeMark = {
  /** Near price: the level, or the edge of a zone closest to the market. */
  price: number;
  /** Price the autoscale should reach so a slice of a zone is visible. */
  scalePrice: number;
  from: number;
  label: string;
  color: string;
};

const REACH = 40;

/** Prices the candle scale should grow to include. A mark already inside the candles is skipped. */
export function scalePrices(low: number, high: number, marks: Pick<EdgeMark, "price" | "scalePrice">[]): number[] {
  const span = Math.max(0, high - low);
  const allowance = Math.max(REACH, span * 1.5);
  const extra: number[] = [];
  for (const mark of marks) {
    const gap = mark.price > high ? mark.price - high : mark.price < low ? low - mark.price : 0;
    if (gap === 0 || gap > allowance) continue;
    extra.push(mark.scalePrice);
  }
  return extra;
}

/** Pill for a level that is outside the pane. The arrow points toward that edge. */
export function edgeLabel(pointUp: boolean, name: string, price: number, from: number): string {
  const arrow = pointUp ? "↑" : "↓";
  const sign = price >= from ? "+" : "−";
  const dist = Math.abs(price - from);
  const money = dist >= 10 ? String(Math.round(dist)) : dist.toFixed(1);
  return `${arrow} ${name} ${price.toFixed(2)} (${sign}$${money})`;
}

export class ChartOverlay implements ISeriesPrimitive<Time> {
  private chart: IChartApiBase<Time> | null = null;
  private series: ISeriesApi<"Candlestick", Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private shades: Shade[] = [];
  private bands: Band[] = [];
  private lines: OverlayLine[] = [];
  private candles: CandleTime[] = [];
  private bars: BarSpan[] = [];
  private edges: EdgeMark[] = [];
  private glow: GlowLabel[] = [];
  private font = "12px sans-serif";
  private endLabels: { text: string; x: number; y: number; w: number; minY: number; maxY: number; priority: number }[] = [];
  private laid: { y: number; pill: string; axis: string; color: string }[] = [];
  private readonly paneViewsCache: readonly IPrimitivePaneView[];
  private readonly axisViews: ISeriesPrimitiveAxisView[];
  private readonly onView = () => this.requestUpdate?.();
  private unsubs: Array<() => void> = [];

  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target) => this.paint(target, false),
      drawBackground: (target) => this.paint(target, true),
    };
    this.paneViewsCache = [{ zOrder: () => "normal", renderer: () => renderer }];
    this.axisViews = [0, 1, 2, 3].map((index) => ({
      coordinate: () => -1_000_000,
      fixedCoordinate: () => this.laid[index]?.y ?? 0,
      text: () => this.laid[index]?.axis ?? "",
      textColor: () => "#f7fafc",
      backColor: () => this.laid[index]?.color ?? "#3e5160",
      visible: () => this.laid[index] !== undefined,
      tickVisible: () => false,
    }));
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart;
    this.series = param.series as ISeriesApi<"Candlestick", Time>;
    this.requestUpdate = param.requestUpdate;
    const timeScale = param.chart.timeScale();
    timeScale.subscribeVisibleLogicalRangeChange(this.onView);
    timeScale.subscribeSizeChange(this.onView);
    param.chart.subscribeCrosshairMove(this.onView);
    this.unsubs = [
      () => timeScale.unsubscribeVisibleLogicalRangeChange(this.onView),
      () => timeScale.unsubscribeSizeChange(this.onView),
      () => param.chart.unsubscribeCrosshairMove(this.onView),
    ];
  }

  detached(): void {
    for (const off of this.unsubs) off();
    this.unsubs = [];
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.paneViewsCache;
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    this.layoutEdges();
    return this.axisViews;
  }

  updateAllViews(): void {
    this.layoutEdges();
  }

  /** Grow the candle scale to the nearest level or zone edge when it is within $40 or 1.5× the visible candle span. */
  autoscaleInfo(start: number, end: number): AutoscaleInfo | null {
    const span = this.visibleSpan(start, end);
    if (!span) return null;
    const extra = scalePrices(span.low, span.high, this.edges);
    if (!extra.length) return null;
    return { priceRange: { minValue: Math.min(...extra), maxValue: Math.max(...extra) } };
  }

  setModel(shades: Shade[], bands: Band[], candles: BarSpan[], font: string, glow: GlowLabel[] = [], lines: OverlayLine[] = [], edges: EdgeMark[] = []) {
    this.shades = shades;
    this.bands = bands;
    this.candles = candles;
    this.bars = candles;
    this.font = font;
    this.glow = glow;
    this.lines = lines;
    this.edges = edges;
    this.requestUpdate?.();
  }

  private xOf(time: number): number | null {
    const scale = this.chart?.timeScale();
    if (!scale || !this.candles.length) return null;
    const exact = scale.timeToCoordinate(time as UTCTimestamp);
    if (exact !== null) return exact as number;
    const first = this.candles[0];
    const last = this.candles[this.candles.length - 1];
    if (time <= first.time) {
      const x = scale.timeToCoordinate(first.time as UTCTimestamp);
      return x === null ? null : Math.min(x as number, 0);
    }
    if (time > last.time) {
      const x = scale.timeToCoordinate(last.time as UTCTimestamp);
      if (x === null) return null;
      const prev = this.candles.length > 1 ? this.candles[this.candles.length - 2] : null;
      const xPrev = prev ? scale.timeToCoordinate(prev.time as UTCTimestamp) : null;
      if (!prev || xPrev === null || prev.time === last.time) return x as number;
      const pxPerSec = ((x as number) - (xPrev as number)) / (last.time - prev.time);
      return (x as number) + (time - last.time) * pxPerSec;
    }
    if (time === last.time) {
      const x = scale.timeToCoordinate(last.time as UTCTimestamp);
      return x === null ? null : (x as number);
    }
    let prior = first;
    let next = last;
    for (const candle of this.candles) {
      if (candle.time <= time) prior = candle;
      else {
        next = candle;
        break;
      }
    }
    const x1 = scale.timeToCoordinate(prior.time as UTCTimestamp);
    const x2 = scale.timeToCoordinate(next.time as UTCTimestamp);
    if (x1 === null || x2 === null || next.time === prior.time) return (x1 as number | null) ?? null;
    const ratio = (time - prior.time) / (next.time - prior.time);
    return (x1 as number) + ((x2 as number) - (x1 as number)) * ratio;
  }

  private paint(target: CanvasRenderingTarget2D, behind: boolean) {
    const series = this.series;
    if (!series) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const width = mediaSize.width;
      const height = mediaSize.height;
      ctx.save();
      ctx.font = this.font;
      ctx.textBaseline = "middle";
      ctx.direction = "ltr";
      if (behind) {
        for (const band of this.bands) this.band(ctx, band, width, height);
      } else {
        this.endLabels = [];
      }
      for (const shade of this.shades) {
        if (Boolean(shade.behind) !== behind) continue;
        this.rect(ctx, shade, width, height, behind);
      }
      if (!behind) {
        for (const line of this.lines) this.segment(ctx, line, width, height);
        for (const tag of this.glow) this.glowLabel(ctx, tag, width);
        this.flushEndLabels(ctx);
        this.layoutEdges(height);
        this.drawEdges(ctx, width);
      }
      ctx.restore();
    });
  }

  private band(ctx: CanvasRenderingContext2D, band: Band, width: number, height: number) {
    const x1 = this.xOf(band.t1);
    const x2 = this.xOf(band.t2);
    if (x1 === null || x2 === null) return;
    const left = Math.max(0, Math.min(x1, x2));
    const right = Math.min(width, Math.max(x1, x2));
    if (right - left < 1) return;
    ctx.fillStyle = band.fill;
    ctx.fillRect(left, 0, right - left, height);
    if (band.label) this.label(ctx, band.label, left + 4, 14, "#e0b15a");
  }

  private rect(ctx: CanvasRenderingContext2D, shade: Shade, width: number, height: number, behind: boolean) {
    const series = this.series;
    if (!series) return;
    const y1 = series.priceToCoordinate(shade.p1);
    const y2 = series.priceToCoordinate(shade.p2);
    if (y1 === null || y2 === null) return;
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    let left = 0;
    let right = width;
    if (!shade.fullWidth) {
      const x1 = this.xOf(shade.t1);
      const x2 = shade.extendRight ? width : this.xOf(shade.t2);
      if (x1 === null || x2 === null) return;
      left = Math.min(x1, x2);
      right = Math.max(x1, x2);
    }
    if (right - left < 1 || bottom - top < 1) return;
    ctx.fillStyle = shade.fill;
    ctx.fillRect(left, top, right - left, bottom - top);
    if (shade.stroke) {
      ctx.strokeStyle = shade.stroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, top + 0.5, Math.max(0, right - left - 1), Math.max(0, bottom - top - 1));
    }
    if (shade.mid) {
      const mid = series.priceToCoordinate((shade.p1 + shade.p2) / 2);
      if (mid !== null) {
        ctx.save();
        ctx.strokeStyle = "rgba(214, 222, 232, 0.85)";
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(left, mid);
        ctx.lineTo(right, mid);
        ctx.stroke();
        ctx.restore();
      }
    }
      if (shade.label && !behind) {
      if (shade.labelEnd) this.anchorLabel(ctx, shade.label, left, right, top, bottom, width, height, 1);
      else {
        ctx.save();
        ctx.font = this.font;
        const wide = ctx.measureText(shade.label).width + 16;
        ctx.restore();
        const x = shade.labelCenter ? left + Math.max(4, (right - left - wide) / 2) : Math.max(left + 4, 4);
        const y = shade.labelCenter ? top + (bottom - top) / 2 : top + 11;
        if (right >= 0 && left <= width && bottom >= 0 && top <= height) this.label(ctx, shade.label, x, y, "#f7fafc");
      }
    }
  }

  /** Pill stays on the visible part of its box. Recomputed from price/time every draw. */
  private anchorLabel(
    ctx: CanvasRenderingContext2D,
    text: string,
    boxLeft: number,
    boxRight: number,
    boxTop: number,
    boxBottom: number,
    width: number,
    height: number,
    priority = 1,
  ) {
    if (boxRight < 0 || boxLeft > width || boxBottom < 0 || boxTop > height) return;
    const visibleTop = Math.max(boxTop, 8);
    const visibleBottom = Math.min(boxBottom, height - 8);
    if (visibleBottom <= visibleTop) return;
    ctx.save();
    ctx.font = this.endFont();
    if (/[\u0600-\u06FF]/.test(text)) ctx.direction = "rtl";
    const pillW = ctx.measureText(text).width + 12;
    ctx.restore();
    const axisGap = 16;
    const mid = (visibleTop + visibleBottom) / 2;
    let x = boxRight + 4;
    if (x + pillW > width - axisGap) x = Math.min(boxRight, width - axisGap) - pillW - 2;
    if (x < Math.max(boxLeft, 4)) x = Math.max(boxLeft, 4);
    if (x + pillW > width - axisGap) return;
    const row = 14;
    const minY = Math.max(row, mid - row);
    const maxY = Math.min(height - row, mid + row);
    if (maxY < minY) return;
    this.endLabels.push({ text, x, y: Math.max(minY, Math.min(maxY, mid)), w: pillW, minY, maxY, priority });
  }

  private flushEndLabels(ctx: CanvasRenderingContext2D) {
    const pending = this.endLabels.splice(0);
    const placed: { x: number; y: number; w: number }[] = [];
    const gap = 14;
    const overlaps = (item: (typeof pending)[number], y: number) =>
      placed.some((pill) => Math.abs(pill.y - y) < gap && item.x < pill.x + pill.w && item.x + item.w > pill.x);
    for (const item of [...pending].sort((a, b) => a.priority - b.priority || a.y - b.y)) {
      const options = [item.y, item.y - gap, item.y + gap];
      const y = options.find((option) => option >= item.minY && option <= item.maxY && !overlaps(item, option));
      if (y === undefined) continue;
      placed.push({ x: item.x, y, w: item.w });
      this.label(ctx, item.text, item.x, y, "#f7fafc", true);
    }
  }

  private endFont() {
    return this.font.replace(/^\d+(\.\d+)?px/, "12px");
  }

  private segment(ctx: CanvasRenderingContext2D, line: OverlayLine, width: number, height: number) {
    const series = this.series;
    if (!series) return;
    const x1 = this.xOf(line.t1);
    const x2 = this.xOf(line.t2);
    const y1 = series.priceToCoordinate(line.p1);
    const y2 = series.priceToCoordinate(line.p2);
    if (x1 === null || y1 === null || y2 === null) return;
    const xEnd = line.extendRight ? width : x2;
    if (xEnd === null) return;
    ctx.save();
    ctx.strokeStyle = line.color;
    ctx.lineWidth = line.width ?? 1;
    if (line.dash) ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(xEnd, line.extendRight ? y1 : y2);
    ctx.stroke();
    ctx.restore();
    if (!line.label) return;
    const y = line.extendRight ? y1 : (y1 + y2) / 2;
    const left = Math.min(x1, xEnd);
    const right = Math.max(x1, xEnd);
    const priority = line.labelPriority ?? 1;
    if (line.labelEnd) this.anchorLabel(ctx, line.label, left, right, y - 8, y + 8, width, height, priority);
    else this.anchorLabel(ctx, line.label, left, right, y - 10, y + 10, width, height, priority);
  }

  private glowLabel(ctx: CanvasRenderingContext2D, tag: GlowLabel, width: number) {
    const series = this.series;
    if (!series) return;
    const y = series.priceToCoordinate(tag.price);
    if (y === null) return;
    ctx.save();
    ctx.font = this.font;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    const right = width - 6;
    ctx.shadowColor = tag.color;
    ctx.shadowBlur = 12;
    ctx.fillStyle = tag.color;
    ctx.fillText(tag.word, right, y);
    const wordWidth = ctx.measureText(tag.word).width;
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#e0b15a";
    ctx.fillText(`${tag.lead} `, right - wordWidth, y);
    ctx.restore();
  }

  private visibleSpan(start: number, end: number): { low: number; high: number } | null {
    if (!this.bars.length) return null;
    const from = Math.max(0, Math.floor(start));
    const to = Math.min(this.bars.length - 1, Math.ceil(end));
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let index = from; index <= to; index += 1) {
      const bar = this.bars[index];
      if (!bar?.closed) continue;
      low = Math.min(low, bar.low);
      high = Math.max(high, bar.high);
    }
    if (!Number.isFinite(low)) {
      const last = [...this.bars].reverse().find((bar) => bar.closed);
      if (!last) return null;
      return { low: last.low, high: last.high };
    }
    return { low, high };
  }

  private layoutEdges(height = this.chart?.paneSize().height ?? 0) {
    const series = this.series;
    if (!series || height <= 0) {
      this.laid = [];
      return;
    }
    const off: { mark: EdgeMark; top: boolean }[] = [];
    for (const mark of this.edges) {
      const y = series.priceToCoordinate(mark.price);
      if (y === null) continue;
      if (y < 0) off.push({ mark, top: true });
      else if (y > height) off.push({ mark, top: false });
    }
    const laid: { y: number; pill: string; axis: string; color: string }[] = [];
    const place = (rows: { mark: EdgeMark; top: boolean }[], top: boolean) => {
      rows.forEach((row, index) => {
        const y = top ? 14 + index * 22 : height - 14 - index * 22;
        laid.push({
          y,
          pill: edgeLabel(top, row.mark.label, row.mark.price, row.mark.from),
          axis: row.mark.price.toFixed(2),
          color: row.mark.color,
        });
      });
    };
    place(off.filter((row) => row.top), true);
    place(off.filter((row) => !row.top), false);
    this.laid = laid;
  }

  private drawEdges(ctx: CanvasRenderingContext2D, width: number) {
    for (const item of this.laid) {
      ctx.save();
      ctx.font = this.endFont();
      const wide = ctx.measureText(item.pill).width + 12;
      ctx.restore();
      const x = Math.max(8, width - 18 - wide);
      this.label(ctx, item.pill, x, item.y, "#f7fafc", true);
    }
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, strong = false) {
    const pad = strong ? 6 : 4;
    const arabic = /[\u0600-\u06FF]/.test(text);
    ctx.save();
    ctx.font = strong ? this.endFont() : this.font;
    ctx.textBaseline = "middle";
    ctx.direction = arabic ? "rtl" : "ltr";
    const box = ctx.measureText(text).width;
    const height = 16;
    ctx.fillStyle = strong ? "rgba(7, 9, 13, 0.9)" : "rgba(7, 9, 13, 0.78)";
    ctx.fillRect(x, y - height / 2, box + pad * 2, height);
    if (strong) {
      ctx.strokeStyle = "rgba(247, 250, 252, 0.45)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y - height / 2 + 0.5, Math.max(0, box + pad * 2 - 1), height - 1);
    }
    ctx.fillStyle = color;
    if (arabic) {
      ctx.textAlign = "right";
      ctx.fillText(text, x + box + pad, y);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(text, x + pad, y);
    }
    ctx.restore();
  }
}
