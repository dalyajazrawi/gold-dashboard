import assert from "node:assert/strict";
import test from "node:test";
import { candleRemaining, formatCountdown } from "./countdown";

test("countdown shows minutes and seconds, and hours when the bar is longer", () => {
  assert.equal(formatCountdown(161), "02:41");
  assert.equal(formatCountdown(14), "00:14");
  assert.equal(formatCountdown(899), "14:59");
  assert.equal(formatCountdown(14 * 60 + 59), "14:59");
  assert.equal(formatCountdown(14 * 60 + 59 + 3600 * 0), "14:59");
  assert.equal(formatCountdown(3600 + 14 * 60 + 59), "01:14:59");
  assert.equal(formatCountdown(0), "00:00");
});

test("remaining time is measured from the candle open", () => {
  assert.equal(candleRemaining(1_000, 300, 1_000 + 19), 281);
  assert.equal(formatCountdown(candleRemaining(1_000, 300, 1_000 + 19)), "04:41");
  assert.equal(candleRemaining(1_000, 300, 1_400), 0);
});
