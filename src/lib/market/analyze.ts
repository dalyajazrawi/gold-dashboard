import { closedCandles, dayStats, latestCandle, pivotFor, previousDay, resampleUtcDays, validCandle } from "./candles";
import { chartZones } from "./entries";
import { SIGNAL_ENGINE, REQUIRE_BOS_ALIGNMENT } from "./engine";
import { higherLiquidity, higherZones } from "./higher-display";
import { buildObFvgBos } from "./ob-fvg-bos";
import { buildGaps, lastTrendChange } from "./gaps";
import {
  buildBoxes,
  buildJournal,
  buildLevels,
  dealingRange,
  chartLiquidity,
  displayLevels,
  displayLiquidityCandidates,
  equalClusters,
  markHits,
  pickNearest,
  projectPath,
  rawSwingsForClusters,
  sessionVwap,
} from "./liquidity";
import { buildSignals, signalJournal, type ZoneSkip } from "./signals";
import { readStructure } from "./structure";
import { SESSION_DEFS, silverBulletsAround, tradingDayId, tradingDayStart, windowsAround } from "./time";
import type { Analysis, Candle, MarketBundle, Orb, Timeframe } from "./types";

function clean(candles: Candle[]): Candle[] {
  return candles.filter(validCandle);
}

function orbsFrom(fine: Candle[], nowSec: number): Orb[] {
  const windows = windowsAround(nowSec, 1, 0);
  const orbs: Orb[] = [];
  for (const def of SESSION_DEFS) {
    const matches = windows.filter((w) => w.id === def.id && w.start <= nowSec);
    for (const window of matches) {
      const orbEnd = window.start + 15 * 60;
      const rows = fine.filter((c) => c.time >= window.start && c.time < orbEnd);
      if (rows.length < 2) continue;
      if (rows[0].time - window.start > 5 * 60) continue;
      if (rows[rows.length - 1].time < window.start + 10 * 60) continue;
      const high = Math.max(...rows.map((c) => c.high));
      const low = Math.min(...rows.map((c) => c.low));
      if (!(high >= low)) continue;
      orbs.push({
        id: `orb-${def.id}-${window.start}`,
        session: def.id,
        start: window.start,
        end: rows[rows.length - 1].time,
        high,
        low,
        ce: (high + low) / 2,
      });
    }
  }
  return orbs;
}

export function analyze(bundle: MarketBundle, nowSec = Math.floor(Date.now() / 1000)): Analysis {
  const chart = clean(bundle.chart);
  const fine = clean(bundle.fine.length ? bundle.fine : bundle.chart);
  const h4 = clean(bundle.h4);
  const priceCandle = latestCandle([chart, fine]);
  const price = priceCandle?.close ?? null;
  const priceTime = priceCandle?.time ?? null;
  const pivot = pivotFor(bundle.timeframe);
  const structure = readStructure(chart, pivot);
  const htfSource = bundle.timeframe === "4H" ? resampleUtcDays(h4.length ? h4 : chart) : h4;
  const htfEnough = closedCandles(htfSource).length >= 20;
  const htfStructure = readStructure(htfSource, 2);
  const day = dayStats(fine, nowSec);
  if (price !== null && day.open !== null) {
    day.last = price;
    day.change = price - day.open;
    day.changePct = day.open !== 0 ? ((price - day.open) / day.open) * 100 : null;
  }
  const prev = previousDay(fine, day.date);
  const zones = chartZones(fine.length ? fine : chart);
  const gaps = price !== null ? buildGaps(chart, structure.atr, price) : [];
  const vwapAll = sessionVwap(chart);
  const todayKey = day.date;
  const vwap = vwapAll.points.filter((point) => tradingDayId(point.time) === todayKey);
  const range = dealingRange(chart, structure);
  const orbs = orbsFrom(fine, nowSec);
  const first = chart[0]?.time ?? nowSec;
  const last = chart[chart.length - 1]?.time ?? nowSec;
  const bullets = silverBulletsAround(nowSec, 3, 1).filter((b) => b.end >= first && b.start <= last);
  const sessions = windowsAround(nowSec, 1, 0);
  const levels = buildLevels({
    fine,
    h4Structure: htfStructure,
    chartSwings: rawSwingsForClusters(chart, pivot),
    atr: structure.atr || htfStructure.atr,
    prev,
    nowSec,
    sessions,
  });
  markHits(levels, [fine, chart, h4]);
  const clusters = equalClusters(rawSwingsForClusters(chart, pivot), Math.max((structure.atr || 1) * 0.22, 1.2));
  const boxes = buildBoxes(chart, structure.atr || 1, clusters);
  const dayStart = tradingDayStart(nowSec);
  const zoneSkips: ZoneSkip[] = [];
  const levelSeeds = levels
    .filter((level) =>
      (level.kind === "pdh" || level.kind === "sessionHigh" || level.kind === "h4High" || level.kind === "eqHigh"
        ? "buy"
        : level.kind === "pdl" || level.kind === "sessionLow" || level.kind === "h4Low" || level.kind === "eqLow"
          ? "sell"
          : null) !== null,
    )
    .map((level) => ({
      price: level.price,
      time: level.formedAt,
      direction: (level.kind === "pdh" || level.kind === "sessionHigh" || level.kind === "h4High" || level.kind === "eqHigh" ? "buy" : "sell") as "buy" | "sell",
    }));
  const obFvgBos = buildObFvgBos(chart, { requireTrend: REQUIRE_BOS_ALIGNMENT, levels: levelSeeds, minute: bundle.minute });
  const signals = buildSignals({
    fine,
    chart,
    engine: SIGNAL_ENGINE,
    obSetups: obFvgBos.setups,
    levels,
    zones,
    gaps,
    events: structure.events,
    htfEvents: htfEnough ? htfStructure.events : [],
    nowSec,
    range,
    vwap,
    orbs,
    minute: bundle.minute,
    zoneSkips,
  });
  const journal = buildJournal({ events: structure.events, levels, boxes, dayStart });
  journal.entries.push(...signalJournal(signals, dayStart));
  journal.entries.sort((a, b) => a.time - b.time);
  const live = price ?? day.last ?? 0;
  const projection = price === null ? { path: [], mode: "flat" as const } : projectPath(levels, structure.trend, live);
  const nearest = price === null ? null : pickNearest(levels, structure.trend, live);
  const shown = price === null ? { chart: [], table: [] } : displayLevels(levels, structure.trend, live, dayStart);
  const closedRows = closedCandles(chart).filter((candle) => candle.closed);
  const closedPrice = closedRows.at(-1)?.close ?? live;
  const chartStep = closedRows.length > 1 ? closedRows[closedRows.length - 1].time - closedRows[closedRows.length - 2].time : 300;
  const chartEnd = (closedRows.at(-1)?.time ?? nowSec) + chartStep;
  const longH4 = bundle.zoneH4?.length ? bundle.zoneH4 : h4;
  const liquidityCandidates = [
    ...displayLiquidityCandidates({
      levels,
      candles: chart,
      swings: structure.swings,
      sessions,
      nowSec,
    }),
    ...higherLiquidity(bundle.daily ?? [], longH4, chart),
  ];
  const liquidity = price === null ? { above: null, below: null, swept: null } : chartLiquidity(liquidityCandidates, closedPrice);
  const htfBoxes = price === null ? [] : higherZones(bundle.daily ?? [], longH4, closedPrice, chartEnd);
  const invalidation =
    structure.trend === "up" && structure.protectedLow !== null
      ? { price: structure.protectedLow, side: "below" as const }
      : structure.trend === "down" && structure.protectedHigh !== null
        ? { price: structure.protectedHigh, side: "above" as const }
        : null;

  return {
    enough: closedCandles(chart).length >= 30,
    trend: structure.trend,
    htfTrend: htfEnough ? htfStructure.trend : "flat",
    htfLabel: bundle.timeframe === "4H" ? "1D" : "4H",
    htfEnough,
    lastChange: lastTrendChange(structure.events),
    invalidation,
    nearest,
    structure,
    zones,
    gaps,
    obFvgBos: { ...obFvgBos, boxes: [...obFvgBos.boxes, ...htfBoxes] },
    vwap,
    vwapMode: vwapAll.mode,
    range,
    orbs,
    bullets,
    levels,
    chartLevels: [liquidity.above, liquidity.below].filter((level): level is NonNullable<typeof level> => level !== null),
    sweptLiquidity: liquidity.swept,
    tableLevels: shown.table,
    boxes,
    journal: journal.entries,
    trendChanges: journal.trendChanges,
    targetsHit: journal.targetsHit,
    signals,
    zoneSkips,
    day,
    prevDay: prev,
    price,
    priceTime,
    path: projection.path,
    pathMode: projection.mode,
  };
}

export function isTimeframe(value: string): value is Timeframe {
  return value === "5m" || value === "15m" || value === "1H" || value === "4H";
}
