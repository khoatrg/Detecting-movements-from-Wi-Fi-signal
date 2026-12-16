const MOVEMENT_THRESHOLD_DB = 6;

export function estimateMovement(reading, previousReading = null) {
  if (!Number.isFinite(reading?.accessPointA) || !Number.isFinite(reading?.accessPointB)) {
    throw new TypeError("Signal readings must contain finite values for both access points.");
  }

  const zone = reading.accessPointA >= reading.accessPointB ? "Zone A" : "Zone B";
  const movementDetected = previousReading !== null
    && (
      Math.abs(reading.accessPointA - previousReading.accessPointA) >= MOVEMENT_THRESHOLD_DB
      || Math.abs(reading.accessPointB - previousReading.accessPointB) >= MOVEMENT_THRESHOLD_DB
    );

  return { zone, movementDetected };
}
