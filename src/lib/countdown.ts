/** Seconds left until the candle that opened at `openTime` closes. */
export function candleRemaining(openTime: number, barSeconds: number, nowSec: number) {
  if (!Number.isFinite(openTime) || !Number.isFinite(barSeconds) || barSeconds <= 0) return 0;
  return Math.max(0, Math.floor(openTime + barSeconds - nowSec));
}

/** Under an hour: 02:41. An hour or more: 00:14:59. */
export function formatCountdown(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remain = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(remain)}`;
  return `${pad(minutes)}:${pad(remain)}`;
}
