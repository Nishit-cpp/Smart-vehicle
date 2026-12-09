const express = require('express');
const { db } = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { broadcastVehicleEvent } = require('../utils/etaBroadcaster');

const router = express.Router();
router.use(requireAuth);

const ALLOWED_ETA_MINUTES = new Set([2, 5, 10]);

router.get('/', (req, res) => {
  const alerts = db
    .prepare(
      `SELECT am.*, v.plate_number, v.vehicle_model, v.vehicle_type
       FROM Alert_Messages am
       INNER JOIN Vehicles v ON v.vehicle_uuid = am.vehicle_uuid
       WHERE v.user_id = ?
         AND datetime(am.expires_at) > datetime('now')
       ORDER BY am.created_at DESC, am.alert_id DESC`
    )
    .all(req.user.user_id);

  return res.status(200).json({ alerts });
});

router.post('/:alert_id/eta', (req, res) => {
  const etaMinutes = Number(req.body.eta_minutes);
  if (!ALLOWED_ETA_MINUTES.has(etaMinutes)) {
    return res.status(400).json({ error: 'ETA must be 2, 5, or 10 minutes.' });
  }

  const alertRow = db
    .prepare(
      `SELECT am.*
       FROM Alert_Messages am
       INNER JOIN Vehicles v ON v.vehicle_uuid = am.vehicle_uuid
       WHERE am.alert_id = ? AND v.user_id = ?`
    )
    .get(req.params.alert_id, req.user.user_id);

  if (!alertRow) {
    return res.status(404).json({ error: 'Alert not found.' });
  }

  const etaUntilIso = new Date(Date.now() + etaMinutes * 60 * 1000).toISOString();

  db.prepare(
    `UPDATE Alert_Messages
     SET eta_minutes = ?, owner_eta_until = ?
     WHERE alert_id = ?`
  ).run(etaMinutes, etaUntilIso, alertRow.alert_id);

  const updated = db
    .prepare(
      `SELECT am.*, v.plate_number, v.vehicle_model, v.vehicle_type
       FROM Alert_Messages am
       INNER JOIN Vehicles v ON v.vehicle_uuid = am.vehicle_uuid
       WHERE am.alert_id = ?`
    )
    .get(alertRow.alert_id);

  broadcastVehicleEvent(alertRow.vehicle_uuid, 'eta', {
    vehicle_uuid: alertRow.vehicle_uuid,
    alert_id: alertRow.alert_id,
    eta_minutes: etaMinutes,
    owner_eta_until: etaUntilIso,
    server_now: new Date().toISOString()
  });

  return res.status(200).json({ alert: updated });
});

module.exports = router;
