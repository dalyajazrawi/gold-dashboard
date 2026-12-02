export type AxisLine = {
  price: number;
  title: string;
  role: "target" | "other";
};

/** Two axis labels this close are the same price and would cover each other. */
export function sameAxisPrice(left: number, right: number) {
  return Math.abs(left - right) <= 0.05;
}

/**
 * A liquidity line at a target price keeps its name, but the target label stays.
 * Target lines are returned last so they are drawn on top of everything else.
 */
export function preferTargetLabels(lines: AxisLine[]): AxisLine[] {
  const targets = lines.filter((line) => line.role === "target").map((line) => ({ ...line }));
  const rest: AxisLine[] = [];
  for (const line of lines) {
    if (line.role === "target") continue;
    const host = targets.find((target) => sameAxisPrice(target.price, line.price));
    if (!host) {
      rest.push(line);
      continue;
    }
    if (line.title && !host.title.includes(line.title)) host.title = `${host.title} · ${line.title}`;
  }
  return [...rest, ...targets];
}
