import type { ObFvgBosModel } from "./ob-fvg-bos";

export type Timeframe = "5m" | "15m" | "1H" | "4H";

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closed: boolean;
};

export type Trend = "up" | "down" | "flat";

export type Swing = {
  index: number;
  time: number;
  price: number;
  kind: "high" | "low";
  broken: boolean;
};

export type StructureEvent = {
  index: number;
  time: number;
  kind: "BOS" | "CHoCH";
  direction: "up" | "down";
  level: number;
};

export type StructureResult = {
  trend: Trend;
  swings: Swing[];
  events: StructureEvent[];
  protectedHigh: number | null;
  protectedLow: number | null;
  atr: number;
  pivot: number;
};

export type Zone = {
  id: string;
  kind: "demand" | "supply" | "reversal";
  start: number;
  end: number;
  high: number;
  low: number;
};

export type Gap = {
  id: string;
  kind: "FVG" | "IFVG" | "BPR";
  direction: "up" | "down";
  start: number;
  end: number;
  high: number;
  low: number;
  ce: number;
};

export type VwapPoint = { time: number; value: number };

export type DealingRange = {
  high: number;
  low: number;
  eq: number;
  premium: number;
  discount: number;
  start: number;
};

export type SessionId = "asia" | "europe" | "usMorning" | "usEvening";

export type SessionWindow = {
  id: SessionId;
  start: number;
  end: number;
};

export type Orb = {
  id: string;
  session: SessionId;
  start: number;
  end: number;
  high: number;
  low: number;
  ce: number;
};

export type SilverBullet = {
  id: "london" | "nyAm" | "nyPm";
  start: number;
  end: number;
};

export type LiqKind =
  | "pdh"
  | "pdl"
  | "sessionHigh"
  | "sessionLow"
  | "h4High"
  | "h4Low"
  | "eqHigh"
  | "eqLow"
  | "swingHigh"
  | "swingLow"
  | "dailyHigh"
  | "dailyLow"
  | "weekHigh"
  | "weekLow"
  | "monthHigh"
  | "monthLow"
  | "round";

export type LiquidityLevel = {
  id: string;
  price: number;
  kind: LiqKind;
  side: "buy" | "sell";
  formedAt: number;
  session?: SessionId;
  hit: boolean;
  hitAt?: number;
  /** Short date shown in the chart pill, for a level from an older day. */
  note?: string;
};

export type LiqBox = {
  id: string;
  start: number;
  end: number;
  high: number;
  low: number;
  status: "active" | "breakout" | "breakdown";
  eventTime?: number;
  reason: "range" | "equalHighs" | "equalLows";
};

export type SignalKind = "orb" | "sweep" | "retest" | "zone";
export type SignalStatus = "active" | "target" | "stopped" | "unclear";

export type SignalTarget = {
  price: number;
  /** Reward divided by the entry-to-stop distance. */
  rr: number;
  source: "liquidity" | "r";
  kind?: LiqKind;
  session?: SessionId;
  /** Swing liquidity has no calendar kind. */
  swing?: "high" | "low";
};

export type Signal = {
  id: string;
  session: SessionId;
  direction: "buy" | "sell";
  kind: SignalKind;
  time: number;
  entry: number;
  stop: number;
  targets: SignalTarget[];
  tpHit: number;
  /** Candle time of each reached target, in order. Length matches tpHit. */
  targetHitAt: number[];
  status: SignalStatus;
  trend: Trend;
  exitTime?: number;
  /** Candle time of a stop, including a later stop after a target. */
  stopHitAt?: number;
  stoppedLater: boolean;
  retest?: "demand" | "supply" | "fvg";
  /** TP3 was hit and the trend was still continuing, so a fourth liquidity target was added. */
  extended?: boolean;
  /** How an extended trade ended. Absent while the extension is still open. */
  extensionExit?: "trail" | "tp4";
  /** What confirmed a zone entry. */
  trigger?: "sweep" | "ob" | "fvg" | "consolidation" | "ifvg" | "choch" | "retest" | "reclaim";
};

export type JournalEntry = {
  time: number;
  kind: "trend" | "target" | "break" | "signal" | "signalExit";
  direction: "up" | "down";
  price?: number;
  levelKind?: LiqKind;
  session?: SessionId;
  signalKind?: SignalKind;
  signalStatus?: SignalStatus;
};

export type DayStats = {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  last: number | null;
  change: number | null;
  changePct: number | null;
};

export type PrevDay = {
  date: string;
  high: number;
  low: number;
  close: number;
  end: number;
};

export type MarketBundle = {
  symbol: string;
  displaySymbol: string;
  venue: string;
  timeframe: Timeframe;
  fetchedAt: number;
  chart: Candle[];
  fine: Candle[];
  h4: Candle[];
  /** One-minute bars for confirming a 5-minute sweep. Absent when the feed has none. */
  minute?: Candle[];
  /** Daily bars, about two years. Cached and used only for the chart. */
  daily?: Candle[];
  /** Longer 4-hour history for chart zones. Cached. */
  zoneH4?: Candle[];
};

export type Analysis = {
  enough: boolean;
  trend: Trend;
  htfTrend: Trend;
  htfLabel: "4H" | "1D";
  htfEnough: boolean;
  lastChange: StructureEvent | null;
  invalidation: { price: number; side: "below" | "above" } | null;
  nearest: LiquidityLevel | null;
  structure: StructureResult;
  zones: Zone[];
  gaps: Gap[];
  /** Chart drawing of the md65 order-block indicator. It is not an entry signal. */
  obFvgBos: ObFvgBosModel;
  vwap: VwapPoint[];
  vwapMode: "volume" | "equal";
  range: DealingRange | null;
  orbs: Orb[];
  bullets: SilverBullet[];
  levels: LiquidityLevel[];
  chartLevels: LiquidityLevel[];
  /** The newest swept liquidity level, drawn once at the candle that took it. */
  sweptLiquidity: LiquidityLevel | null;
  tableLevels: LiquidityLevel[];
  boxes: LiqBox[];
  journal: JournalEntry[];
  trendChanges: number;
  targetsHit: number;
  signals: Signal[];
  /** Zone setups ignored because the stop would be more than $4 from the entry. */
  zoneSkips?: { time: number; direction: "buy" | "sell"; trigger: "sweep" | "ob" | "fvg" | "consolidation" | "ifvg" | "choch" | "retest" | "reclaim" | "orb"; entry: number; stop: number; distance: number; reason: "stop" | "trend" }[];
  day: DayStats;
  prevDay: PrevDay | null;
  price: number | null;
  priceTime: number | null;
  path: LiquidityLevel[];
  pathMode: "with" | "against" | "flat";
};
