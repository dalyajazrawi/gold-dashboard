import assert from "node:assert/strict";
import test from "node:test";
import { buildObFvgBos, farTargets } from "./ob-fvg-bos";
import type { Candle } from "./types";

const start = 1_700_000_000;

function bar(index: number, open: number, high: number, low: number, close: number, closed = true): Candle {
  return { time: start + index * 300, open, high, low, close, volume: 100, closed };
}

function quiet(count: number) {
  return Array.from({ length: count }, (_, index) => bar(index, 100, 100.3, 99.7, 100.05));
}

test("a same-direction gap is labeled in Arabic and a close through it removes it", () => {
  const candles = quiet(20);
  candles.push(bar(20, 100.1, 101, 100.2, 100.8));
  candles.push(bar(21, 100.8, 102, 100.9, 101.7));
  candles.push(bar(22, 101.7, 104, 103, 103.6));
  const open = buildObFvgBos(candles);
  const gap = open.boxes.find((box) => box.label === "فجوة شراء");
  assert.ok(gap);
  assert.equal(gap?.low, 101);
  assert.equal(gap?.high, 103);
  assert.equal(gap?.extendRight, true);
  assert.equal(gap?.labelEnd, true);
  assert.ok(gap?.stroke);
  assert.ok(open.lines.some((line) => line.p1 === 102 && line.dash));
  const closed = [...candles, bar(23, 103.6, 103.8, 100, 100.5)];
  assert.equal(
    buildObFvgBos(closed).boxes.some((box) => box.low === 101 && box.high === 103),
    false,
  );
});

test("a filled gap can be drawn as an inversion when that input is on", () => {
  const candles = quiet(20);
  candles.push(bar(20, 100.1, 101, 100.2, 100.8));
  candles.push(bar(21, 100.8, 102, 100.9, 101.7));
  candles.push(bar(22, 101.7, 104, 103, 103.6));
  candles.push(bar(23, 103.6, 103.8, 100, 100.5));
  const model = buildObFvgBos(candles, { showInversion: true });
  assert.equal(model.boxes.some((box) => box.low === 101 && box.high === 103 && box.label === "فجوة شراء"), false);
  assert.ok(model.boxes.some((box) => box.label === "فجوة معكوسة"));
});

test("a forming candle cannot remove a gap", () => {
  const candles = quiet(20);
  candles.push(bar(20, 100.1, 101, 100.2, 100.8));
  candles.push(bar(21, 100.8, 102, 100.9, 101.7));
  candles.push(bar(22, 101.7, 104, 103, 103.6));
  candles.push(bar(23, 103.6, 103.7, 100.2, 100.5, false));
  assert.equal(buildObFvgBos(candles).boxes.some((box) => box.label === "فجوة شراء"), true);
});

test("a mixed middle candle is not a same-direction gap", () => {
  const candles = quiet(20);
  candles.push(bar(20, 100.1, 101, 100.2, 100.8));
  candles.push(bar(21, 101.5, 101.6, 100.4, 100.6));
  candles.push(bar(22, 100.6, 104, 103, 103.6));
  assert.equal(buildObFvgBos(candles).boxes.some((box) => box.label === "فجوة شراء"), false);
});

test("a break of a swing high draws a structure label and a bullish order block", () => {
  const candles = quiet(30);
  candles[12] = bar(12, 100, 110, 99.8, 109);
  for (let index = 13; index <= 30; index += 1) {
    const price = 104 + (index - 13) * 0.25;
    candles[index] = bar(index, price, price + 0.4, price - 0.3, price + 0.15);
  }
  candles.push(bar(31, 108.4, 112, 108, 111));
  candles.push(bar(32, 111, 111.4, 110.2, 110.6));
  const model = buildObFvgBos(candles);
  const block = model.boxes.find((box) => box.label?.startsWith("أوردر بلوك شراء"));
  assert.ok(model.lines.some((line) => line.label === "كسر هيكل"));
  assert.ok(block);
  candles.push(bar(33, 110.6, 110.8, block.low - 0.4, 110.2));
  assert.equal(buildObFvgBos(candles).boxes.some((box) => box.label?.startsWith("أوردر بلوك شراء")), false);
});

test("the first target stays between 1.5R and 2.5R, or falls back to 2R", () => {
  const missed = farTargets("buy", 100, 97.5, [101, 103, 110, 116]);
  assert.equal(missed[0].price, 105);
  assert.ok(missed[0].price - 100 <= 6.25 + 1e-9);
  const hit = farTargets("buy", 100, 96, [101, 107, 120]);
  assert.equal(hit[0].price, 107);
  assert.ok(hit.every((target, index) => index === 0 || target.price > targetsPrice(hit, index)));
});

function targetsPrice(targets: { price: number }[], index: number) {
  return targets[index - 1].price;
}

test("at most three active bullish order blocks are drawn", () => {
  const candles = quiet(40);
  let cursor = 40;
  for (let block = 0; block < 5; block += 1) {
    const peak = 120 + block * 5;
    candles.push(bar(cursor, peak - 8, peak - 6, peak - 9, peak - 7));
    cursor += 1;
    for (let pad = 0; pad < 5; pad += 1) {
      candles.push(bar(cursor, peak - 10, peak - 8, peak - 11, peak - 9));
      cursor += 1;
    }
    candles[cursor - 8] = bar(cursor - 8, peak - 4, peak, peak - 5, peak - 1);
    candles.push(bar(cursor, peak - 2, peak + 1, peak - 3, peak + 0.5));
    cursor += 1;
  }
  const bull = buildObFvgBos(candles).boxes.filter((box) => box.label?.startsWith("أوردر بلوك شراء"));
  assert.ok(bull.length <= 3);
});
