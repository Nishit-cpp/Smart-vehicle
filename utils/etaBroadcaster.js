// In-memory SSE subscriber registry keyed by vehicle_uuid
const subscribers = new Map();

/**
 * Registers an Express SSE response for a given vehicle_uuid.
 * @param {string} vehicleUuid
 * @param {import('express').Response} res
 */
function addSubscriber(vehicleUuid, res) {
  if (!subscribers.has(vehicleUuid)) {
    subscribers.set(vehicleUuid, new Set());
  }
  const set = subscribers.get(vehicleUuid);
  set.add(res);

  res.on('close', () => {
    set.delete(res);
    if (set.size === 0) {
      subscribers.delete(vehicleUuid);
    }
  });
}

/**
 * Broadcasts an event payload to all open public scan tabs for a vehicle.
 * @param {string} vehicleUuid
 * @param {string} eventName
 * @param {object} payload
 */
function broadcastVehicleEvent(vehicleUuid, eventName, payload) {
  const set = subscribers.get(vehicleUuid);
  if (!set || set.size === 0) return;

  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) {
    try {
      res.write(data);
    } catch {
      set.delete(res);
    }
  }
}

module.exports = {
  addSubscriber,
  broadcastVehicleEvent
};
