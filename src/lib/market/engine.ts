/**
 * Which entry engine buildSignals uses.
 * "obfvg" reads the order blocks and fair value gaps drawn by the md65 indicator.
 * "v13" restores the previous zone-cycle entries.
 */
export const SIGNAL_ENGINE = "obfvg" as "obfvg" | "v13";

/**
 * When true, a trade must agree with the latest كسر هيكل.
 * Left off until the Dec 10 comparison; the backtest decides whether to turn it on.
 */
export const REQUIRE_BOS_ALIGNMENT = false;
