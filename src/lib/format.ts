export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatSigned(value: number): string {
  const body = formatPrice(Math.abs(value));
  if (value > 0) return `+${body}`;
  if (value < 0) return `−${body}`;
  return body;
}

export function formatPct(value: number): string {
  const body = Math.abs(value).toFixed(2);
  if (value > 0) return `+${body}%`;
  if (value < 0) return `−${body}%`;
  return `${body}%`;
}

export const MICHIGAN = "America/Detroit";

function michiganParts(ms: number) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: MICHIGAN,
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
  for (const part of dtf.formatToParts(new Date(ms))) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

export function formatMichigan(timeSec: number, withDate = false): string {
  const parts = michiganParts(timeSec * 1000);
  const clock = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
  if (!withDate) return clock;
  return `${parts.year}-${parts.month}-${parts.day} ${clock}`;
}

export function michiganMinute(ms: number): number {
  const parts = michiganParts(ms);
  return parts.hour * 60 + parts.minute + parts.second / 60;
}

export function formatWhen(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function formatWindow(startSec: number, endSec: number): string {
  return `${formatMichigan(startSec)}–${formatMichigan(endSec)}`;
}
