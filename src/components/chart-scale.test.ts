import assert from "node:assert/strict";
import test from "node:test";
import { edgeLabel, scalePrices } from "./chart-overlay";

test("a level within $40 of the candles joins the scale, and a far one stays off it", () => {
  const near = scalePrices(3680, 3700, [{ price: 3660, scalePrice: 3660 }]);
  assert.deepEqual(near, [3660]);
  const far = scalePrices(3680, 3700, [{ price: 3500, scalePrice: 3500 }]);
  assert.deepEqual(far, []);
  const inside = scalePrices(3680, 3700, [{ price: 3690, scalePrice: 3690 }]);
  assert.deepEqual(inside, []);
});

test("a wide candle span can pull in a level up to one and a half times that span", () => {
  const pulled = scalePrices(3500, 3700, [{ price: 3300, scalePrice: 3294 }]);
  assert.deepEqual(pulled, [3294]);
  const beyond = scalePrices(3500, 3700, [{ price: 3100, scalePrice: 3100 }]);
  assert.deepEqual(beyond, []);
});

test("an off-screen pill points at the edge and shows the dollar distance", () => {
  assert.equal(edgeLabel(true, "قمة يومية", 3745.2, 3703.2), "↑ قمة يومية 3745.20 (+$42)");
  assert.equal(edgeLabel(false, "قاع أسبوعي", 3570.99, 3694.63), "↓ قاع أسبوعي 3570.99 (−$124)");
  assert.equal(edgeLabel(false, "قاع", 3692.2, 3694.63), "↓ قاع 3692.20 (−$2.4)");
});
