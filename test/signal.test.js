import test from "node:test";
import assert from "node:assert/strict";
import { estimateMovement } from "../src/signal.js";

test("estimates the rough zone from the stronger access point", () => {
  assert.deepEqual(
    estimateMovement({ accessPointA: -42, accessPointB: -71 }),
    { zone: "Zone A", movementDetected: false },
  );
  assert.deepEqual(
    estimateMovement({ accessPointA: -70, accessPointB: -40 }),
    { zone: "Zone B", movementDetected: false },
  );
});

test("detects signal changes at the movement threshold", () => {
  const previous = { accessPointA: -48, accessPointB: -70 };
  assert.equal(
    estimateMovement({ accessPointA: -42, accessPointB: -71 }, previous).movementDetected,
    true,
  );
  assert.equal(
    estimateMovement({ accessPointA: -43, accessPointB: -71 }, previous).movementDetected,
    false,
  );
});

test("does not claim movement when there is no previous reading", () => {
  assert.equal(
    estimateMovement({ accessPointA: -42, accessPointB: -71 }).movementDetected,
    false,
  );
});

test("rejects incomplete or non-finite readings", () => {
  assert.throws(() => estimateMovement({ accessPointA: -42 }), TypeError);
  assert.throws(
    () => estimateMovement({ accessPointA: Number.NaN, accessPointB: -71 }),
    TypeError,
  );
});
