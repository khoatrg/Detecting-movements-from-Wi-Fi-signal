const elements = {
  motion: document.querySelector("#motion"),
  runStatus: document.querySelector("#run-status"),
  sampleCount: document.querySelector("#sample-count"),
  sensorCount: document.querySelector("#sensor-count"),
  sensorList: document.querySelector("#sensor-list"),
  token: document.querySelector("#web-token"),
  start: document.querySelector("#start"),
  stop: document.querySelector("#stop"),
  refresh: document.querySelector("#refresh"),
  zone: document.querySelector("#zone"),
};

let intervalId = null;
let monitoring = false;

function renderStatus(status) {
  const onlineSensors = status.sensors.filter((sensor) => sensor.online);
  elements.sensorCount.textContent = `${status.onlineCount} online`;
  elements.sensorList.replaceChildren();

  if (status.sensors.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "No sensor readings received yet.";
    elements.sensorList.append(empty);
  } else {
    for (const sensor of status.sensors) {
      const item = document.createElement("li");
      item.className = "sensor";
      const name = document.createElement("span");
      name.className = "sensor-name";
      name.textContent = sensor.sensorId;
      const detail = document.createElement("span");
      detail.className = "sensor-detail";
      detail.textContent = sensor.online
        ? `${sensor.rssi} dBm · ${sensor.activityScore.toFixed(1)} activity · ${sensor.samplesReceived} samples`
        : "Offline";
      item.append(name, detail);
      elements.sensorList.append(item);
    }
  }

  elements.motion.textContent = onlineSensors.length === 0
    ? "Waiting for sensor"
    : status.movementDetected ? "Signal change detected" : "No notable changes";
  elements.zone.textContent = status.roughZone ? `Near ${status.roughZone}` : "Unavailable";
  elements.sampleCount.textContent = onlineSensors.length >= 2
    ? "Area estimates compare activity across sensors; calibrate placement for each room."
    : onlineSensors.length === 1
      ? "One sensor online. Add another sensor for a rough area estimate."
      : "Waiting for a CSI sensor. Check its Wi-Fi and service configuration.";
  elements.runStatus.textContent = monitoring
    ? onlineSensors.length > 0 ? "Sensors online" : "Listening"
    : "Not monitoring";
  elements.runStatus.classList.toggle("is-running", monitoring && onlineSensors.length > 0);
}

async function refreshStatus() {
  try {
    const response = await fetch("/api/status", {
      cache: "no-store",
      headers: elements.token.value ? { "X-CSI-Token": elements.token.value } : {},
    });
    if (!response.ok) throw new Error("Status request failed");
    renderStatus(await response.json());
  } catch {
    elements.runStatus.textContent = "Service unavailable";
    elements.runStatus.classList.remove("is-running");
    elements.motion.textContent = "Cannot reach local service";
  }
}

function start() {
  if (monitoring) return;
  monitoring = true;
  elements.start.disabled = true;
  elements.stop.disabled = false;
  refreshStatus();
  intervalId = window.setInterval(refreshStatus, 1000);
}

function stop() {
  monitoring = false;
  window.clearInterval(intervalId);
  intervalId = null;
  elements.runStatus.textContent = "Paused";
  elements.runStatus.classList.remove("is-running");
  elements.start.disabled = false;
  elements.stop.disabled = true;
}

elements.start.addEventListener("click", start);
elements.stop.addEventListener("click", stop);
elements.refresh.addEventListener("click", refreshStatus);
document.querySelector("#token-form").addEventListener("submit", (event) => {
  event.preventDefault();
  refreshStatus();
});
