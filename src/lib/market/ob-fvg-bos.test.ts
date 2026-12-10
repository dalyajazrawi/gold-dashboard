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
  assert.equal(gap?.extendRight, undefined);
  assert.equal(gap?.t2, start + 23 * 300);
  assert.equal(gap?.labelEnd, true);
  assert.ok(gap?.stroke);
  assert.ok(open.lines.some((line) => line.p1 === 102 && line.dash));
  const closed = [...candles, bar(23, 103.6, 103.8, 100, 100.5)];
  const filled = buildObFvgBos(closed).boxes.find((box) => box.low === 101 && box.high === 103);
  assert.ok(filled);
  assert.ok(!filled?.extendRight);
  assert.equal(filled?.t2, start + 23 * 300);
});

test("a filled gap can be drawn as an inversion when that input is on", () => {
  const candles = quiet(20);
  candles.push(bar(20, 100.1, 101, 100.2, 100.8));
  candles.push(bar(21, 100.8, 102, 100.9, 101.7));
  candles.push(bar(22, 101.7, 104, 103, 103.6));
  candles.push(bar(23, 103.6, 103.8, 100, 100.5));
  const model = buildObFvgBos(candles, { showInversion: true });
  assert.equal(model.boxes.some((box) => box.low === 101 && box.high === 103 && box.label === "فجوة شراء"), false);
  const inversion = model.boxes.find((box) => box.label === "فجوة معكوسة");
  assert.ok(inversion);
  assert.equal(inversion?.extendRight, undefined);
  assert.ok((inversion?.t2 ?? 0) - (inversion?.t1 ?? 0) <= 20 * 300);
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
  const piercedAt = 33;
  candles.push(bar(piercedAt, 110.6, 110.8, block.low - 0.4, 110.2));
  const faded = buildObFvgBos(candles).boxes.find((box) => box.label?.startsWith("أوردر بلوك شراء"));
  assert.ok(faded);
  assert.ok(!faded?.extendRight);
  assert.equal(faded?.t2, start + piercedAt * 300);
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

test("an old open gap stays on the chart and a new close still adds one", () => {
  const candles = quiet(20);
  let cursor = 20;
  const starts: number[] = [];
  for (let gap = 0; gap < 9; gap += 1) {
    const base = 100 + gap * 20;
    const born = cursor;
    candles.push(bar(cursor, base, base + 1, base, base + 0.8));
    cursor += 1;
    candles.push(bar(cursor, base + 0.8, base + 2, base + 0.9, base + 1.7));
    cursor += 1;
    candles.push(bar(cursor, base + 1.7, base + 6, base + 4, base + 5.5));
    starts.push(start + born * 300);
    cursor += 1;
    for (let pad = 0; pad < 4; pad += 1) {
      candles.push(bar(cursor, base + 5.5, base + 6, base + 5, base + 5.4));
      cursor += 1;
    }
  }
  const drawn = buildObFvgBos(candles).boxes.filter((box) => box.label === "فجوة شراء");
  assert.ok(drawn.length >= 9);
  const oldest = drawn.find((box) => box.t1 === starts[0]);
  const lastClosed = candles.filter((candle) => candle.closed).at(-1)?.time ?? 0;
  assert.equal(oldest?.t2, lastClosed + 300);
  assert.equal(oldest?.extendRight, undefined);
  assert.ok(drawn.some((box) => box.t1 === starts[starts.length - 1]));
  const again = [...candles, bar(cursor, 400, 406, 404, 405), bar(cursor + 1, 405, 408, 406, 407), bar(cursor + 2, 407, 412, 410, 411)];
  const later = buildObFvgBos(again).boxes.filter((box) => box.label === "فجوة شراء");
  assert.ok(later.length >= drawn.length);
  assert.equal(later.find((box) => box.t1 === starts[0])?.t2, (again.filter((candle) => candle.closed).at(-1)?.time ?? 0) + 300);
  assert.ok(later.some((box) => box.t1 === start + cursor * 300));
});
