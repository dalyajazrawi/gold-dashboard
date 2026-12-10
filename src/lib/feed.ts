import { dedupeCandles } from "./market/candles";
import type { Candle, MarketBundle, Timeframe } from "./market/types";

const CALENDAR = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const TV_SOCKET = "wss://data.tradingview.com/socket.io/websocket";
const SYMBOL = "OANDA:XAUUSD";

const SERIES: Record<Timeframe, { resolution: string; bars: number; seconds: number }> = {
  "5m": { resolution: "5", bars: 1600, seconds: 300 },
  "15m": { resolution: "15", bars: 800, seconds: 900 },
  "1H": { resolution: "60", bars: 500, seconds: 3600 },
  "4H": { resolution: "240", bars: 300, seconds: 14400 },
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

function pack(value: unknown) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return `~m~${text.length}~m~${text}`;
}

function unpack(raw: string) {
  const packets: string[] = [];
  let index = 0;
  while (index < raw.length) {
    if (!raw.startsWith("~m~", index)) break;
    index += 3;
    const mark = raw.indexOf("~m~", index);
    if (mark < 0) break;
    const length = Number(raw.slice(index, mark));
    index = mark + 3;
    packets.push(raw.slice(index, index + length));
    index += length;
  }
  return packets;
}

type SocketCtor = new (url: string, options?: { headers?: Record<string, string> }) => WebSocket;

function loadSeries(timeframe: Timeframe): Promise<Candle[]> {
  return loadBars(timeframe, SERIES[timeframe], 40, 0);
}

export function loadHistory(key: string, resolution: string, bars: number, seconds: number): Promise<Candle[]> {
  return loadBars(`${key}-${bars}`, { resolution, bars, seconds });
}

function loadMinute(): Promise<Candle[]> {
  return loadBars("1m", { resolution: "1", bars: 7000, seconds: 60 }).catch(() => []);
}

/** Latest chart bar only. Never served from the history cache. */
export function loadQuote(timeframe: Timeframe): Promise<Candle> {
  const spec = SERIES[timeframe];
  return loadBars(`quote-${timeframe}`, { resolution: spec.resolution, bars: 2, seconds: spec.seconds }, 1, 0).then((rows) => rows[rows.length - 1]);
}

function loadBars(
  key: string,
  spec: { resolution: string; bars: number; seconds: number },
  minCount = 40,
  ttl = TTL,
): Promise<Candle[]> {
  const hit = slots.get(key);
  if (ttl > 0 && hit && Date.now() - hit.at < ttl && hit.candles.length >= minCount) return Promise.resolve(hit.candles);
  const Socket = WebSocket as unknown as SocketCtor;
  return new Promise((resolve, reject) => {
    const socket = new Socket(TV_SOCKET, { headers: { Origin: "https://www.tradingview.com" } });
    const timer = setTimeout(() => {
      socket.close();
      reject(new FeedError("TradingView candle request timed out"));
    }, 15_000);
    let rows: number[][] | null = null;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      if (!rows?.length) {
        reject(new FeedError("TradingView returned no XAUUSD candles"));
        return;
      }
      const now = Date.now() / 1000;
      const candles = dedupeCandles(
        rows.map((row) => ({
          time: Math.floor(row[0]),
          open: row[1],
          high: row[2],
          low: row[3],
          close: row[4],
          volume: Number.isFinite(row[5]) ? row[5] : 0,
          closed: row[0] + spec.seconds <= now,
        })),
      );
      if (candles.length < minCount) {
        reject(new FeedError("TradingView returned too few XAUUSD candles"));
        return;
      }
      slots.set(key, { at: Date.now(), candles });
      resolve(candles);
    };
    socket.addEventListener("open", () => {
      const send = (method: string, params: unknown[]) => socket.send(pack({ m: method, p: params }));
      send("set_auth_token", ["unauthorized_user_token"]);
      send("chart_create_session", ["cs1", ""]);
      send("resolve_symbol", ["cs1", "sym1", `={"symbol":"${SYMBOL}","adjustment":"splits","session":"regular"}`]);
      send("create_series", ["cs1", "s1", "s1", "sym1", spec.resolution, spec.bars, ""]);
    });
    socket.addEventListener("message", (event) => {
      const raw = typeof event.data === "string" ? event.data : "";
      for (const packet of unpack(raw)) {
        if (packet.startsWith("~h~")) {
          socket.send(pack(packet));
          continue;
        }
        if (!packet.startsWith("{")) continue;
        let message: { m?: string; p?: unknown[] };
        try {
          message = JSON.parse(packet) as { m?: string; p?: unknown[] };
        } catch {
          continue;
        }
        const payload = message.p?.[1];
        if (payload && typeof payload === "object" && "s1" in payload) {
          const series = (payload as { s1?: { s?: { v: number[] }[] } }).s1?.s;
          if (Array.isArray(series) && series.length) rows = series.map((item) => item.v);
        }
        if (message.m === "series_completed" && rows) finish();
      }
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new FeedError("TradingView candle connection failed"));
    });
  });
}

const HIGHER_TTL = 5 * 60 * 1000;

/** Daily and long 4-hour history for the chart only. Reused for five minutes. */
async function loadDailyBars(): Promise<Candle[]> {
  try {
    const rows = await loadBars("higher-daily", { resolution: "1D", bars: 520, seconds: 86400 }, 30, HIGHER_TTL);
    if (rows.length >= 30) return rows;
  } catch {
    /* TradingView sometimes wants "D" instead of "1D". */
  }
  return loadBars("higher-daily-d", { resolution: "D", bars: 520, seconds: 86400 }, 30, HIGHER_TTL).catch(() => [] as Candle[]);
}

export function loadHigherFrames(): Promise<{ daily: Candle[]; zoneH4: Candle[] }> {
  return Promise.all([
    loadDailyBars(),
    loadBars("higher-h4", { resolution: "240", bars: 1600, seconds: 14400 }, 30, HIGHER_TTL).catch(() => [] as Candle[]),
  ]).then(([daily, zoneH4]) => ({ daily, zoneH4 }));
}

export async function loadMarket(timeframe: Timeframe): Promise<MarketBundle> {
  const [chart, fine, h4, minute, higher] = await Promise.all([
    loadSeries(timeframe),
    timeframe === "5m" ? Promise.resolve(null) : loadSeries("5m"),
    timeframe === "4H" ? Promise.resolve(null) : loadSeries("4H"),
    loadMinute(),
    loadHigherFrames(),
  ]);
  return {
    symbol: SYMBOL,
    displaySymbol: "XAUUSD",
    venue: "OANDA",
    timeframe,
    fetchedAt: Date.now(),
    chart,
    fine: fine ?? chart,
    h4: h4 ?? chart,
    minute,
    daily: higher.daily,
    zoneH4: higher.zoneH4,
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
