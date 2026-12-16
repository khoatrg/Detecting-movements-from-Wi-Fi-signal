import test from "node:test";
import assert from "node:assert/strict";
import { getStatus, ingestSample } from "../server/sensing.js";

const steady = [10, 20, 30, 40];
const changed = [40, 10, 30, 20];

function send(sensors, sensorId, magnitudes, receivedAt) {
  ingestSample(sensors, { sensorId, rssi: -48, magnitudes }, receivedAt);
}

test("accepts valid CSI samples and reports an online stationary sensor", () => {
  const sensors = new Map();
  send(sensors, "Zone_A", steady, 1000);
  send(sensors, "Zone_A", [20, 40, 60, 80], 2000);
  send(sensors, "Zone_A", steady, 3000);

  const status = getStatus(sensors, 3000);
  assert.equal(status.onlineCount, 1);
  assert.equal(status.movementDetected, false);
  assert.equal(status.roughZone, null);
  assert.equal(status.sensors[0].samplesReceived, 3);
});

test("detects repeated CSI pattern changes and identifies the strongest sensor area", () => {
  const sensors = new Map();
  send(sensors, "Zone_A", steady, 1000);
  send(sensors, "Zone_A", steady, 2000);
  send(sensors, "Zone_A", steady, 3000);
  send(sensors, "Zone_B", steady, 1000);
  send(sensors, "Zone_B", steady, 2000);
  send(sensors, "Zone_B", steady, 3000);
  send(sensors, "Zone_A", changed, 4000);
  send(sensors, "Zone_A", changed, 5000);
  send(sensors, "Zone_A", changed, 6000);

  const status = getStatus(sensors, 6000);
  assert.equal(status.movementDetected, true);
  assert.equal(status.roughZone, "Zone_A");
});

test("does not claim a rough area from a single sensor", () => {
  const sensors = new Map();
  send(sensors, "Zone_A", steady, 1000);
  send(sensors, "Zone_A", changed, 2000);
  send(sensors, "Zone_A", changed, 3000);
  send(sensors, "Zone_A", changed, 4000);

  assert.equal(getStatus(sensors, 4000).roughZone, null);
});

test("marks old readings offline and removes their movement estimate", () => {
  const sensors = new Map();
  send(sensors, "Zone_A", steady, 1000);
  send(sensors, "Zone_A", changed, 2000);
  send(sensors, "Zone_A", changed, 3000);
  send(sensors, "Zone_A", changed, 4000);

  const status = getStatus(sensors, 9000);
  assert.equal(status.onlineCount, 0);
  assert.equal(status.movementDetected, false);
  assert.equal(status.sensors[0].online, false);
});

test("rejects malformed, non-finite, zero, and excessive CSI samples", () => {
  const sensors = new Map();
  assert.throws(() => ingestSample(sensors, { sensorId: "../bad", rssi: -40, magnitudes: steady }), TypeError);
  assert.throws(() => ingestSample(sensors, { sensorId: "A", rssi: 1, magnitudes: steady }), TypeError);
  assert.throws(() => ingestSample(sensors, { sensorId: "A", rssi: -40, magnitudes: [1, Infinity] }), TypeError);
  assert.throws(() => ingestSample(sensors, { sensorId: "A", rssi: -40, magnitudes: [0, 0] }), TypeError);
  assert.throws(
    () => ingestSample(sensors, { sensorId: "A", rssi: -40, magnitudes: Array(129).fill(1) }),
    TypeError,
  );
});
