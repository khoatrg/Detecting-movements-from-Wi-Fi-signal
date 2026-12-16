const SENSOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_SUBCARRIERS = 128;
const MAX_SENSORS = 16;
const ACTIVITY_THRESHOLD = 5;
const MAX_SAMPLE_AGE_MS = 4000;

function normalize(magnitudes) {
  const mean = magnitudes.reduce((sum, value) => sum + value, 0) / magnitudes.length;
  if (mean === 0) {
    throw new TypeError("CSI magnitudes must contain a non-zero value.");
  }
  return magnitudes.map((value) => value / mean);
}

export function ingestSample(sensors, sample, receivedAt = Date.now()) {
  if (
    typeof sample?.sensorId !== "string"
    || !SENSOR_ID_PATTERN.test(sample.sensorId)
    || !Number.isInteger(sample.rssi)
    || sample.rssi < -127
    || sample.rssi > 0
    || !Array.isArray(sample.magnitudes)
    || sample.magnitudes.length < 2
    || sample.magnitudes.length > MAX_SUBCARRIERS
    || sample.magnitudes.some((value) => !Number.isFinite(value) || value < 0 || value > 65535)
  ) {
    throw new TypeError("Expected a sensorId, an RSSI value, and 2–128 finite CSI magnitudes.");
  }
  if (!sensors.has(sample.sensorId) && sensors.size >= MAX_SENSORS) {
    throw new RangeError(`At most ${MAX_SENSORS} sensors may be connected.`);
  }

  const magnitudes = sample.magnitudes;
  const normalized = normalize(magnitudes);
  const previous = sensors.get(sample.sensorId);
  let score = 0;
  let recentScores = [];

  if (previous && previous.normalized.length === normalized.length) {
    score = normalized.reduce(
      (sum, value, index) => sum + Math.abs(value - previous.normalized[index]),
      0,
    ) / normalized.length * 100;
    recentScores = [...previous.recentScores, score].slice(-5);
  }

  const activityScore = recentScores.length === 0
    ? 0
    : recentScores.reduce((sum, value) => sum + value, 0) / recentScores.length;

  sensors.set(sample.sensorId, {
    sensorId: sample.sensorId,
    rssi: sample.rssi,
    normalized,
    recentScores,
    activityScore,
    movementDetected: recentScores.length >= 3 && activityScore >= ACTIVITY_THRESHOLD,
    samplesReceived: (previous?.samplesReceived ?? 0) + 1,
    receivedAt,
  });
}

export function getStatus(sensors, now = Date.now()) {
  const allSensors = [...sensors.values()]
    .map((sensor) => {
      const ageMs = Math.max(0, now - sensor.receivedAt);
      const online = ageMs <= MAX_SAMPLE_AGE_MS;
      return {
        sensorId: sensor.sensorId,
        rssi: sensor.rssi,
        activityScore: Math.round(sensor.activityScore * 10) / 10,
        movementDetected: online && sensor.movementDetected,
        samplesReceived: sensor.samplesReceived,
        receivedAt: new Date(sensor.receivedAt).toISOString(),
        ageMs,
        online,
      };
    })
    .sort((left, right) => left.sensorId.localeCompare(right.sensorId));
  const onlineSensors = allSensors.filter((sensor) => sensor.online);
  const movingSensors = onlineSensors
    .filter((sensor) => sensor.movementDetected)
    .sort((left, right) => right.activityScore - left.activityScore);

  let roughZone = null;
  if (onlineSensors.length >= 2 && movingSensors.length > 0) {
    const [strongest, next] = movingSensors;
    if (!next || strongest.activityScore >= next.activityScore * 1.5) {
      roughZone = strongest.sensorId;
    }
  }

  return {
    sensors: allSensors,
    onlineCount: onlineSensors.length,
    movementDetected: movingSensors.length > 0,
    roughZone,
    threshold: ACTIVITY_THRESHOLD,
  };
}
