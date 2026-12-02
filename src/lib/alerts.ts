export type HitSnapshot = {
  id: string;
  tpHit: number;
  stopHit: boolean;
  extended?: boolean;
};

export type HitAlert =
  | { kind: "target"; id: string; targetIndex: number }
  | { kind: "stop"; id: string }
  | { kind: "extend"; id: string }
  | { kind: "entry"; id: string };

/**
 * Hits already on screen when a signal is first seen are not alerts.
 * A later increase in tpHit, or a stop that was not hit before, is.
 */
export function diffHits(previous: HitSnapshot[] | null, current: HitSnapshot[]): { alerts: HitAlert[]; next: HitSnapshot[] } {
  const next = current.map((row) => ({ id: row.id, tpHit: row.tpHit, stopHit: row.stopHit, extended: Boolean(row.extended) }));
  if (previous === null) return { alerts: [], next };
  const prior = new Map(previous.map((row) => [row.id, row]));
  const alerts: HitAlert[] = [];
  for (const row of current) {
    const old = prior.get(row.id);
    if (!old) {
      if (!row.stopHit && row.tpHit === 0) alerts.push({ kind: "entry", id: row.id });
      continue;
    }
    const from = Math.max(0, Math.floor(old.tpHit));
    const to = Math.max(from, Math.floor(row.tpHit));
    for (let index = from; index < to; index += 1) {
      alerts.push({ kind: "target", id: row.id, targetIndex: index });
    }
    if (row.stopHit && !old.stopHit) alerts.push({ kind: "stop", id: row.id });
    if (row.extended && !old.extended) alerts.push({ kind: "extend", id: row.id });
  }
  return { alerts, next };
}
