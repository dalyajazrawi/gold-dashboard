"use client";

import {
  Clock3,
  Crosshair,
  Layers as LayersIcon,
  LocateFixed,
  Newspaper,
  Route,
  ScrollText,
  Target,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartView, type ChartHandle } from "@/components/chart-view";
import {
  HowItWorks,
  LayersForm,
  LogPanel,
  NewsPanel,
  PathMap,
  SignalsPanel,
  SignedChange,
  TargetsTable,
  TodayPanel,
} from "@/components/panels";
import { SessionClock } from "@/components/session-clock";
import { AlertToasts, useSignalAlerts } from "@/components/signal-alerts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { formatMichigan, formatPrice } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { I18nProvider, levelReason, useI18n } from "@/lib/i18n";
import { DEFAULT_LAYERS, type Layers } from "@/lib/layers";
import { analyze } from "@/lib/market/analyze";
import { stabilizeSignals } from "@/lib/market/signals";
import { mergeRolledChart, quoteAction, rollChart, sealClosedBar } from "@/lib/market/tick";
import type { Candle, MarketBundle, Signal, Timeframe } from "@/lib/market/types";
import type { NewsEvent } from "@/lib/feed";

const TIMEFRAMES: Timeframe[] = ["5m", "15m", "1H", "4H"];
const BAR_SECONDS: Record<Timeframe, number> = { "5m": 300, "15m": 900, "1H": 3600, "4H": 14400 };
const SIGNAL_MEMORY = "sikka-open-signals-v17";

function readRememberedSignals(): Signal[] {
  try {
    const raw = window.localStorage.getItem(SIGNAL_MEMORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Signal[]) : [];
  } catch {
    return [];
  }
}

function writeRememberedSignals(signals: Signal[]) {
  try {
    window.localStorage.setItem(SIGNAL_MEMORY, JSON.stringify(signals.slice(0, 20)));
  } catch {
    // The in-memory copy still keeps the open signal stable for this visit.
  }
}

function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="size-9" aria-hidden>
      <circle cx="16" cy="16" r="13" fill="#14100a" stroke="#e0b15a" strokeWidth="1.6" />
      <path d="M16 6.5v3.2M16 22.3v3.2" stroke="#f0d59a" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="14.2" y="10.2" width="3.6" height="11.6" rx="0.6" fill="#e0b15a" />
    </svg>
  );
}

function tone(trend: "up" | "down" | "flat") {
  if (trend === "up") return "border-[#1f6b4d] bg-[linear-gradient(160deg,#14382c_0%,#10151d_62%)]";
  if (trend === "down") return "border-[#8a3040] bg-[linear-gradient(160deg,#3a1820_0%,#10151d_62%)]";
  return "border-border bg-card";
}

function Desk() {
  const { t, lang, setLang } = useI18n();
  const [tf, setTf] = useState<Timeframe>("5m");
  const [layers, setLayers] = useState<Layers>(DEFAULT_LAYERS);
  const [layersOpen, setLayersOpen] = useState(false);
  const [bundle, setBundle] = useState<MarketBundle | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [news, setNews] = useState<NewsEvent[] | null>(null);
  const [newsError, setNewsError] = useState(false);
  const [newsLoading, setNewsLoading] = useState(true);
  const [desktop, setDesktop] = useState(false);
  const chartRef = useRef<ChartHandle>(null);
  const layersWrap = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const bundleRef = useRef<MarketBundle | null>(null);
  const rememberedSignals = useRef<Signal[]>([]);
  const liveBar = useRef<Candle | null>(null);
  const lastReload = useRef(0);
  const [memoryReady, setMemoryReady] = useState(false);
  const [tick, setTick] = useState<Candle | null>(null);
  const now = useNow(15_000);

  const load = useCallback(async (timeframe: Timeframe, quiet: boolean) => {
    const id = ++request.current;
    try {
      const response = await fetch(`/api/market?tf=${timeframe}`, { cache: "no-store" });
      const body = (await response.json()) as MarketBundle & { error?: string };
      if (id !== request.current) return;
      if (!response.ok || !Array.isArray(body.chart) || body.chart.length === 0) throw new Error(body.error || "market");
      setBundle((current) => {
        if (!current || current.timeframe !== body.timeframe) return body;
        const chart = mergeRolledChart(current.chart, body.chart);
        return { ...body, chart, fine: body.timeframe === "5m" ? chart : body.fine };
      });
      lastReload.current = Date.now();
      setError(false);
      setStale(false);
    } catch {
      if (id !== request.current) return;
      if (quiet) setStale(true);
      else setError(true);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    bundleRef.current = bundle;
  }, [bundle]);

  useEffect(() => {
    void load(tf, Boolean(bundleRef.current));
    const id = setInterval(() => void load(tf, true), 60_000);
    return () => clearInterval(id);
  }, [tf, load]);

  useEffect(() => {
    let stop = false;
    const pull = async () => {
      const last = bundleRef.current?.chart[bundleRef.current.chart.length - 1];
      if (!last || bundleRef.current?.timeframe !== tf) return;
      try {
        const response = await fetch(`/api/quote?tf=${tf}`, { cache: "no-store" });
        const body = (await response.json()) as { candle?: Candle };
        if (stop || !response.ok || !body.candle) return;
        const action = quoteAction(bundleRef.current?.chart.at(-1)?.time, body.candle.time);
        const age = Date.now() / 1000 - last.time;
        if (action === "roll") {
          const current = bundleRef.current;
          if (current && current.timeframe === tf) {
            const chart = sealClosedBar(rollChart(current.chart, body.candle), liveBar.current);
            liveBar.current = body.candle;
            setBundle({ ...current, chart, fine: current.timeframe === "5m" ? chart : current.fine, fetchedAt: Date.now() });
          }
          void load(tf, true);
          return;
        }
        if (action === "update") {
          liveBar.current = body.candle;
          chartRef.current?.updateBar(body.candle);
          setTick((prev) =>
            prev &&
            prev.time === body.candle!.time &&
            prev.close === body.candle!.close &&
            prev.high === body.candle!.high &&
            prev.low === body.candle!.low
              ? prev
              : body.candle!,
          );
          if (age > BAR_SECONDS[tf] + 20 && Date.now() - lastReload.current > 15_000) void load(tf, true);
        }
      } catch {
        // The one-minute refresh still replaces the book.
      }
    };
    const wake = () => {
      if (document.visibilityState === "hidden") return;
      void load(tf, true);
      void pull();
    };
    void pull();
    const id = setInterval(() => void pull(), 2_000);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", wake);
    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", wake);
    };
  }, [tf, load]);

  useEffect(() => {
    let stop = false;
    const pull = async () => {
      try {
        const response = await fetch("/api/news", { cache: "no-store" });
        const body = (await response.json()) as { events?: NewsEvent[] };
        if (stop) return;
        if (!response.ok || !Array.isArray(body.events)) throw new Error("news");
        setNews(body.events);
        setNewsError(false);
      } catch {
        if (!stop) setNewsError(true);
      } finally {
        if (!stop) setNewsLoading(false);
      }
    };
    void pull();
    const id = setInterval(() => void pull(), 10 * 60 * 1000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const apply = () => setDesktop(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!layersOpen || !desktop) return;
    const onPointer = (event: MouseEvent) => {
      if (!layersWrap.current?.contains(event.target as Node)) setLayersOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLayersOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [layersOpen, desktop]);

  const analysis = useMemo(() => {
    if (!bundle || !bundle.chart.length || !memoryReady) return null;
    const computed = analyze(bundle, Math.floor(Date.now() / 1000));
    const signals = stabilizeSignals(rememberedSignals.current, computed.signals, bundle.fine);
    rememberedSignals.current = signals;
    return { ...computed, signals };
  }, [bundle, memoryReady]);

  useEffect(() => {
    rememberedSignals.current = stabilizeSignals(readRememberedSignals(), rememberedSignals.current);
    setMemoryReady(true);
  }, []);

  useEffect(() => {
    if (analysis) writeRememberedSignals(analysis.signals);
  }, [analysis]);
  const alerts = useSignalAlerts(analysis?.signals ?? null);
  const pending = Boolean(bundle && bundle.timeframe !== tf && !stale);
  const fresh = analysis?.priceTime ? now / 1000 - analysis.priceTime < 15 * 60 : false;
  const priceShown = tick && analysis?.priceTime === tick.time ? tick.close : analysis?.price ?? null;
  const changeShown =
    analysis && analysis.day.change !== null && analysis.price !== null && priceShown !== null
      ? analysis.day.change + (priceShown - analysis.price)
      : analysis?.day.change ?? null;

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="min-h-full bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border/80 bg-background/90 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-3 px-3 py-3 lg:px-6">
          <div className="flex items-center gap-2">
            <Logo />
            <div>
              <h1 className="text-lg font-semibold leading-none">{t.brand}</h1>
              <p className="mt-1 text-xs text-muted-foreground">{t.tagline}</p>
              <p className="text-[11px] text-primary">{t.utc}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="inline-flex h-11 items-center rounded-full border border-border px-3 text-sm"
              aria-pressed={alerts.live}
              aria-label={alerts.live ? t.soundMute : t.soundEnable}
              onClick={alerts.toggleSound}
            >
              {alerts.live ? "🔕" : t.soundEnable}
            </button>
            <div className="flex rounded-full border border-border p-0.5" role="group" aria-label={lang === "ar" ? "اللغة" : "Language"}>
            <button
              type="button"
              className={`h-9 rounded-full px-3 text-sm ${lang === "ar" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              aria-pressed={lang === "ar"}
              onClick={() => setLang("ar")}
            >
              ع
            </button>
            <button
              type="button"
              className={`h-9 rounded-full px-3 text-sm ${lang === "en" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              aria-pressed={lang === "en"}
              onClick={() => setLang("en")}
            >
              EN
            </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1400px] flex-col gap-3 overflow-x-hidden px-3 py-3 lg:px-6">
        <p className="rounded-2xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs leading-5 text-primary">{t.disclaimer}</p>
        <p className="text-xs leading-5 text-muted-foreground">{t.source}</p>
        {(loading && !bundle) || (bundle && !analysis && !error) ? (
          <div className="rounded-3xl border border-border bg-card px-4 py-16 text-center text-sm text-muted-foreground">{t.loading}</div>
        ) : null}
        {error && !bundle ? (
          <div className="rounded-3xl border border-destructive/40 bg-card px-4 py-12 text-center">
            <h2 className="text-lg font-semibold">{t.errorTitle}</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{t.errorBody}</p>
            <Button type="button" className="mt-4" onClick={() => void load(tf, false)}>
              {t.retry}
            </Button>
          </div>
        ) : null}
        {bundle && analysis ? (
          <>
            {stale ? <p className="rounded-2xl border border-[#e0b15a]/40 bg-[#e0b15a]/10 px-3 py-2 text-sm">{t.stale}</p> : null}
            {!analysis.enough ? <p className="rounded-2xl border border-border bg-card px-3 py-2 text-sm">{t.thin}</p> : null}
            <section className="flex max-w-full gap-3 overflow-x-auto pb-1 snap-x snap-mandatory lg:grid lg:grid-cols-4 lg:overflow-visible">
              <article className={`min-w-[82%] snap-start rounded-3xl border p-4 lg:min-w-0 ${tone(analysis.trend)}`}>
                <p className="text-xl font-semibold">{t.trend[analysis.trend]}</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  {analysis.htfEnough ? `${t.htf[analysis.htfTrend]} · ${analysis.htfLabel}` : t.htfMissing}
                </p>
                {analysis.htfEnough && analysis.trend !== "flat" && analysis.htfTrend !== "flat" ? (
                  <p className="mt-2 text-xs text-primary">{analysis.trend === analysis.htfTrend ? t.aligned : t.diverged}</p>
                ) : null}
                {analysis.lastChange ? (
                  <p className="mt-3 text-xs text-muted-foreground">
                    {t.since} <span dir="ltr" className="tabular-nums">{formatMichigan(analysis.lastChange.time, true)}</span> {t.utc}
                  </p>
                ) : null}
              </article>
              <article className="min-w-[82%] snap-start rounded-3xl border border-border bg-card p-4 lg:min-w-0">
                <p className="text-xs text-muted-foreground">{t.priceNow}</p>
                <p className="mt-1 text-3xl font-semibold">
                  <span dir="ltr" className="tabular-nums">{formatPrice(priceShown)}</span>
                </p>
                {changeShown !== null ? (
                  <p className="mt-2 text-sm">
                    <SignedChange
                      value={changeShown}
                      pct={analysis.day.open ? (changeShown / analysis.day.open) * 100 : analysis.day.changePct}
                    />
                    <span className="text-muted-foreground"> {t.fromOpen}</span>
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">{t.openMissing}</p>
                )}
                <p className="mt-3 text-xs text-muted-foreground">
                  {fresh ? t.live : t.delayed}
                  {analysis.priceTime ? (
                    <>
                      {" · "}
                      {t.lastCandle} <span dir="ltr" className="tabular-nums">{formatMichigan(analysis.priceTime, true)}</span> {t.utc}
                    </>
                  ) : null}
                </p>
              </article>
              <article className="min-w-[82%] snap-start rounded-3xl border border-[#c9a6ff]/40 bg-card p-4 lg:min-w-0">
                <p className="text-xs text-muted-foreground">{t.nearest}</p>
                {analysis.nearest && priceShown !== null ? (
                  <>
                    <p className="mt-1 text-3xl font-semibold text-[#d3b6ff]">
                      <span dir="ltr" className="tabular-nums">{formatPrice(analysis.nearest.price)}</span>
                    </p>
                    <p className="mt-2 text-sm">{levelReason(analysis.nearest, lang)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {analysis.nearest.price > priceShown ? t.aboveBy : t.belowBy}{" "}
                      <span dir="ltr" className="tabular-nums">{formatPrice(Math.abs(analysis.nearest.price - priceShown))}</span>
                    </p>
                  </>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">{t.noTarget}</p>
                )}
              </article>
              <article className="min-w-[82%] snap-start rounded-3xl border border-[#ff8b7a]/40 bg-card p-4 lg:min-w-0">
                <p className="text-xs text-muted-foreground">
                  {analysis.invalidation?.side === "above" ? t.failAbove : analysis.invalidation ? t.failBelow : t.noInvalidation}
                </p>
                {analysis.invalidation ? (
                  <>
                    <p className="mt-1 text-3xl font-semibold text-[#ff8b7a]">
                      <span dir="ltr" className="tabular-nums">{formatPrice(analysis.invalidation.price)}</span>
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {analysis.invalidation.side === "below" ? t.protectedLow : t.protectedHigh}
                    </p>
                  </>
                ) : (
                  <p className="mt-3 text-3xl font-semibold text-muted-foreground">—</p>
                )}
              </article>
            </section>

            <section className="grid max-w-full grid-cols-1 gap-2 lg:grid-cols-[3.25rem_minmax(0,1fr)_3.25rem]">
              <div className="hidden flex-col gap-2 lg:flex">
                <RailButton label={t.fit} onClick={() => chartRef.current?.fit()}>
                  <Crosshair />
                </RailButton>
                <RailButton label={t.latest} onClick={() => chartRef.current?.latest()}>
                  <LocateFixed />
                </RailButton>
                <RailButton label={t.layers} onClick={() => setLayersOpen(true)}>
                  <LayersIcon />
                </RailButton>
              </div>
              <div className="min-w-0 rounded-3xl border border-border bg-[#0b0e14]">
                <div className="flex flex-col gap-2 border-b border-[#243044] px-3 py-2 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-semibold">XAUUSD</span>
                    <span className={`size-2 rounded-full ${fresh ? "bg-[#3dbe86]" : "bg-[#e0b15a]"}`} />
                    <span className="text-xs text-muted-foreground">{fresh ? t.live : t.delayed}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex rounded-full bg-[#10151d] p-0.5">
                      {TIMEFRAMES.map((item) => (
                        <button
                          key={item}
                          type="button"
                          className={`h-9 rounded-full px-3 text-sm ${tf === item ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
                          aria-pressed={tf === item}
                          onClick={() => setTf(item)}
                        >
                          {t.tf[item]}
                        </button>
                      ))}
                    </div>
                    <div ref={layersWrap} className="relative">
                      <Button type="button" variant="outline" className="h-9" onClick={() => setLayersOpen((open) => !open)}>
                        <LayersIcon />
                        {t.layers}
                      </Button>
                      {layersOpen && desktop ? (
                        <div className="absolute end-0 z-30 mt-2 max-h-[calc(100vh-8rem)] w-80 overflow-y-auto rounded-3xl border border-border bg-popover p-3 shadow-2xl">
                          <LayersForm layers={layers} onChange={setLayers} vwapEqual={analysis.vwapMode === "equal"} />
                        </div>
                      ) : null}
                    </div>
                    <Button type="button" variant="ghost" size="icon" className="lg:hidden" aria-label={t.fit} onClick={() => chartRef.current?.fit()}>
                      <Crosshair />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="lg:hidden" aria-label={t.latest} onClick={() => chartRef.current?.latest()}>
                      <LocateFixed />
                    </Button>
                  </div>
                </div>
                <div className="flex gap-2 overflow-x-auto px-3 py-2 lg:hidden">
                  <Chip onClick={() => jump("signals")}>{t.signals}</Chip>
                  <Chip onClick={() => jump("targets")}>{t.targets}</Chip>
                  <Chip onClick={() => jump("sessions")}>{t.clock}</Chip>
                  <Chip onClick={() => jump("today")}>{t.today}</Chip>
                  <Chip onClick={() => jump("log")}>{t.log}</Chip>
                  <Chip onClick={() => jump("path")}>{t.path}</Chip>
                  <Chip onClick={() => jump("news")}>{t.news}</Chip>
                </div>
                <div className="relative h-[78vw] min-h-[420px] max-h-[640px] overflow-hidden lg:h-[640px]">
                  {pending ? (
                    <div className="absolute inset-x-0 top-2 z-10 text-center text-xs text-primary">{t.switching}</div>
                  ) : null}
                  <ChartView ref={chartRef} candles={bundle.chart} analysis={analysis} layers={layers} timeframe={bundle.timeframe} />
                </div>
              </div>
              <div className="hidden flex-col gap-2 lg:flex">
                <RailButton label={t.signals} onClick={() => jump("signals")}>
                  <Zap />
                </RailButton>
                <RailButton label={t.targets} onClick={() => jump("targets")}>
                  <Target />
                </RailButton>
                <RailButton label={t.clock} onClick={() => jump("sessions")}>
                  <Clock3 />
                </RailButton>
                <RailButton label={t.today} onClick={() => jump("today")}>
                  <ScrollText />
                </RailButton>
                <RailButton label={t.log} onClick={() => jump("log")}>
                  <ScrollText />
                </RailButton>
                <RailButton label={t.path} onClick={() => jump("path")}>
                  <Route />
                </RailButton>
                <RailButton label={t.news} onClick={() => jump("news")}>
                  <Newspaper />
                </RailButton>
              </div>
            </section>

            <p className="text-xs text-muted-foreground">
              {t.updated}{" "}
              <span dir="ltr" className="tabular-nums">{formatMichigan(bundle.fetchedAt / 1000, true)}</span> {t.utc}
              {analysis.vwapMode === "equal" && layers.vwap ? ` · ${t.vwapEqual}` : ""}
            </p>

            <SignalsPanel analysis={analysis} />
            <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(18rem,0.8fr)]">
              <TargetsTable analysis={analysis} />
              <div className="grid gap-3">
                <SessionClock />
                <TodayPanel analysis={analysis} />
              </div>
            </div>
            <div className="grid items-start gap-3 lg:grid-cols-2">
              <LogPanel analysis={analysis} />
              <PathMap analysis={analysis} />
            </div>
            <NewsPanel events={news} error={newsError} loading={newsLoading} now={now} />
            <HowItWorks />
            <p className="pb-6 text-xs leading-5 text-muted-foreground">{t.disclaimer}</p>
          </>
        ) : null}
      </main>
      <AlertToasts toasts={alerts.toasts} />
      <Sheet open={layersOpen && !desktop} onOpenChange={setLayersOpen}>
        <SheetContent side="bottom" className="max-h-[86vh] overflow-y-auto rounded-t-3xl pb-8">
          <div className="px-4 pt-2">
            {analysis ? <LayersForm layers={layers} onChange={setLayers} vwapEqual={analysis.vwapMode === "equal"} /> : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function RailButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" variant="outline" size="icon-lg" className="size-11" aria-label={label} title={label} onClick={onClick}>
      {children}
    </Button>
  );
}

function Chip({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="h-9 shrink-0 rounded-full border border-[#243044] px-3 text-sm">
      {children}
    </button>
  );
}

export function Dashboard() {
  return (
    <I18nProvider>
      <Desk />
    </I18nProvider>
  );
}
