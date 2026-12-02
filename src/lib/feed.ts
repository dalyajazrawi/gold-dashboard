import { dedupeCandles } from "./market/candles";
import type { Candle, MarketBundle, Timeframe } from "./market/types";

const INST = "XAU-USDT-SWAP";
const OKX = "https://www.okx.com/api/v5/market/candles";
const CALENDAR = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";

const WANT: Record<string, number> = {
  "5m": 900,
  "15m": 500,
  "1H": 360,
  "4H": 220,
};

type Slot = { at: number; candles: Candle[] };
const slots = new Map<string, Slot>();
const TTL = 12_000;

let newsCache: { at: number; events: NewsEvent[] } | null = null;

export type NewsEvent = {
  id: string;
  title: string;
  time: number;
  impact: "High" | "Medium";
  forecast: string | null;
  previous: string | null;
};

export class FeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedError";
  }
}

function parseRow(row: string[]): Candle | null {
  const time = Math.floor(Number(row[0]) / 1000);
  const open = Number(row[1]);
  const high = Number(row[2]);
  const low = Number(row[3]);
  const close = Number(row[4]);
  const contracts = Number(row[5]);
  const base = Number(row[6]);
  if (![time, open, high, low, close].every(Number.isFinite) || high < low) return null;
  const volume = Number.isFinite(base) && base > 0 ? base : Number.isFinite(contracts) ? contracts : 0;
  return { time, open, high, low, close, volume, closed: row[8] !== "0" };
}

async function fetchPage(bar: string, after?: string): Promise<string[][]> {
  const url = new URL(OKX);
  url.searchParams.set("instId", INST);
  url.searchParams.set("bar", bar);
  url.searchParams.set("limit", "300");
  if (after) url.searchParams.set("after", after);
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
    headers: { accept: "application/json", "user-agent": "sikka-desk" },
  });
  if (!response.ok) throw new FeedError(`OKX HTTP ${response.status}`);
  const body = (await response.json()) as { code?: string; msg?: string; data?: string[][] };
  if (body.code !== "0" || !Array.isArray(body.data)) throw new FeedError(body.msg || "OKX rejected the candle request");
  return body.data;
}

async function fetchBars(bar: string, want: number): Promise<Candle[]> {
  const hit = slots.get(bar);
  if (hit && Date.now() - hit.at < TTL && hit.candles.length >= Math.min(want, 80)) return hit.candles;
  const rows: Candle[] = [];
  let after: string | undefined;
  for (let page = 0; page < 6 && rows.length < want; page += 1) {
    const data = await fetchPage(bar, after);
    if (!data.length) break;
    for (const row of data) {
      const candle = parseRow(row);
      if (candle) rows.push(candle);
    }
    const oldest = data[data.length - 1]?.[0];
    if (!oldest || oldest === after || data.length < 300) break;
    after = oldest;
  }
  const candles = dedupeCandles(rows);
  if (candles.length < 40) throw new FeedError("OKX returned too few gold candles");
  slots.set(bar, { at: Date.now(), candles });
  return candles;
}

export async function loadMarket(timeframe: Timeframe): Promise<MarketBundle> {
  const chartBar = timeframe;
  const [chart, fine, h4] = await Promise.all([
    fetchBars(chartBar, WANT[chartBar] ?? 500),
    chartBar === "5m" ? Promise.resolve(null) : fetchBars("5m", WANT["5m"]),
    chartBar === "4H" ? Promise.resolve(null) : fetchBars("4H", WANT["4H"]),
  ]);
  return {
    symbol: "XAU-USDT-SWAP",
    displaySymbol: "XAUUSDT",
    venue: "OKX",
    timeframe,
    fetchedAt: Date.now(),
    chart,
    fine: fine ?? chart,
    h4: h4 ?? chart,
  };
}

function blank(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

export async function loadNews(): Promise<NewsEvent[]> {
  if (newsCache && Date.now() - newsCache.at < 10 * 60 * 1000) return newsCache.events;
  const response = await fetch(CALENDAR, {
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
    headers: { accept: "application/json", "user-agent": "sikka-desk" },
  });
  if (!response.ok) throw new FeedError(`Calendar HTTP ${response.status}`);
  const body = (await response.json()) as unknown;
  if (!Array.isArray(body)) throw new FeedError("Calendar payload was not a list");
  const events: NewsEvent[] = [];
  for (const row of body) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    if (item.country !== "USD") continue;
    if (item.impact !== "High" && item.impact !== "Medium") continue;
    const title = blank(item.title);
    const time = typeof item.date === "string" ? Date.parse(item.date) : NaN;
    if (!title || !Number.isFinite(time)) continue;
    events.push({
      id: `${time}-${title}`,
      title,
      time,
      impact: item.impact,
      forecast: blank(item.forecast),
      previous: blank(item.previous),
    });
  }
  events.sort((a, b) => a.time - b.time);
  newsCache = { at: Date.now(), events };
  return events;
}
