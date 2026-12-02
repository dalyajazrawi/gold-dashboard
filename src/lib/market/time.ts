import type { SessionId, SessionWindow, SilverBullet } from "./types";

export function utcDay(timeSec: number): string {
  return new Date(timeSec * 1000).toISOString().slice(0, 10);
}

export function startOfUtcDay(timeSec: number): number {
  const d = new Date(timeSec * 1000);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000);
}

const NEW_YORK = "America/New_York";
const DAY_ROLL_HOUR = 17;

/**
 * XAUUSD on TradingView rolls at 17:00 New York. The session that opens then
 * is labeled as the next New York calendar date, which is the date on the daily candle.
 */
export function tradingDayStart(timeSec: number): number {
  const parts = wallParts(new Date(timeSec * 1000), NEW_YORK);
  let year = parts.year;
  let month = parts.month;
  let day = parts.day;
  if (parts.hour < DAY_ROLL_HOUR) {
    const previous = new Date(Date.UTC(year, month - 1, day) - 86_400_000);
    year = previous.getUTCFullYear();
    month = previous.getUTCMonth() + 1;
    day = previous.getUTCDate();
  }
  return zonedToUtc(year, month, day, DAY_ROLL_HOUR, 0, NEW_YORK);
}

export function tradingDayId(timeSec: number): string {
  const labelAt = tradingDayStart(timeSec) + 86_400 - 1;
  const parts = wallParts(new Date(labelAt * 1000), NEW_YORK);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function wallParts(date: Date, timeZone: string) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const map: Record<string, string> = {};
  for (const part of dtf.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/** Milliseconds to add to a UTC instant to get the zone's wall clock, expressed as if it were UTC. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = wallParts(new Date(utcMs), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - utcMs;
}

/** Convert a civil time in `timeZone` to a UTC unix second. */
export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const first = zoneOffsetMs(guess, timeZone);
  let utc = guess - first;
  const second = zoneOffsetMs(utc, timeZone);
  if (second !== first) utc = guess - second;
  return Math.round(utc / 1000);
}

export type SessionDef = {
  id: SessionId;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  timeZone: string;
};

/**
 * Session clocks follow the city, including daylight saving.
 * Asia is the 00:00–08:00 UTC window (Tokyo morning, Tokyo has no DST).
 * Europe is 08:00–16:30 in London. US morning is 09:30–13:00 New York,
 * and US evening is 13:00–17:00 New York. ORB is the first 15 minutes.
 */
export const SESSION_DEFS: SessionDef[] = [
  { id: "asia", startHour: 0, startMinute: 0, endHour: 8, endMinute: 0, timeZone: "UTC" },
  { id: "europe", startHour: 8, startMinute: 0, endHour: 16, endMinute: 30, timeZone: "Europe/London" },
  { id: "usMorning", startHour: 9, startMinute: 30, endHour: 13, endMinute: 0, timeZone: "America/New_York" },
  { id: "usEvening", startHour: 13, startMinute: 0, endHour: 17, endMinute: 0, timeZone: "America/New_York" },
];

const BULLETS: { id: SilverBullet["id"]; hour: number }[] = [
  { id: "london", hour: 3 },
  { id: "nyAm", hour: 10 },
  { id: "nyPm", hour: 14 },
];

function utcDateParts(dayStartSec: number) {
  const d = new Date(dayStartSec * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

export function sessionWindowOnUtcDate(def: SessionDef, dayStartSec: number): SessionWindow {
  const { y, m, d } = utcDateParts(dayStartSec);
  const start = zonedToUtc(y, m, d, def.startHour, def.startMinute, def.timeZone);
  let end = zonedToUtc(y, m, d, def.endHour, def.endMinute, def.timeZone);
  if (end <= start) end += 24 * 60 * 60;
  return { id: def.id, start, end };
}

export function windowsAround(nowSec: number, back = 2, forward = 1): SessionWindow[] {
  const today = startOfUtcDay(nowSec);
  const out: SessionWindow[] = [];
  for (let offset = -back; offset <= forward; offset += 1) {
    const day = today + offset * 86400;
    for (const def of SESSION_DEFS) out.push(sessionWindowOnUtcDate(def, day));
  }
  return out;
}

export function silverBulletsAround(nowSec: number, back = 3, forward = 1): SilverBullet[] {
  const today = startOfUtcDay(nowSec);
  const out: SilverBullet[] = [];
  for (let offset = -back; offset <= forward; offset += 1) {
    const { y, m, d } = utcDateParts(today + offset * 86400);
    for (const bullet of BULLETS) {
      const start = zonedToUtc(y, m, d, bullet.hour, 0, "America/New_York");
      out.push({ id: bullet.id, start, end: start + 60 * 60 });
    }
  }
  return out;
}

export function activeSessions(nowSec: number, windows: SessionWindow[]): SessionWindow[] {
  return windows.filter((w) => nowSec >= w.start && nowSec < w.end);
}

export type ClockFace = {
  windows: SessionWindow[];
  active: SessionWindow[];
  primary: SessionWindow | null;
  countdownTo: number;
  countdownKind: "ends" | "starts";
  countdownSession: SessionId;
};

export function clockFace(nowSec: number): ClockFace {
  const windows = windowsAround(nowSec, 1, 1).filter((w) => {
    const today = startOfUtcDay(nowSec);
    return w.end > today - 86400 && w.start < today + 2 * 86400;
  });
  const todayStart = startOfUtcDay(nowSec);
  const todayWindows = windows.filter((w) => w.start >= todayStart && w.start < todayStart + 86400);
  const active = windows.filter((w) => nowSec >= w.start && nowSec < w.end);
  const primary = active.length
    ? [...active].sort((a, b) => b.start - a.start)[0]
    : null;
  if (primary) {
    const ending = [...active].sort((a, b) => a.end - b.end)[0];
    return {
      windows: todayWindows,
      active,
      primary,
      countdownTo: ending.end,
      countdownKind: "ends",
      countdownSession: ending.id,
    };
  }
  const upcoming = windows
    .filter((w) => w.start > nowSec)
    .sort((a, b) => a.start - b.start)[0];
  const next = upcoming ?? todayWindows[0];
  return {
    windows: todayWindows,
    active,
    primary: null,
    countdownTo: next?.start ?? nowSec,
    countdownKind: "starts",
    countdownSession: next?.id ?? "asia",
  };
}
