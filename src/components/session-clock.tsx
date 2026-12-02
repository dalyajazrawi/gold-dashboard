"use client";

import { formatDuration, formatWindow } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useNow } from "@/lib/use-now";
import { clockFace } from "@/lib/market/time";
import type { SessionId, SessionWindow } from "@/lib/market/types";

const COLOR: Record<SessionId, string> = {
  asia: "#2eb8a0",
  europe: "#6ea8fe",
  usMorning: "#e0b15a",
  usEvening: "#d58be0",
};

const RADIUS: Record<SessionId, number> = {
  asia: 86,
  europe: 72,
  usMorning: 58,
  usEvening: 44,
};

function polar(cx: number, cy: number, radius: number, minute: number) {
  const angle = (minute / 1440) * Math.PI * 2 - Math.PI / 2;
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
}

function arc(window: SessionWindow, radius: number) {
  const start = new Date(window.start * 1000);
  const end = new Date(window.end * 1000);
  const startMin = start.getUTCHours() * 60 + start.getUTCMinutes();
  let endMin = end.getUTCHours() * 60 + end.getUTCMinutes();
  if (endMin <= startMin) endMin += 1440;
  const span = Math.min(endMin, 1440) - startMin;
  if (span <= 0) return "";
  const a = polar(110, 110, radius, startMin);
  const b = polar(110, 110, radius, Math.min(endMin, 1439.5));
  const large = span > 720 ? 1 : 0;
  return `M ${a.x} ${a.y} A ${radius} ${radius} 0 ${large} 1 ${b.x} ${b.y}`;
}

export function SessionClock() {
  const { t } = useI18n();
  const now = useNow(1000);
  const face = clockFace(Math.floor(now / 1000));
  const minute = new Date(now).getUTCHours() * 60 + new Date(now).getUTCMinutes() + new Date(now).getUTCSeconds() / 60;
  const hand = polar(110, 110, 96, minute);
  if (!now) return null;
  const activeIds = new Set(face.active.map((window) => window.id));
  const primary = face.primary ? t.sessions[face.primary.id] : t.between;
  const countdownSession = t.sessions[face.countdownSession];

  return (
    <section id="sessions" className="rounded-3xl border border-border bg-card p-4">
      <h2 className="text-base font-semibold">{t.clockTitle}</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{t.clockNote}</p>
      <div className="mt-3 flex flex-col items-center gap-3">
        <div dir="ltr">
        <svg viewBox="0 0 220 220" className="h-56 w-56" role="img" aria-label={t.clockTitle}>
          <circle cx="110" cy="110" r="100" fill="#0b0e14" stroke="#243044" />
          {(["asia", "europe", "usMorning", "usEvening"] as SessionId[]).map((id) =>
            face.windows
              .filter((window) => window.id === id)
              .map((window) => (
                <path
                  key={`${id}-${window.start}`}
                  d={arc(window, RADIUS[id])}
                  fill="none"
                  stroke={COLOR[id]}
                  strokeWidth={activeIds.has(id) ? 9 : 7}
                  strokeLinecap="round"
                  opacity={activeIds.has(id) ? 1 : 0.28}
                />
              )),
          )}
          {[0, 6, 12, 18].map((hour) => {
            const point = polar(110, 110, 104, hour * 60);
            return (
              <text key={hour} x={point.x} y={point.y} textAnchor="middle" dominantBaseline="middle" fill="#93a0b4" fontSize="9">
                {String(hour).padStart(2, "0")}
              </text>
            );
          })}
          <line x1="110" y1="110" x2={hand.x} y2={hand.y} stroke="#e0b15a" strokeWidth="1.4" />
          <circle cx={hand.x} cy={hand.y} r="3.5" fill="#e0b15a" />
          <circle cx="110" cy="110" r="28" fill="#10151d" />
        </svg>
        </div>
        <div className="text-center">
          <p className="text-lg font-semibold">{primary}</p>
          {face.active.length > 1 ? <p className="text-xs text-primary">{t.overlap}</p> : null}
          <p className="mt-1 text-sm text-muted-foreground">
            {face.countdownKind === "ends" ? t.endsIn : t.startsIn} {countdownSession}
          </p>
          <p dir="ltr" className="mt-1 text-2xl font-semibold tabular-nums text-primary">
            {formatDuration(face.countdownTo * 1000 - now)}
          </p>
        </div>
        <ul className="grid w-full grid-cols-2 gap-2 text-xs">
          {(["asia", "europe", "usMorning", "usEvening"] as SessionId[]).map((id) => {
            const window = face.windows.find((item) => item.id === id);
            return (
              <li key={id} className="flex items-center justify-between gap-2 rounded-2xl bg-background px-2 py-2">
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: COLOR[id] }} />
                  {t.sessions[id]}
                </span>
                <span dir="ltr" className="tabular-nums text-muted-foreground">
                  {window ? formatWindow(window.start, window.end) : "—"}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
