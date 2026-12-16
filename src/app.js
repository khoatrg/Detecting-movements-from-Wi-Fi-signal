import { estimateMovement } from "./signal.js";

const elements = {
  motion: document.querySelector("#motion"),
  runStatus: document.querySelector("#run-status"),
  sampleCount: document.querySelector("#sample-count"),
  signalA: document.querySelector("#signal-a"),
  signalB: document.querySelector("#signal-b"),
  start: document.querySelector("#start"),
  stop: document.querySelector("#stop"),
  reset: document.querySelector("#reset"),
  zone: document.querySelector("#zone"),
};

let intervalId = null;
let previousReading = null;
let sampleCount = 0;
let currentZone = "A";

function randomVariation() {
  return Math.round((Math.random() * 4 - 2) * 10) / 10;
}

function createSimulatedReading() {
  if (sampleCount > 0 && sampleCount % 7 === 0) {
    currentZone = currentZone === "A" ? "B" : "A";
  }

  return currentZone === "A"
    ? { accessPointA: -44 + randomVariation(), accessPointB: -72 + randomVariation() }
    : { accessPointA: -72 + randomVariation(), accessPointB: -44 + randomVariation() };
}

function renderReading(reading) {
  const estimate = estimateMovement(reading, previousReading);
  elements.zone.textContent = estimate.zone;
  elements.motion.textContent = estimate.movementDetected ? "Movement detected" : "No movement";
  elements.signalA.textContent = `${reading.accessPointA.toFixed(1)} dBm`;
  elements.signalB.textContent = `${reading.accessPointB.toFixed(1)} dBm`;
  sampleCount += 1;
  elements.sampleCount.textContent = `Simulated readings: ${sampleCount}`;
  previousReading = reading;
}

function tick() {
  renderReading(createSimulatedReading());
}

function start() {
  if (intervalId !== null) return;
  elements.runStatus.textContent = "Running";
  elements.runStatus.classList.add("is-running");
  elements.start.disabled = true;
  elements.stop.disabled = false;
  tick();
  intervalId = window.setInterval(tick, 1200);
}

function stop() {
  if (intervalId !== null) {
    window.clearInterval(intervalId);
    intervalId = null;
  }
  elements.runStatus.textContent = "Paused";
  elements.runStatus.classList.remove("is-running");
  elements.start.disabled = false;
  elements.stop.disabled = true;
}

function reset() {
  stop();
  previousReading = null;
  sampleCount = 0;
  currentZone = "A";
  elements.runStatus.textContent = "Ready";
  elements.zone.textContent = "—";
  elements.motion.textContent = "—";
  elements.signalA.textContent = "—";
  elements.signalB.textContent = "—";
  elements.sampleCount.textContent = "No readings yet";
}

elements.start.addEventListener("click", start);
elements.stop.addEventListener("click", stop);
elements.reset.addEventListener("click", reset);
