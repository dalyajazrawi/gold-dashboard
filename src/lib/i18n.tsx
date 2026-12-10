"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { JournalEntry, LiquidityLevel, SessionId, Signal, Trend } from "./market/types";
import type { LayerKey } from "./layers";

export type Lang = "ar" | "en";

type Copy = {
  brand: string;
  tagline: string;
  disclaimer: string;
  source: string;
  loading: string;
  errorTitle: string;
  errorBody: string;
  retry: string;
  stale: string;
  thin: string;
  trend: Record<Trend, string>;
  htf: Record<Trend, string>;
  htfMissing: string;
  aligned: string;
  diverged: string;
  since: string;
  priceNow: string;
  fromOpen: string;
  openMissing: string;
  nearest: string;
  noTarget: string;
  aboveBy: string;
  belowBy: string;
  failBelow: string;
  failAbove: string;
  noInvalidation: string;
  protectedLow: string;
  protectedHigh: string;
  liquiditySwept: string;
  layers: string;
  allOn: string;
  allOff: string;
  layer: Record<LayerKey, string>;
  fit: string;
  latest: string;
  targets: string;
  signals: string;
  signalsTitle: string;
  emptySignals: string;
  noOpenSignal: string;
  signalHistory: string;
  extendBanner: string;
  trailStop: string;
  trailExit: string;
  signalRule: string;
  rBased: string;
  fromLiquidity: string;
  buy: string;
  sell: string;
  entry: string;
  stop: string;
  tp: string;
  soundEnable: string;
  soundMute: string;
  targetReached: string;
  stopReached: string;
  statusActive: string;
  statusTarget: string;
  statusStopped: string;
  statusUnclear: string;
  stoppedLater: string;
  noTargetSlot: string;
  clock: string;
  today: string;
  log: string;
  path: string;
  news: string;
  tableTitle: string;
  colLevel: string;
  colReason: string;
  colState: string;
  waiting: string;
  hit: string;
  emptyTargets: string;
  clockTitle: string;
  clockNote: string;
  between: string;
  endsIn: string;
  startsIn: string;
  overlap: string;
  todayTitle: string;
  asset: string;
  contract: string;
  open: string;
  high: string;
  low: string;
  last: string;
  premium: string;
  eq: string;
  discount: string;
  rangeHigh: string;
  rangeLow: string;
  developing: string;
  noDay: string;
  noRange: string;
  vwapEqual: string;
  logTitle: string;
  trendStat: string;
  targetStat: string;
  breakStat: string;
  emptyLog: string;
  logRule: string;
  pathTitle: string;
  pathCaption: string;
  pathFlat: string;
  pathEmpty: string;
  newsTitle: string;
  expected: string;
  previous: string;
  past: string;
  upcoming: string;
  newsEmpty: string;
  newsError: string;
  newsOmit: string;
  newsLoading: string;
  howTitle: string;
  how: string[];
  updated: string;
  lastCandle: string;
  tf: Record<"5m" | "15m" | "1H" | "4H", string>;
  utc: string;
  riyadh: string;
  live: string;
  delayed: string;
  switching: string;
  breakout: string;
  breakdown: string;
  rangeBox: string;
  targetTag: string;
  sessions: Record<SessionId, string>;
  bullets: Record<"london" | "nyAm" | "nyPm", string>;
};

const ar: Copy = {
  brand: "سِكّة",
  tagline: "رصد بنية الذهب",
  disclaimer: "تحليل تعليمي مبني على شموع سوق حقيقية. ليس نصيحة مالية ولا دعوة للبيع أو الشراء. التداول قد يخسر رأس المال.",
  source: "شموع الذهب الفوري XAUUSD من OANDA، وهي نفس سلسلة TradingView باسم OANDA:XAUUSD. يوم السعر يبدأ 17:00 بتوقيت نيويورك.",
  loading: "نجلب شموع الذهب…",
  errorTitle: "تعذر جلب شموع الذهب",
  errorBody: "المصدر لم يرجع بيانات صالحة. لا نعرض أسعارًا تقديرية.",
  retry: "إعادة المحاولة",
  stale: "تعذر التحديث. الأرقام على الشاشة من آخر استجابة ناجحة.",
  thin: "الشموع المحمّلة أقل من اللازم لحساب البنية. المستويات الناقصة تبقى فارغة.",
  trend: { up: "الاتجاه صاعد الحين", down: "الاتجاه هابط الحين", flat: "الاتجاه محايد الحين" },
  htf: { up: "الاتجاه الأكبر صاعد", down: "الاتجاه الأكبر هابط", flat: "الاتجاه الأكبر غير واضح" },
  htfMissing: "بيانات الإطار الأكبر لا تكفي",
  aligned: "متوافق",
  diverged: "مختلف",
  since: "منذ",
  priceNow: "السعر الحين",
  fromOpen: "من افتتاح اليوم",
  openMissing: "افتتاح اليوم غير موجود في الشموع المحمّلة",
  nearest: "أقرب سيولة مستهدفة",
  noTarget: "لا هدف مفتوح في هذا الاتجاه",
  aboveBy: "أعلى بـ",
  belowBy: "أدنى بـ",
  failBelow: "يفشل تحت",
  failAbove: "يفشل فوق",
  noInvalidation: "لا مستوى إبطال مؤكد",
  protectedLow: "آخر قاع محمي",
  protectedHigh: "آخر قمة محمية",
  liquiditySwept: "انسحبت",
  layers: "الطبقات",
  allOn: "تشغيل الكل",
  allOff: "إيقاف الكل",
  layer: {
    structure: "الهيكل (BOS و CHoCH)",
    zones: "مناطق الطلب والعرض والانعكاس",
    gaps: "الفجوات السعرية (FVG و IFVG و BPR)",
    vwap: "خطوط VWAP",
    premium: "مناطق البريميوم والخصم",
    orb: "نطاق افتتاح الجلسات (ORB)",
    ce: "منتصف الشمعة (CE)",
    bullet: "نوافذ سيلفر بولت",
    liquidity: "السيولة المستهدفة",
    boxes: "صناديق السيولة",
    signals: "إشارات الدخول",
    obFvgBos: "أوردر بلوك وفجوة وكسر هيكل",
  },
  fit: "ملاءمة الرسم",
  latest: "آخر سعر",
  targets: "الأهداف",
  signals: "الإشارات",
  signalsTitle: "إشارات الافتتاح",
  emptySignals: "لا إشارات افتتاح في الشموع المحمّلة. لا نعرض صفقة بلا هدف سيولة حقيقي.",
  noOpenSignal: "لا إشارة مفتوحة. الصفقات المنتهية تبقى في السجل تحت الرسم فقط.",
  signalHistory: "السجل",
  extendBanner: "الترند مستمر — كمل للهدف الرابع",
  trailStop: "وقف متحرك عند الهدف 2",
  trailExit: "الهدف الثالث + خروج متحرك",
  signalRule: "الدخول من أوردر بلوك أو فجوة ظاهرة على الرسم: شراء تحت السعر وبيع فوقه، بلا منتصف المدى ولا شراء عند قمة ولا بيع عند قاع. اللمس على 5 أو 15 دقيقة، والتأكيد إغلاق دقيقة داخل المنطقة. الوقف خلف ذيل الرفض بـ 2.5 حتى 3.5 دولار، ويُلغى إذا بعد أكثر من 4 دولارات. الهدف الأول بين 1.5R و2.5R، ثم الأهداف التالية قرب 3R و4R و5R.",
  rBased: "مضاعف R",
  fromLiquidity: "منطقة",
  buy: "شراء",
  sell: "بيع",
  entry: "دخول",
  stop: "وقف",
  tp: "هدف",
  soundEnable: "🔔 تفعيل الصوت",
  soundMute: "كتم الصوت",
  targetReached: "تحقق",
  stopReached: "ضُرب الوقف",
  statusActive: "نشطة",
  statusTarget: "تحقق هدف",
  statusStopped: "ضرب الوقف",
  statusUnclear: "غير محسومة",
  stoppedLater: "ثم وصل السعر إلى الوقف",
  noTargetSlot: "لا هدف",
  clock: "الجلسات",
  today: "اليوم",
  log: "السجل",
  path: "المسار",
  news: "الأخبار",
  tableTitle: "الأهداف المستهدفة اليوم",
  colLevel: "المستوى",
  colReason: "السبب",
  colState: "الحالة",
  waiting: "بانتظار",
  hit: "تحقق",
  emptyTargets: "لا مستويات سيولة مفتوحة داخل الشموع المحمّلة.",
  clockTitle: "ساعة الجلسات",
  clockNote: "الساعة بتوقيت ميشيغان (أمريكا/ديترويت)، والتوقيت الصيفي يُحسب وحده. آسيا 09:00–17:00 طوكيو. أوروبا 08:00–16:30 لندن. صباح نيويورك 09:30–13:00 نيويورك، ومساؤها 13:00–17:00. الأرقام تحت الساعة هي توقيت ميشيغان.",
  between: "بين الجلسات",
  endsIn: "تنتهي بعد",
  startsIn: "تبدأ بعد",
  overlap: "جلستان معًا",
  todayTitle: "اليوم",
  asset: "الأصل",
  contract: "ذهب فوري",
  open: "الافتتاح",
  high: "الأعلى",
  low: "الأدنى",
  last: "الأخير",
  premium: "بريميوم 75%",
  eq: "تعادل 50%",
  discount: "خصم 25%",
  rangeHigh: "قمة النطاق",
  rangeLow: "قاع النطاق",
  developing: "حتى الآن. اليوم يبدأ 17:00 نيويورك، والساعات على الشاشة بتوقيت ميشيغان.",
  noDay: "لا شموع من بداية اليوم، لذلك لا نعرض افتتاحًا أو مدى.",
  noRange: "النطاق السعري غير متاح بعد.",
  vwapEqual: "حجم التداول غير كافٍ، فخط VWAP هنا متوسط سعري متساوٍ.",
  logTitle: "سجل اليوم",
  trendStat: "تغيّر الاتجاه",
  targetStat: "أهداف تحققت",
  breakStat: "كسور الصناديق",
  emptyLog: "لا أحداث اليوم ضمن هذه القواعد.",
  logRule: "تغيّر الاتجاه يُسجل عند انقلاب الترند. الهدف يُسجل عندما تلمس الشمعة مستوى كان قائمًا قبل اللمسة. الكسر يُسجل عند إغلاق خارج صندوق سيولة. الإشارة تُسجل عند افتتاح آسيا أو لندن أو نيويورك.",
  pathTitle: "مسار السعر",
  pathCaption: "مسار مرسوم نحو أقرب سيولة في اتجاه الترند الحالي. إسقاط تعليمي، ليس توقعًا مؤكدًا.",
  pathFlat: "لا اتجاه واضح. أقرب سيولة على الجانبين فقط.",
  pathEmpty: "لا سيولة مفتوحة في اتجاه الترند داخل البيانات المحمّلة.",
  newsTitle: "أخبار الدولار هذا الأسبوع",
  expected: "المتوقع",
  previous: "السابق",
  past: "انتهى",
  upcoming: "قادم",
  newsEmpty: "لا أحداث دولار مهمة في تقويم هذا الأسبوع.",
  newsError: "تعذر جلب التقويم. أسعار الرسم لا تتأثر.",
  newsOmit: "لا نعرض إحصاء ردّة الذهب على الأخبار، لأن المصدر لا يعطي أرشيفًا كافيًا لحسابها من الشموع.",
  newsLoading: "نجلب تقويم الأسبوع…",
  howTitle: "كيف يُحسب هذا؟",
  how: [
    "الهيكل من قمم وقيعان مؤكدة، والكسر يُحتسب عند إغلاق الشمعة لا عند الذيل.",
    "تغيّر الاتجاه (CHoCH) هو كسر عكس الترند. استمرار الترند (BOS) كسر في اتجاهه.",
    "الفجوة بين ظل الشمعة الأولى وظل الثالثة. إذا أغلق السعر خلفها تصبح فجوة معكوسة.",
    "يوم الذهب يبدأ 17:00 بتوقيت نيويورك، مثل شمعة TradingView اليومية. قمة أمس لا تُعرض إلا إذا غطت الشموع ذلك اليوم. الساعات على الشاشة بتوقيت ميشيغان.",
    "الدخول عند طرف السوينج بعد سحب سيولة وتأكيد إغلاق 5 دقائق. الهدف الأول لا يقل عن 3 دولارات أو نصف المخاطرة، ويظهر ✅ عند بلوغه. الوقف يظهر ✕ إذا ضُرب.",
  ],
  updated: "آخر تحديث",
  lastCandle: "آخر شمعة",
  tf: { "5m": "5 د", "15m": "15 د", "1H": "1 س", "4H": "4 س" },
  utc: "ميشيغان",
  riyadh: "الرياض",
  live: "مباشر",
  delayed: "الشمعة متأخرة",
  switching: "نبدّل الإطار…",
  breakout: "اختراق",
  breakdown: "كسر",
  rangeBox: "نطاق",
  targetTag: "الهدف",
  sessions: { asia: "آسيا", europe: "أوروبا", usMorning: "صباح أمريكا", usEvening: "مساء أمريكا" },
  bullets: { london: "لندن", nyAm: "نيويورك صباحًا", nyPm: "نيويورك مساءً" },
};

const en: Copy = {
  brand: "Sikka",
  tagline: "Gold structure desk",
  disclaimer: "Educational analysis of real market candles. Not financial advice and not a solicitation to buy or sell. Trading can lose your capital.",
  source: "Spot XAUUSD candles from OANDA, the same series TradingView shows as OANDA:XAUUSD. The price day starts at 17:00 New York.",
  loading: "Fetching gold candles…",
  errorTitle: "Gold candles could not be loaded",
  errorBody: "The source did not return valid data. No estimated prices are shown.",
  retry: "Try again",
  stale: "The refresh failed. Figures on screen are from the last successful response.",
  thin: "There are not enough candles to read structure. Missing levels stay blank.",
  trend: { up: "Trend is up now", down: "Trend is down now", flat: "Trend is flat now" },
  htf: { up: "Higher timeframe is up", down: "Higher timeframe is down", flat: "Higher timeframe is unclear" },
  htfMissing: "Not enough higher-timeframe data",
  aligned: "Aligned",
  diverged: "Diverged",
  since: "Since",
  priceNow: "Price now",
  fromOpen: "from today's open",
  openMissing: "Today's open is not in the loaded candles",
  nearest: "Nearest targeted liquidity",
  noTarget: "No open target in this direction",
  aboveBy: "above by",
  belowBy: "below by",
  failBelow: "Fails below",
  failAbove: "Fails above",
  noInvalidation: "No confirmed invalidation",
  protectedLow: "Last protected low",
  protectedHigh: "Last protected high",
  liquiditySwept: "Swept",
  layers: "Layers",
  allOn: "All on",
  allOff: "All off",
  layer: {
    structure: "Structure (BOS and CHoCH)",
    zones: "Supply, demand and reversal zones",
    gaps: "Price gaps (FVG, IFVG and BPR)",
    vwap: "VWAP",
    premium: "Premium and discount",
    orb: "Session opening range (ORB)",
    ce: "Candle midpoint (CE)",
    bullet: "Silver Bullet windows",
    liquidity: "Targeted liquidity",
    boxes: "Liquidity boxes",
    signals: "Entry signals",
    obFvgBos: "Order blocks, FVG and BOS",
  },
  fit: "Fit chart",
  latest: "Latest price",
  targets: "Targets",
  signals: "Signals",
  signalsTitle: "Opening signals",
  emptySignals: "No opening signals in the loaded candles. A trade is not shown without a real liquidity target.",
  noOpenSignal: "No open signal. Finished trades stay in the list below the chart.",
  signalHistory: "History",
  extendBanner: "Trend still running — continue to target four",
  trailStop: "Stop trailed to TP2",
  trailExit: "TP3 + trailing exit",
  signalRule: "Entries come from an order block or fair value gap drawn on the chart: buy below price, sell above it, with no mid-range entry and no buy at a high or sell at a low. Price taps the zone on 5 or 15 minutes, then a 1-minute candle closes inside it. The stop sits $2.50–$3.50 behind that wick, and the trade is skipped past $4. The first target is between 1.5R and 2.5R, then later targets near 3R, 4R and 5R.",
  rBased: "R multiple",
  fromLiquidity: "Zone",
  buy: "Buy",
  sell: "Sell",
  entry: "Entry",
  stop: "Stop",
  tp: "Target",
  soundEnable: "🔔 Enable sound",
  soundMute: "Mute sound",
  targetReached: "hit",
  stopReached: "Stop hit",
  statusActive: "Active",
  statusTarget: "Target hit",
  statusStopped: "Stopped",
  statusUnclear: "Unclear",
  stoppedLater: "Price later reached the stop",
  noTargetSlot: "No target",
  clock: "Sessions",
  today: "Today",
  log: "Log",
  path: "Path",
  news: "News",
  tableTitle: "Targets for today",
  colLevel: "Level",
  colReason: "Reason",
  colState: "State",
  waiting: "Open",
  hit: "Hit",
  emptyTargets: "No open liquidity levels inside the loaded candles.",
  clockTitle: "Session clock",
  clockNote: "The clock is Michigan time (America/Detroit), and daylight saving is applied automatically. Asia is 09:00–17:00 Tokyo. Europe is 08:00–16:30 London. New York morning is 09:30–13:00 New York, and the evening is 13:00–17:00. The hours under the clock are Michigan time.",
  between: "Between sessions",
  endsIn: "Ends in",
  startsIn: "Starts in",
  overlap: "Two sessions overlap",
  todayTitle: "Today",
  asset: "Asset",
  contract: "Spot gold",
  open: "Open",
  high: "High",
  low: "Low",
  last: "Last",
  premium: "Premium 75%",
  eq: "Equilibrium 50%",
  discount: "Discount 25%",
  rangeHigh: "Range high",
  rangeLow: "Range low",
  developing: "So far. The day starts at 17:00 New York, and clocks on screen are Michigan time.",
  noDay: "No candles from the start of today, so open and range stay blank.",
  noRange: "The dealing range is not available yet.",
  vwapEqual: "Volume is missing, so this VWAP is an equal-weight typical price.",
  logTitle: "Today's log",
  trendStat: "Trend changes",
  targetStat: "Targets hit",
  breakStat: "Box breaks",
  emptyLog: "No events today under these rules.",
  logRule: "A trend change is recorded when direction flips. A target is recorded when a candle trades a level that already existed. A break is a close outside a liquidity box. A signal is recorded at the Asia, London, or New York open.",
  pathTitle: "Price path",
  pathCaption: "A path drawn toward the nearest liquidity in the current trend. An educational projection, not a forecast.",
  pathFlat: "No clear trend. Only the nearest liquidity on each side.",
  pathEmpty: "No open liquidity in the trend direction inside the loaded data.",
  newsTitle: "USD events this week",
  expected: "Expected",
  previous: "Previous",
  past: "Passed",
  upcoming: "Upcoming",
  newsEmpty: "No important USD events in this week's calendar.",
  newsError: "The calendar could not be loaded. Chart prices are unaffected.",
  newsOmit: "Historical gold-reaction stats are omitted. The free calendar does not include enough history to compute them from the candles.",
  newsLoading: "Loading this week's calendar…",
  howTitle: "How this is calculated",
  how: [
    "Structure uses confirmed swing highs and lows. A break counts on the candle close, not the wick.",
    "CHoCH is a break against the trend. BOS is a break with the trend.",
    "A gap is space between the first candle's wick and the third. A close through it turns it into an inverse gap.",
    "The gold day starts at 17:00 New York, the same roll as TradingView's daily candle. Prior-day high and low appear only when candles cover that day. Clocks on screen are Michigan time.",
    "An entry is at a swing extreme after a liquidity sweep and a closed 5-minute confirmation. TP1 is at least $3 or half the risk, and it shows ✅ once price trades it. The stop shows ✕ if it is hit.",
  ],
  updated: "Updated",
  lastCandle: "Last candle",
  tf: { "5m": "5m", "15m": "15m", "1H": "1H", "4H": "4H" },
  utc: "Michigan",
  riyadh: "Riyadh",
  live: "Live",
  delayed: "Candle is late",
  switching: "Switching timeframe…",
  breakout: "Breakout",
  breakdown: "Breakdown",
  rangeBox: "Range",
  targetTag: "Target",
  sessions: { asia: "Asia", europe: "Europe", usMorning: "US morning", usEvening: "US evening" },
  bullets: { london: "London", nyAm: "NY morning", nyPm: "NY afternoon" },
};

const copy: Record<Lang, Copy> = { ar, en };

type Ctx = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: Copy;
};

const I18nContext = createContext<Ctx | null>(null);
const LANG_EVENT = "sikka-lang-change";

function readLang(): Lang {
  const stored = localStorage.getItem("sikka-lang");
  return stored === "en" ? "en" : "ar";
}

function subscribeLang(onStoreChange: () => void) {
  window.addEventListener(LANG_EVENT, onStoreChange);
  return () => window.removeEventListener(LANG_EVENT, onStoreChange);
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const lang = useSyncExternalStore(subscribeLang, readLang, () => "ar" as Lang);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }, [lang]);

  const value = useMemo<Ctx>(() => {
    const setLang = (next: Lang) => {
      localStorage.setItem("sikka-lang", next);
      window.dispatchEvent(new Event(LANG_EVENT));
    };
    return { lang, setLang, t: copy[lang] };
  }, [lang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used inside I18nProvider");
  return value;
}

export function levelReason(level: Pick<LiquidityLevel, "kind" | "session">, lang: Lang): string {
  const t = copy[lang];
  const session = level.session ? t.sessions[level.session] : "";
  if (lang === "ar") {
    switch (level.kind) {
      case "pdh":
        return "قمة أمس";
      case "pdl":
        return "قاع أمس";
      case "sessionHigh":
        return `قمة جلسة ${session}`;
      case "sessionLow":
        return `قاع جلسة ${session}`;
      case "h4High":
        return "قمة 4 ساعات لم تُكسر";
      case "h4Low":
        return "قاع 4 ساعات لم يُكسر";
      case "eqHigh":
        return "سيولة شرائية، قمم متساوية";
      case "eqLow":
        return "سيولة بيعية، قيعان متساوية";
      case "swingHigh":
        return "قمة سوينغ";
      case "swingLow":
        return "قاع سوينغ";
      case "dailyHigh":
        return "قمة يومية";
      case "dailyLow":
        return "قاع يومي";
      case "weekHigh":
        return "قمة أسبوعية";
      case "weekLow":
        return "قاع أسبوعي";
      case "monthHigh":
        return "قمة شهرية";
      case "monthLow":
        return "قاع شهري";
      case "round":
        return "رقم مدوّر";
      default:
        return "";
    }
  }
  switch (level.kind) {
    case "pdh":
      return "Prior day high";
    case "pdl":
      return "Prior day low";
    case "sessionHigh":
      return `${session} high`;
    case "sessionLow":
      return `${session} low`;
    case "h4High":
      return "Untapped 4H high";
    case "h4Low":
      return "Untapped 4H low";
    case "eqHigh":
      return "Buy-side liquidity, equal highs";
    case "eqLow":
      return "Sell-side liquidity, equal lows";
    case "swingHigh":
      return "Swing high";
    case "swingLow":
      return "Swing low";
    case "dailyHigh":
      return "Daily high";
    case "dailyLow":
      return "Daily low";
    case "weekHigh":
      return "Weekly high";
    case "weekLow":
      return "Weekly low";
    case "monthHigh":
      return "Monthly high";
    case "monthLow":
      return "Monthly low";
    case "round":
      return "Round number";
    default:
      return "";
  }
}

export function levelShort(level: Pick<LiquidityLevel, "kind" | "session">, lang: Lang): string {
  const session = level.session ? copy[lang].sessions[level.session] : "";
  if (lang === "ar") {
    switch (level.kind) {
      case "pdh":
        return "قمة أمس";
      case "pdl":
        return "قاع أمس";
      case "sessionHigh":
        return `قمة ${session}`;
      case "sessionLow":
        return `قاع ${session}`;
      case "h4High":
        return "قمة 4س";
      case "h4Low":
        return "قاع 4س";
      case "eqHigh":
        return "قمم متساوية";
      case "eqLow":
        return "قيعان متساوية";
      case "swingHigh":
        return "قمة سوينغ";
      case "swingLow":
        return "قاع سوينغ";
      case "dailyHigh":
        return "قمة يومية";
      case "dailyLow":
        return "قاع يومي";
      case "weekHigh":
        return "قمة أسبوعية";
      case "weekLow":
        return "قاع أسبوعي";
      case "monthHigh":
        return "قمة شهرية";
      case "monthLow":
        return "قاع شهري";
      case "round":
        return "رقم مدوّر";
      default:
        return "";
    }
  }
  switch (level.kind) {
    case "pdh":
      return "PDH";
    case "pdl":
      return "PDL";
    case "sessionHigh":
      return `${session} high`;
    case "sessionLow":
      return `${session} low`;
    case "h4High":
      return "4H high";
    case "h4Low":
      return "4H low";
    case "eqHigh":
      return "Equal highs";
    case "eqLow":
      return "Equal lows";
    case "swingHigh":
      return "Swing high";
    case "swingLow":
      return "Swing low";
    case "dailyHigh":
      return "Daily high";
    case "dailyLow":
      return "Daily low";
    case "weekHigh":
      return "Weekly high";
    case "weekLow":
      return "Weekly low";
    case "monthHigh":
      return "Monthly high";
    case "monthLow":
      return "Monthly low";
    case "round":
      return "Round number";
    default:
      return "";
  }
}

export function signalReason(signal: Pick<Signal, "kind" | "direction" | "session" | "trend" | "retest" | "trigger">, lang: Lang): string {
  const session = copy[lang].sessions[signal.session];
  const trend =
    signal.trend === "up"
      ? lang === "ar"
        ? "والترند صاعد"
        : "with the trend up"
      : signal.trend === "down"
        ? lang === "ar"
          ? "والترند هابط"
          : "with the trend down"
        : lang === "ar"
          ? "والترند محايد"
          : "with no clear trend";
  if (signal.kind === "orb") {
    return lang === "ar"
      ? `كسر نطاق افتتاح ${session} ${signal.direction === "buy" ? "للأعلى" : "للأسفل"}، ${trend}`
      : `${session} opening-range breakout ${signal.direction === "buy" ? "up" : "down"}, ${trend}`;
  }
  if (signal.kind === "zone") {
    const via =
      signal.trigger === "ob"
        ? lang === "ar"
          ? "إعادة اختبار أوردر بلوك"
          : "an order-block retest"
        : signal.trigger === "fvg"
          ? lang === "ar"
            ? "رفض فجوة"
            : "a gap rejection"
          : signal.trigger === "consolidation"
            ? lang === "ar"
              ? "كسر نطاق بعد فشل"
              : "a range break after a failed side"
            : lang === "ar"
              ? "سحب سيولة"
              : "a liquidity sweep";
    const follow =
      signal.trigger === "ob" || signal.trigger === "fvg"
        ? lang === "ar"
          ? "والأهداف على السيولة المقابلة"
          : "with targets at the opposing liquidity"
        : lang === "ar"
          ? "ثم كسر هيكل على الدقيقة"
          : "then a 1-minute structure break";
    return lang === "ar"
      ? `${signal.direction === "buy" ? "شراء" : "بيع"} بعد ${via}، ${follow}، ${trend}`
      : `${signal.direction === "buy" ? "Buy" : "Sell"} after ${via}, ${follow}, ${trend}`;
  }
  if (signal.kind === "sweep") {
    if (lang === "ar") {
      return signal.direction === "buy"
        ? `سحب سيولة بيعية عند افتتاح ${session} ثم إغلاق فوقها، ${trend}`
        : `سحب سيولة شرائية عند افتتاح ${session} ثم إغلاق تحتها، ${trend}`;
    }
    return signal.direction === "buy"
      ? `Sell-side sweep at the ${session} open, then a close back above, ${trend}`
      : `Buy-side sweep at the ${session} open, then a close back below, ${trend}`;
  }
  const source =
    signal.retest === "fvg"
      ? lang === "ar"
        ? "فجوة سعرية"
        : "fair value gap"
      : signal.retest === "demand"
        ? lang === "ar"
          ? "منطقة طلب"
          : "demand zone"
        : lang === "ar"
          ? "منطقة عرض"
          : "supply zone";
  return lang === "ar"
    ? `إعادة اختبار ${source} عند افتتاح ${session}، ${trend}`
    : `Retest of a ${source} at the ${session} open, ${trend}`;
}

export function journalText(entry: JournalEntry, lang: Lang): string {
  const t = copy[lang];
  if (entry.kind === "signal" && entry.signalKind && entry.session) {
    const session = t.sessions[entry.session];
    const side = entry.direction === "up" ? t.buy : t.sell;
    const kind =
      entry.signalKind === "orb"
        ? lang === "ar"
          ? "كسر نطاق الافتتاح"
          : "opening-range breakout"
        : entry.signalKind === "sweep"
          ? lang === "ar"
            ? "سحب سيولة"
            : "liquidity sweep"
          : entry.signalKind === "zone"
            ? lang === "ar"
              ? "منطقة سيولة"
              : "liquidity zone"
            : lang === "ar"
              ? "إعادة اختبار"
              : "retest";
    return `${side} · ${session} · ${kind}`;
  }
  if (entry.kind === "signalExit") {
    if (entry.signalStatus === "target") return lang === "ar" ? "إشارة: تحقق هدف" : "Signal: target hit";
    if (entry.signalStatus === "stopped") return lang === "ar" ? "إشارة: ضرب الوقف" : "Signal: stopped";
    return lang === "ar" ? "إشارة: النتيجة غير محسومة" : "Signal: result unclear";
  }
  if (entry.kind === "trend") {
    const direction = entry.direction === "up" ? t.trend.up : t.trend.down;
    return lang === "ar" ? `تغيّر الاتجاه: ${direction}` : `Trend change: ${direction}`;
  }
  if (entry.kind === "target" && entry.levelKind) {
    const reason = levelReason({ kind: entry.levelKind, session: entry.session }, lang);
    return lang === "ar" ? `تحقق هدف · ${reason}` : `Target hit · ${reason}`;
  }
  if (entry.direction === "up") return lang === "ar" ? "إغلاق فوق صندوق السيولة" : "Close above a liquidity box";
  return lang === "ar" ? "إغلاق تحت صندوق السيولة" : "Close below a liquidity box";
}
