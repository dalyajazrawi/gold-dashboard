"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { formatMichigan, formatPct, formatPrice, formatSigned } from "@/lib/format";
import { journalText, levelReason, signalReason, useI18n } from "@/lib/i18n";
import { LAYER_KEYS, layersAll, type Layers } from "@/lib/layers";
import { chartSignal } from "@/lib/market/signals";
import type { Analysis, Signal } from "@/lib/market/types";
import type { NewsEvent } from "@/lib/feed";

function Num({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <span dir="ltr" className={`tabular-nums ${className}`}>
      {children}
    </span>
  );
}

export function TargetsTable({ analysis }: { analysis: Analysis }) {
  const { t, lang } = useI18n();
  const rows = analysis.tableLevels;
  return (
    <section id="targets" className="rounded-3xl border border-border bg-card p-4">
      <h2 className="text-base font-semibold">{t.tableTitle}</h2>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">{t.emptyTargets}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[22rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-2 py-2 text-start font-medium">{t.colLevel}</th>
                <th className="px-2 py-2 text-start font-medium">{t.colReason}</th>
                <th className="px-2 py-2 text-start font-medium">{t.colState}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((level) => (
                <tr key={level.id} className="border-b border-border/70 last:border-0">
                  <td className="px-2 py-3 font-semibold">
                    <Num>{formatPrice(level.price)}</Num>
                  </td>
                  <td className="px-2 py-3 text-muted-foreground">{levelReason(level, lang)}</td>
                  <td className="px-2 py-3">
                    <Badge variant={level.hit ? "secondary" : "outline"}>{level.hit ? t.hit : t.waiting}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function TodayPanel({ analysis }: { analysis: Analysis }) {
  const { t } = useI18n();
  const rows = [
    [t.open, analysis.day.open],
    [t.high, analysis.day.high],
    [t.low, analysis.day.low],
    [t.last, analysis.price],
    [t.premium, analysis.range?.premium ?? null],
    [t.eq, analysis.range?.eq ?? null],
    [t.discount, analysis.range?.discount ?? null],
    [t.rangeHigh, analysis.range?.high ?? null],
    [t.rangeLow, analysis.range?.low ?? null],
  ] as const;
  return (
    <section id="today" className="rounded-3xl border border-border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">{t.todayTitle}</h2>
        <span dir="ltr" className="text-xs text-muted-foreground">
          {analysis.day.date}
        </span>
      </div>
      <p className="mt-2 text-sm">
        <span className="text-muted-foreground">{t.asset}: </span>
        <span className="font-semibold">XAUUSD</span>
        <span className="text-muted-foreground"> · {t.contract}</span>
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{analysis.day.open === null ? t.noDay : t.developing}</p>
      {!analysis.range ? <p className="mt-1 text-xs text-muted-foreground">{t.noRange}</p> : null}
      <dl className="mt-3 grid grid-cols-3 gap-2">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded-2xl bg-background px-2 py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-sm font-semibold">
              <Num>{formatPrice(value)}</Num>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function LogPanel({ analysis }: { analysis: Analysis }) {
  const { t, lang } = useI18n();
  const breaks = analysis.journal.filter((entry) => entry.kind === "break").length;
  const stats = [
    [t.trendStat, analysis.trendChanges],
    [t.targetStat, analysis.targetsHit],
    [t.breakStat, breaks],
  ] as const;
  return (
    <section id="log" className="rounded-3xl border border-border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">{t.logTitle}</h2>
        <span dir="ltr" className="text-xs text-muted-foreground">
          {analysis.day.date}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-2xl bg-background px-2 py-3 text-center">
            <div className="text-2xl font-semibold text-primary">
              <Num>{value}</Num>
            </div>
            <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs leading-5 text-muted-foreground">{t.logRule}</p>
      {analysis.journal.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">{t.emptyLog}</p>
      ) : (
        <ol className="mt-3 max-h-80 space-y-2 overflow-y-auto">
          {analysis.journal.map((entry, index) => (
            <li key={`${entry.time}-${entry.kind}-${index}`} className="flex items-start gap-3 rounded-2xl bg-background px-3 py-2">
              <Num className="mt-0.5 shrink-0 text-xs text-primary">{formatMichigan(entry.time)}</Num>
              <div className="min-w-0">
                <p className="text-sm">{journalText(entry, lang)}</p>
                {entry.price !== undefined ? (
                  <p className="text-xs text-muted-foreground">
                    <Num>{formatPrice(entry.price)}</Num>
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function PathMap({ analysis }: { analysis: Analysis }) {
  const { t, lang } = useI18n();
  const price = analysis.price;
  const nodes = [
    ...analysis.path.map((level) => ({
      id: level.id,
      price: level.price,
      label: levelReason(level, lang),
      kind: "target" as const,
    })),
  ].sort((a, b) => b.price - a.price);
  const withPrice =
    price === null
      ? nodes
      : [...nodes, { id: "now", price, label: t.priceNow, kind: "now" as const }].sort((a, b) => b.price - a.price);
  return (
    <section id="path" className="rounded-3xl border border-border bg-card p-4">
      <h2 className="text-base font-semibold">{t.pathTitle}</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        {analysis.pathMode === "flat" ? t.pathFlat : t.pathCaption}
      </p>
      {analysis.path.length === 0 || price === null ? (
        <p className="mt-4 text-sm text-muted-foreground">{t.pathEmpty}</p>
      ) : (
        <ol className="relative mx-auto mt-4 max-w-sm">
          {withPrice.map((node, index) => (
            <li key={node.id} className="relative ps-8 pb-4 last:pb-0">
              {index < withPrice.length - 1 ? <span className="absolute start-3 top-3 h-full w-px bg-primary/50" /> : null}
              <span
                className={`absolute start-1.5 top-1.5 size-3 rounded-full ${node.kind === "now" ? "bg-primary" : "bg-[#c9a6ff]"}`}
              />
              <div className={`rounded-2xl px-3 py-2 ${node.kind === "now" ? "bg-primary/15" : "bg-background"}`}>
                <div className="text-sm font-semibold">
                  <Num>{formatPrice(node.price)}</Num>
                </div>
                <div className="text-xs text-muted-foreground">{node.label}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function NewsPanel({
  events,
  error,
  loading,
  now,
}: {
  events: NewsEvent[] | null;
  error: boolean;
  loading: boolean;
  now: number;
}) {
  const { t } = useI18n();
  return (
    <section id="news" className="rounded-3xl border border-border bg-card p-4">
      <h2 className="text-base font-semibold">{t.newsTitle}</h2>
      {loading && !events ? <p className="mt-3 text-sm text-muted-foreground">{t.newsLoading}</p> : null}
      {error ? <p className="mt-3 text-sm text-destructive">{t.newsError}</p> : null}
      {events && events.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">{t.newsEmpty}</p> : null}
      {events && events.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {events.map((event) => {
            const passed = event.time < now;
            return (
              <li key={event.id} className={`rounded-2xl bg-background px-3 py-3 ${passed ? "opacity-70" : ""}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={event.impact === "High" ? "destructive" : "outline"}>{event.impact}</Badge>
                  <Badge variant="secondary">{passed ? t.past : t.upcoming}</Badge>
                  <span className="text-sm font-medium">{event.title}</span>
                </div>
                <div className="mt-2 text-xs text-muted-foreground">
                  <Num>
                    {formatMichigan(event.time / 1000, true)} {t.utc}
                  </Num>
                </div>
                <div className="mt-2 flex flex-wrap gap-4 text-sm">
                  <span>
                    {t.expected}: <Num>{event.forecast ?? "—"}</Num>
                  </span>
                  <span>
                    {t.previous}: <Num>{event.previous ?? "—"}</Num>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="mt-3 text-xs leading-5 text-muted-foreground">{t.newsOmit}</p>
    </section>
  );
}

export function LayersForm({
  layers,
  onChange,
  vwapEqual,
}: {
  layers: Layers;
  onChange: (layers: Layers) => void;
  vwapEqual: boolean;
}) {
  const { t } = useI18n();
  const allOn = LAYER_KEYS.every((key) => layers[key]);
  const allOff = LAYER_KEYS.every((key) => !layers[key]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t.layers}</h2>
        <span className="text-xs text-muted-foreground">
          <Num>
            {LAYER_KEYS.filter((key) => layers[key]).length}/{LAYER_KEYS.length}
          </Num>
        </span>
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={allOn} onClick={() => onChange(layersAll(true))}>
          {t.allOn}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={allOff} onClick={() => onChange(layersAll(false))}>
          {t.allOff}
        </Button>
      </div>
      <Separator />
      <ul className="space-y-1">
        {LAYER_KEYS.map((key) => (
          <li key={key}>
            <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-1 text-sm">
              <span>{t.layer[key]}</span>
              <span dir="ltr">
                <Switch checked={layers[key]} onCheckedChange={(checked) => onChange({ ...layers, [key]: checked })} />
              </span>
            </label>
          </li>
        ))}
      </ul>
      {vwapEqual && layers.vwap ? <p className="text-xs leading-5 text-muted-foreground">{t.vwapEqual}</p> : null}
    </div>
  );
}

function signalStatusLabel(status: Analysis["signals"][number]["status"], t: ReturnType<typeof useI18n>["t"]) {
  if (status === "active") return t.statusActive;
  if (status === "target") return t.statusTarget;
  if (status === "stopped") return t.statusStopped;
  return t.statusUnclear;
}

const SIDE_BUY = "text-[#22ff88] [text-shadow:0_0_6px_#22ff88,0_0_12px_#22ff88]";
const SIDE_SELL = "text-[#ff4d5e] [text-shadow:0_0_6px_#ff4d5e,0_0_12px_#ff4d5e]";

function SideWord({ direction }: { direction: Signal["direction"] }) {
  const { t } = useI18n();
  const buy = direction === "buy";
  return <span className={`font-semibold ${buy ? SIDE_BUY : SIDE_SELL}`}>{buy ? t.buy : t.sell}</span>;
}

function SignalLevels({ signal }: { signal: Signal }) {
  const { t, lang } = useI18n();
  return (
    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
      <div className="rounded-xl bg-card px-2 py-2">
        <dt className="text-xs text-muted-foreground">{t.entry}</dt>
        <dd className="mt-1 text-sm font-semibold">
          <Num>{formatPrice(signal.entry)}</Num>
        </dd>
      </div>
      <div className="rounded-xl bg-card px-2 py-2">
        <dt className="text-xs text-muted-foreground">
          {signal.extended ? t.trailStop : t.stop}
          {signal.status === "stopped" || signal.stoppedLater ? " ✕" : ""}
        </dt>
        <dd className="mt-1 text-sm font-semibold">
          <Num>{formatPrice(signal.stop)}</Num>
        </dd>
        <dd className="text-xs text-muted-foreground">
          <Num>R {formatPrice(Math.abs(signal.entry - signal.stop))}</Num>
        </dd>
      </div>
      {Array.from({ length: Math.max(3, signal.targets.length) }, (_, index) => {
        const target = signal.targets[index];
        const reached = Boolean(target) && signal.tpHit > index;
        return (
          <div key={`${signal.id}-tp-${index}`} className="rounded-xl bg-card px-2 py-2">
            <dt className="text-xs text-muted-foreground">
              {index === 3 ? (lang === "ar" ? "TP4 سيولة" : "TP4 liquidity") : `${t.tp} ${index + 1}`}
              {reached ? " ✅" : ""}
            </dt>
            <dd className="mt-1 text-sm font-semibold">
              <Num>{target ? formatPrice(target.price) : "—"}</Num>
            </dd>
            <dd className="text-xs text-muted-foreground">
              {target ? (
                <>
                  <Num>1:{target.rr.toFixed(2)}</Num>
                  {" · "}
                  {target.source === "r" ? t.rBased : t.fromLiquidity}
                </>
              ) : (
                t.noTargetSlot
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function SignalsPanel({ analysis }: { analysis: Analysis }) {
  const { t, lang } = useI18n();
  const open = chartSignal(analysis.signals);
  const history = analysis.signals.filter((signal) => signal !== open).slice(0, 10);
  return (
    <section id="signals" className="rounded-3xl border border-border bg-card p-4">
      <h2 className="text-base font-semibold">{t.signalsTitle}</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{t.signalRule}</p>
      {open === null && history.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">{t.emptySignals}</p>
      ) : (
        <div className="mt-3 space-y-4">
          {open ? (
            <article className="rounded-2xl bg-background px-3 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <SideWord direction={open.direction} />
                <Badge variant="outline">{signalStatusLabel(open.status, t)}</Badge>
                <span className="text-sm font-medium">{t.sessions[open.session]}</span>
                <Num className="text-xs text-muted-foreground">{formatMichigan(open.time, true)}</Num>
              </div>
              <p className="mt-2 text-sm">{signalReason(open, lang)}</p>
              {open.kind === "liqSweep" ? (
                <p className={`mt-1 text-sm font-semibold ${open.direction === "sell" ? SIDE_SELL : SIDE_BUY}`}>
                  {open.direction === "sell" ? t.confirmDown : t.confirmUp}
                </p>
              ) : null}
              {open.extended && !open.extensionExit ? (
                <p className="mt-2 text-sm font-medium text-[#22ff88] [text-shadow:0_0_6px_#22ff88]">
                  {t.extendBanner} <Num>{formatPrice(open.targets[3]?.price)}</Num>
                </p>
              ) : null}
              <SignalLevels signal={open} />
            </article>
          ) : (
            <p className="text-sm text-muted-foreground">{t.noOpenSignal}</p>
          )}
          {history.length ? (
            <div>
              <h3 className="text-sm font-medium text-muted-foreground">{t.signalHistory}</h3>
              <ul className="mt-2 space-y-3">
                {history.map((signal) => (
                  <li key={signal.id} className="rounded-2xl border border-border/70 px-3 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <SideWord direction={signal.direction} />
                      <Badge variant="outline">{signalStatusLabel(signal.status, t)}</Badge>
                      <span className="text-sm font-medium">{t.sessions[signal.session]}</span>
                      <Num className="text-xs text-muted-foreground">{formatMichigan(signal.time, true)}</Num>
                    </div>
                    {signal.kind === "liqSweep" ? (
                      <p className={`mt-1 text-sm font-semibold ${signal.direction === "sell" ? SIDE_SELL : SIDE_BUY}`}>
                        {signal.direction === "sell" ? t.confirmDown : t.confirmUp}
                      </p>
                    ) : null}
                    <SignalLevels signal={signal} />
                    {signal.extensionExit === "trail" ? <p className="mt-2 text-xs text-muted-foreground">{t.trailExit}</p> : null}
                    {signal.stoppedLater ? <p className="mt-2 text-xs text-muted-foreground">{t.stoppedLater}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

export function HowItWorks() {
  const { t } = useI18n();
  return (
    <details className="rounded-3xl border border-border bg-card px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">{t.howTitle}</summary>
      <ul className="mt-3 list-disc space-y-2 ps-5 text-muted-foreground">
        {t.how.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </details>
  );
}

export function SignedChange({ value, pct }: { value: number; pct: number | null }) {
  const tone = value > 0 ? "text-[#3dbe86]" : value < 0 ? "text-[#ef5b6a]" : "text-muted-foreground";
  return (
    <Num className={tone}>
      {formatSigned(value)}
      {pct !== null ? ` (${formatPct(pct)})` : ""}
    </Num>
  );
}
