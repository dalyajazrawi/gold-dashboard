"use client";

import { formatDuration, formatWindow, michiganMinute } from "@/lib/format";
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

function arcPath(startMin: number, endMin: number, radius: number) {
  const span = endMin - startMin;
  if (span < 0.4) return "";
  const a = polar(110, 110, radius, startMin);
  const b = polar(110, 110, radius, Math.min(endMin, 1439.2));
  const large = span > 720 ? 1 : 0;
  return `M ${a.x} ${a.y} A ${radius} ${radius} 0 ${large} 1 ${b.x} ${b.y}`;
}

function arcSegments(window: SessionWindow, radius: number) {
  const start = michiganMinute(window.start * 1000);
  const duration = (window.end - window.start) / 60;
  const paths: string[] = [];
  let cursor = start;
  let left = duration;
  while (left > 0.4) {
    const room = 1440 - (cursor % 1440);
    const span = Math.min(left, room);
    const from = cursor % 1440;
    const path = arcPath(from, from + span >= 1440 ? 1439.2 : from + span, radius);
    if (path) paths.push(path);
    cursor += span;
    left -= span;
  }
  return paths;
}

export function SessionClock() {
  const { t } = useI18n();
  const now = useNow(1000);
  if (!now) return null;
  const face = clockFace(Math.floor(now / 1000));
  const hand = polar(110, 110, 96, michiganMinute(now));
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
              .flatMap((window) =>
                arcSegments(window, RADIUS[id]).map((path, index) => (
                  <path
                    key={`${id}-${window.start}-${index}`}
                    d={path}
                    fill="none"
                    stroke={COLOR[id]}
                    strokeWidth={activeIds.has(id) ? 9 : 7}
                    strokeLinecap="round"
                    opacity={activeIds.has(id) ? 1 : 0.28}
                  />
                )),
              ),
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
