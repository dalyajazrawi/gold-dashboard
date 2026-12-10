"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { formatMichigan } from "@/lib/format";
import { useI18n, levelShort } from "@/lib/i18n";
import { visibleGaps, visibleOrbs, visibleZones } from "@/lib/market/display";
import { chartSignal } from "@/lib/market/signals";
import { preferTargetLabels } from "@/lib/market/target-labels";
import type { Layers } from "@/lib/layers";
import type { Analysis, Candle } from "@/lib/market/types";
import { tradingDayId } from "@/lib/market/time";
import { CandleCountdown } from "./candle-countdown";
import { ChartOverlay, type Band, type GlowLabel, type Shade } from "./chart-overlay";

export type ChartHandle = {
  fit: () => void;
  latest: () => void;
  updateBar: (candle: Candle) => void;
};

const UP = "#3dbe86";
const DOWN = "#ef5b6a";
const BUY = "#22ff88";
const SELL = "#ff4d5e";
const BAR_SECONDS: Record<string, number> = { "5m": 300, "15m": 900, "1H": 3600, "4H": 14400 };

function nearPrice(price: number, high: number, low: number) {
  const limit = Math.max(120, Math.abs(price) * 0.04);
  const top = Math.max(high, low);
  const bottom = Math.min(high, low);
  return top >= price - limit && bottom <= price + limit;
}

function scene(analysis: Analysis, candles: Candle[], layers: Layers, lang: "ar" | "en", labels: {
  breakout: string;
  breakdown: string;
  rangeBox: string;
  targetTag: string;
  sessions: Record<string, string>;
  buy: string;
  sell: string;
  entry: string;
  stop: string;
  tp: string;
  liquiditySwept: string;
}) {
  const shades: Shade[] = [];
  const bands: Band[] = [];
  const last = analysis.priceTime ?? 0;
  const price = analysis.price;
  const closeEnough = (high: number, low: number) => price === null || nearPrice(price, high, low);
  if (layers.premium && analysis.range) {
    shades.push(
      {
        t1: analysis.range.start,
        t2: last,
        p1: analysis.range.high,
        p2: analysis.range.eq,
        fill: "rgba(239, 91, 106, 0.07)",
        fullWidth: true,
        behind: true,
      },
      {
        t1: analysis.range.start,
        t2: last,
        p1: analysis.range.eq,
        p2: analysis.range.low,
        fill: "rgba(61, 190, 134, 0.07)",
        fullWidth: true,
        behind: true,
      },
    );
  }
  if (layers.bullet) {
    for (const bullet of analysis.bullets) {
      bands.push({ t1: bullet.start, t2: bullet.end, fill: "rgba(224, 177, 90, 0.09)", label: "SB" });
    }
  }
  if (layers.zones) {
    const open = chartSignal(analysis.signals);
    const pins = open ? [open.entry, open.stop, ...open.targets.map((target) => target.price)] : [];
    for (const zone of visibleZones(analysis.zones, candles, price, pins)) {
      if (!closeEnough(zone.high, zone.low)) continue;
      const demand = zone.kind === "demand";
      const reversal = zone.kind === "reversal";
      shades.push({
        t1: zone.start,
        t2: zone.end,
        p1: zone.high,
        p2: zone.low,
        fill: reversal ? "rgba(224, 177, 90, 0.10)" : demand ? "rgba(61, 190, 134, 0.16)" : "rgba(239, 91, 106, 0.16)",
        stroke: reversal ? "rgba(224, 177, 90, 0.45)" : demand ? "rgba(61, 190, 134, 0.55)" : "rgba(239, 91, 106, 0.55)",
      });
    }
  }
  if (layers.gaps || layers.ce) {
    for (const gap of visibleGaps(analysis.gaps, candles)) {
      if (!closeEnough(gap.high, gap.low)) continue;
      const showFill = layers.gaps;
      shades.push({
        t1: gap.start,
        t2: gap.end,
        p1: gap.high,
        p2: gap.low,
        fill: showFill
          ? gap.kind === "BPR"
            ? "rgba(224, 177, 90, 0.18)"
            : gap.kind === "IFVG"
              ? "rgba(201, 166, 255, 0.18)"
              : gap.direction === "up"
                ? "rgba(96, 165, 250, 0.16)"
                : "rgba(251, 146, 60, 0.16)"
          : "rgba(0,0,0,0)",
        stroke: showFill && gap.kind !== "FVG" ? "rgba(224, 177, 90, 0.7)" : undefined,
        label: showFill && gap.kind !== "FVG" ? gap.kind : undefined,
        mid: layers.ce,
      });
    }
  }
  if (layers.orb || layers.ce) {
    for (const orb of visibleOrbs(analysis.orbs, analysis.priceTime ?? last)) {
      shades.push({
        t1: orb.start,
        t2: last,
        p1: orb.high,
        p2: orb.low,
        fill: layers.orb ? "rgba(45, 212, 191, 0.13)" : "rgba(0,0,0,0)",
        stroke: layers.orb ? "rgba(45, 212, 191, 0.7)" : undefined,
        label: layers.orb ? `ORB ${labels.sessions[orb.session] ?? ""}` : undefined,
        mid: layers.ce,
      });
    }
  }
  if (layers.boxes) {
    for (const box of analysis.boxes) {
      if (!closeEnough(box.high, box.low)) continue;
      shades.push({
        t1: box.start,
        t2: box.end,
        p1: box.high,
        p2: box.low,
        fill: "rgba(201, 166, 255, 0.12)",
        stroke: "#c9a6ff",
        label: box.status === "active" ? labels.rangeBox : undefined,
      });
    }
  }
  const markers: SeriesMarker<Time>[] = [];
  if (layers.structure) {
    for (const event of analysis.structure.events.slice(-8)) {
      markers.push({
        time: event.time as UTCTimestamp,
        position: event.direction === "up" ? "belowBar" : "aboveBar",
        color: event.direction === "up" ? UP : DOWN,
        shape: event.direction === "up" ? "arrowUp" : "arrowDown",
        text: event.kind,
      });
    }
  }
  if (layers.boxes) {
    for (const box of analysis.boxes) {
      if (!box.eventTime || box.status === "active") continue;
      markers.push({
        time: box.eventTime as UTCTimestamp,
        position: box.status === "breakout" ? "belowBar" : "aboveBar",
        color: "#e0b15a",
        shape: "circle",
        text: box.status === "breakout" ? labels.breakout : labels.breakdown,
      });
    }
  }
  const lines: { price: number; color: string; title: string; style: LineStyle; width: 1 | 2; role: "target" | "other" }[] = [];
  const glow: GlowLabel[] = [];
  if (layers.signals) {
    const signal = chartSignal(analysis.signals);
    if (signal && price !== null) {
      const buy = signal.direction === "buy";
      const side = buy ? labels.buy : labels.sell;
      markers.push({
        time: signal.time as UTCTimestamp,
        position: buy ? "belowBar" : "aboveBar",
        color: buy ? BUY : SELL,
        shape: buy ? "arrowUp" : "arrowDown",
        text: side,
      });
      const addLine = (value: number, title: string, color: string, style: LineStyle, width: 1 | 2, role: "target" | "other" = "other") => {
        lines.push({ price: value, color, title, style, width, role });
      };
      addLine(signal.entry, "", "#e0b15a", LineStyle.Solid, 2);
      glow.push({ price: signal.entry, lead: labels.entry, word: side, color: buy ? BUY : SELL });
      addLine(signal.stop, labels.stop, "#ff8b7a", LineStyle.Dashed, 1);
      signal.targets.forEach((target, index) => {
        const marked = signal.tpHit > index;
        const kind = target.kind ? levelShort({ kind: target.kind, session: target.session }, lang) : target.swing === "high" ? (lang === "ar" ? "قمة" : "Swing high") : target.swing === "low" ? (lang === "ar" ? "قاع" : "Swing low") : "";
        const title =
          index === 3
            ? `${lang === "ar" ? "TP4 سيولة" : "TP4 liquidity"}${kind ? ` · ${kind}` : ""}${marked ? " ✅" : ""}`
            : `${labels.tp}${index + 1}${marked ? " ✅" : ""} 1:${target.rr.toFixed(1)}`;
        addLine(target.price, title, target.source === "r" ? "#8ea0b8" : "#3dbe86", LineStyle.Dotted, 1, "target");
      });
    }
  }
  const segments = [...(layers.obFvgBos ? analysis.obFvgBos.lines : [])];
  if (layers.liquidity) {
    for (const level of analysis.chartLevels) {
      segments.push({
        t1: level.formedAt,
        p1: level.price,
        t2: level.formedAt,
        p2: level.price,
        color: "rgba(201, 166, 255, 0.9)",
        dash: true,
        width: 1,
        label: `${levelShort(level, lang)}${level.note ? ` ${level.note}` : ""}`,
        extendRight: true,
        labelEnd: true,
        labelPriority: 0,
      });
    }
    const swept = analysis.sweptLiquidity;
    if (swept?.hitAt) {
      segments.push({
        t1: swept.hitAt,
        p1: swept.price,
        t2: swept.hitAt + 300,
        p2: swept.price,
        color: "rgba(201, 166, 255, 0.35)",
        dash: true,
        width: 1,
        label: `${levelShort(swept, lang)}${swept.note ? ` ${swept.note}` : ""} ✅ ${labels.liquiditySwept}`,
      });
    }
  }
  if (analysis.invalidation) {
    lines.push({
      price: analysis.invalidation.price,
      color: "#ff8b7a",
      title: analysis.invalidation.side === "below" ? (lang === "ar" ? "يفشل تحت" : "Fails below") : lang === "ar" ? "يفشل فوق" : "Fails above",
      style: LineStyle.Dashed,
      width: 2,
      role: "other",
    });
  }
  if (layers.premium && analysis.range) {
    lines.push({
      price: analysis.range.eq,
      color: "#8ea0b8",
      title: lang === "ar" ? "تعادل" : "EQ",
      style: LineStyle.Dotted,
      width: 1,
      role: "other",
    });
  }
  if (layers.obFvgBos) {
    for (const box of analysis.obFvgBos.boxes) {
      shades.push({
        t1: box.t1,
        t2: box.t2,
        p1: box.high,
        p2: box.low,
        fill: box.fill,
        stroke: box.stroke,
        label: box.label,
        labelCenter: box.labelCenter,
        labelEnd: box.labelEnd,
        extendRight: box.extendRight,
      });
    }
    for (const mark of analysis.obFvgBos.markers) {
      markers.push({
        time: mark.time as UTCTimestamp,
        position: mark.position,
        color: mark.color,
        shape: mark.shape,
        text: mark.text,
      });
    }
  }
  const ordered = preferTargetLabels(lines);
  const scale = zoneScale(price, shades, analysis.chartLevels);
  return {
    shades,
    bands,
    markers,
    lines: ordered.map((line) => {
      const source = lines.find((item) => item.role === line.role && item.price === line.price) ?? lines.find((item) => item.price === line.price);
      return {
        price: line.price,
        title: line.title,
        color: source?.color ?? "#3dbe86",
        style: source?.style ?? LineStyle.Dotted,
        width: source?.width ?? 1,
      };
    }),
    glow,
    segments,
    vwap: layers.vwap ? analysis.vwap : [],
    scale,
  };
}

/** Pull the price scale just far enough to show the near edge of a zone within $40. */
function zoneScale(price: number | null, shades: Shade[], levels: { price: number }[]) {
  if (price === null) return null;
  let min = price;
  let max = price;
  const reach = 40;
  const show = 8;
  for (const shade of shades) {
    if (!shade.label || shade.behind) continue;
    const top = Math.max(shade.p1, shade.p2);
    const bottom = Math.min(shade.p1, shade.p2);
    if (top < price && price - top <= reach) min = Math.min(min, Math.max(bottom, top - show));
    if (bottom > price && bottom - price <= reach) max = Math.max(max, Math.min(top, bottom + show));
  }
  for (const level of levels) {
    if (level.price < price && price - level.price <= reach) min = Math.min(min, level.price - 2);
    if (level.price > price && level.price - price <= reach) max = Math.max(max, level.price + 2);
  }
  if (min === price && max === price) return null;
  return { min, max };
}

export const ChartView = forwardRef<
  ChartHandle,
  { candles: Candle[]; analysis: Analysis; layers: Layers; timeframe: string }
>(function ChartView({ candles, analysis, layers, timeframe }, ref) {
    const { lang, t } = useI18n();
    const host = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
    const vwapRef = useRef<ISeriesApi<"Line"> | null>(null);
    const scaleLowRef = useRef<ISeriesApi<"Line"> | null>(null);
    const scaleHighRef = useRef<ISeriesApi<"Line"> | null>(null);
    const overlayRef = useRef<ChartOverlay | null>(null);
    const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
    const linesRef = useRef<IPriceLine[]>([]);
    const lineKeyRef = useRef("");
    const fitted = useRef<string>("");
    const seen = useRef<Candle[]>([]);
    const fontRef = useRef("12px sans-serif");
    const countdownRef = useRef<CandleCountdown | null>(null);

    useImperativeHandle(ref, () => ({
      fit: () => chartRef.current?.timeScale().fitContent(),
      latest: () => chartRef.current?.timeScale().scrollToRealTime(),
      updateBar: (candle: Candle) => {
        const series = seriesRef.current;
        if (!series) return;
        series.update({
          time: candle.time as UTCTimestamp,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        });
        const prev = seen.current;
        const last = prev[prev.length - 1];
        if (last && last.time === candle.time) {
          seen.current = [...prev.slice(0, -1), { ...last, ...candle }];
        }
        countdownRef.current?.setCandle(candle.time, BAR_SECONDS[timeframe] ?? 300, candle.close, candle.close >= candle.open);
      },
    }));

    useEffect(() => {
      const el = host.current;
      if (!el) return;
      const chart = createChart(el, {
        autoSize: true,
        layout: {
          background: { type: ColorType.Solid, color: "#0b0e14" },
          textColor: "#93a0b4",
          fontFamily: getComputedStyle(document.body).fontFamily,
        },
        grid: {
          vertLines: { color: "#18202c" },
          horzLines: { color: "#18202c" },
        },
        crosshair: { mode: CrosshairMode.Normal },
        rightPriceScale: { borderColor: "#243044" },
        localization: {
          locale: "en-US",
          timeFormatter: (time: Time) => (typeof time === "number" ? `${formatMichigan(time, true)} ET` : ""),
        },
        timeScale: {
          borderColor: "#243044",
          timeVisible: true,
          secondsVisible: false,
          tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => {
            if (typeof time !== "number") return null;
            if (tickMarkType === TickMarkType.Time || tickMarkType === TickMarkType.TimeWithSeconds) {
              return formatMichigan(time);
            }
            return formatMichigan(time, true).slice(5, 10);
          },
        },
      });
      const series = chart.addSeries(CandlestickSeries, {
        upColor: UP,
        downColor: DOWN,
        wickUpColor: UP,
        wickDownColor: DOWN,
        borderVisible: false,
      });
      const vwap = chart.addSeries(LineSeries, {
        color: "#e0b15a",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      const hiddenLine = {
        color: "rgba(0,0,0,0)",
        lineVisible: false,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      } as const;
      const scaleLow = chart.addSeries(LineSeries, hiddenLine);
      const scaleHigh = chart.addSeries(LineSeries, hiddenLine);
      const overlay = new ChartOverlay();
      const countdown = new CandleCountdown();
      series.attachPrimitive(overlay);
      series.attachPrimitive(countdown);
      const markers = createSeriesMarkers(series, []);
      const pane = chart.panes()[0];
      if (pane) {
        createTextWatermark(pane, {
          horzAlign: "center",
          vertAlign: "center",
          lines: [
            {
              text: "سِكّة",
              color: "rgba(224,177,90,0.09)",
              fontSize: 64,
              fontFamily: "sans-serif",
              fontStyle: "",
            },
          ],
        });
      }
      chartRef.current = chart;
      seriesRef.current = series;
      vwapRef.current = vwap;
      scaleLowRef.current = scaleLow;
      scaleHighRef.current = scaleHigh;
      overlayRef.current = overlay;
      countdownRef.current = countdown;
      markersRef.current = markers;
      const tick = window.setInterval(() => countdown.refresh(), 1000);
      return () => {
        window.clearInterval(tick);
        chart.remove();
        chartRef.current = null;
        countdownRef.current = null;
        seriesRef.current = null;
        vwapRef.current = null;
        scaleLowRef.current = null;
        scaleHighRef.current = null;
        overlayRef.current = null;
        markersRef.current = null;
        linesRef.current = [];
        lineKeyRef.current = "";
        fitted.current = "";
        seen.current = [];
      };
    }, []);

    useEffect(() => {
      const apply = () => {
        fontRef.current = `13px ${getComputedStyle(document.body).fontFamily}`;
        chartRef.current?.applyOptions({ layout: { fontFamily: getComputedStyle(document.body).fontFamily } });
      };
      apply();
      void document.fonts?.ready.then(apply);
    }, [lang]);

    useEffect(() => {
      const series = seriesRef.current;
      const chart = chartRef.current;
      if (!series || !chart || !candles.length) return;
      const bar = (candle: Candle) => ({
        time: candle.time as UTCTimestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      });
      const prev = seen.current;
      const appended =
        prev.length > 0 &&
        candles.length === prev.length + 1 &&
        candles[candles.length - 2]?.time === prev[prev.length - 1]?.time;
      const replacedLast =
        prev.length === candles.length &&
        prev.length > 0 &&
        candles[0]?.time === prev[0]?.time &&
        candles[candles.length - 1]?.time === prev[prev.length - 1]?.time;
      if ((appended || replacedLast) && fitted.current === timeframe) {
        if (appended) series.update(bar(candles[candles.length - 2]));
        series.update(bar(candles[candles.length - 1]));
      } else {
        series.setData(candles.map(bar));
        if (fitted.current !== timeframe) {
          const span = timeframe === "5m" ? 360 : timeframe === "15m" ? 220 : timeframe === "1H" ? 120 : 80;
          const from = Math.max(0, candles.length - span);
          chart.timeScale().setVisibleLogicalRange({ from, to: candles.length + 3 });
          fitted.current = timeframe;
        }
      }
      seen.current = candles;
      const last = candles[candles.length - 1];
      countdownRef.current?.setCandle(last.time, BAR_SECONDS[timeframe] ?? 300, last.close, last.close >= last.open);
    }, [candles, timeframe]);

    useEffect(() => {
      const drawn = scene(analysis, candles, layers, lang, {
        breakout: t.breakout,
        breakdown: t.breakdown,
        rangeBox: t.rangeBox,
        targetTag: t.targetTag,
        sessions: t.sessions,
        buy: t.buy,
        sell: t.sell,
        entry: t.entry,
        stop: t.stop,
        tp: t.tp,
        liquiditySwept: t.liquiditySwept,
      });
      const times = candles.map((candle) => candle.time);
      const timeSet = new Set(times);
      markersRef.current?.setMarkers(
        drawn.markers.flatMap((marker) => {
          const stamp = marker.time as number;
          if (timeSet.has(stamp)) return [marker];
          const host = [...times].reverse().find((time) => time <= stamp);
          if (host === undefined) return [];
          return [{ ...marker, time: host as UTCTimestamp }];
        }),
      );
      vwapRef.current?.setData(
        drawn.vwap
          .filter((point) => tradingDayId(point.time) === analysis.day.date)
          .map((point) => ({ time: point.time as UTCTimestamp, value: point.value })),
      );
      const older = candles[candles.length - 2];
      const newer = candles[candles.length - 1];
      const pad =
        drawn.scale && older && newer
          ? (value: number) => [
              { time: older.time as UTCTimestamp, value },
              { time: newer.time as UTCTimestamp, value },
            ]
          : null;
      scaleLowRef.current?.setData(pad && drawn.scale ? pad(drawn.scale.min) : []);
      scaleHighRef.current?.setData(pad && drawn.scale ? pad(drawn.scale.max) : []);
      const series = seriesRef.current;
      const lineKey = drawn.lines.map((line) => `${line.price}|${line.title}|${line.color}|${line.style}`).join(";");
      if (series && lineKey !== lineKeyRef.current) {
        for (const line of linesRef.current) series.removePriceLine(line);
        linesRef.current = drawn.lines.map((line) =>
          series.createPriceLine({
            price: line.price,
            color: line.color,
            title: line.title,
            lineStyle: line.style,
            lineWidth: line.width,
            axisLabelVisible: true,
          }),
        );
        lineKeyRef.current = lineKey;
      }
      overlayRef.current?.setModel(
        drawn.shades,
        drawn.bands,
        candles.map((candle) => ({ time: candle.time })),
        fontRef.current,
        drawn.glow,
        drawn.segments,
      );
    }, [analysis, layers, lang, t, candles]);

    return <div ref={host} dir="ltr" className="h-full w-full" />;
  }
);
