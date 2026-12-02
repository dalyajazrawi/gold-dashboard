import assert from "node:assert/strict";
import test from "node:test";
import { preferTargetLabels } from "./target-labels";

test("a liquidity label at a target price does not replace هدف", () => {
  const lines = preferTargetLabels([
    { price: 3659.83, title: "هدف1 1:0.4", role: "target" },
    { price: 3658.71, title: "قيعان متساوية · الهدف", role: "other" },
    { price: 3658.71, title: "هدف2 ✅ 1:0.6", role: "target" },
  ]);
  assert.deepEqual(
    lines.map((line) => line.title),
    ["هدف1 1:0.4", "هدف2 ✅ 1:0.6 · قيعان متساوية · الهدف"],
  );
  assert.equal(lines.filter((line) => line.price === 3658.71).length, 1);
  assert.equal(lines.at(-1)?.role, "target");
});
