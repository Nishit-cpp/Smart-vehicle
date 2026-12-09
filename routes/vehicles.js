const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcrypt');
const QRCode = require('qrcode');
const { db, safeUnlinkUpload } = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { broadcastVehicleEvent } = require('../utils/etaBroadcaster');

const router = express.Router();
router.use(requireAuth);

const VALID_TYPES = new Set(['Car', 'Bike', 'Scooter']);
const VALID_BLOOD_GROUPS = new Set(['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);

function generateVehicleUuid() {
  for (let i = 0; i < 20; i += 1) {
    const digits = crypto.randomInt(1000, 10000);
    const candidate = `VEH-${digits}`;
    const exists = db.prepare('SELECT 1 FROM Vehicles WHERE vehicle_uuid = ?').get(candidate);
    if (!exists) return candidate;
  }
  // Fallback 6-hex suffix if 4-digit pool is congested
  return `VEH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function sanitizePhone(phone) {
  if (typeof phone !== 'string') return '';
  return phone.replace(/[^\d+\-\s()]/g, '').trim();
}

function serializeVehicle(row) {
  if (!row) return null;
  const { vault_pin_hash, ...rest } = row;
  return {
    ...rest,
    is_stolen: Boolean(row.is_stolen),
    is_active: Boolean(row.is_active),
    hide_number: Boolean(row.hide_number),
    has_vault_pin: Boolean(vault_pin_hash)
  };
}

function getBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host');
  return `${proto}://${host}`;
}

router.get('/', (req, res) => {
  const rows = db
    .prepare(
      `SELECT v.*,
        (SELECT COUNT(*) FROM Vault_Documents vd WHERE vd.vehicle_uuid = v.vehicle_uuid) AS vault_count,
        (SELECT COUNT(*) FROM Alert_Messages am WHERE am.vehicle_uuid = v.vehicle_uuid AND datetime(am.expires_at) > datetime('now')) AS active_alert_count,
        (SELECT COUNT(*) FROM Scan_Logs sl WHERE sl.vehicle_uuid = v.vehicle_uuid) AS scan_count
       FROM Vehicles v
       WHERE v.user_id = ?
       ORDER BY v.created_at DESC`
    )
    .all(req.user.user_id);

  return res.status(200).json({ vehicles: rows.map(serializeVehicle) });
});

router.get('/logs/recent', (req, res) => {
  const logs = db
    .prepare(
      `SELECT sl.log_id, sl.vehicle_uuid, sl.scan_timestamp, sl.alert_type, sl.gps_coordinates,
              v.plate_number, v.vehicle_model, v.vehicle_type
       FROM Scan_Logs sl
       INNER JOIN Vehicles v ON v.vehicle_uuid = sl.vehicle_uuid
       WHERE v.user_id = ?
       ORDER BY sl.scan_timestamp DESC, sl.log_id DESC
       LIMIT 40`
    )
    .all(req.user.user_id);

  return res.status(200).json({ logs });
});

router.post('/', async (req, res) => {
  try {
    const plateNumber = typeof req.body.plate_number === 'string' ? req.body.plate_number.trim().toUpperCase() : '';
    const vehicleType = typeof req.body.vehicle_type === 'string' ? req.body.vehicle_type.trim() : '';
    const vehicleModel = typeof req.body.vehicle_model === 'string' ? req.body.vehicle_model.trim() : '';
    const driverPhone = sanitizePhone(req.body.driver_phone);
    const familyPhone = sanitizePhone(req.body.family_phone);
    const bloodGroup = typeof req.body.blood_group === 'string' ? req.body.blood_group.trim().toUpperCase() : '';
    const allergies = typeof req.body.allergies === 'string' ? req.body.allergies.trim() : '';
    const medicalNotes = typeof req.body.medical_notes === 'string' ? req.body.medical_notes.trim() : '';
    const vaultPin = typeof req.body.vault_pin === 'string' ? req.body.vault_pin.trim() : '';

    if (plateNumber.length < 4 || plateNumber.length > 20) {
      return res.status(400).json({ error: 'Registration plate must be 4-20 characters.', field: 'plate_number' });
    }
    if (!VALID_TYPES.has(vehicleType)) {
      return res.status(400).json({ error: 'Vehicle type must be Car, Bike, or Scooter.', field: 'vehicle_type' });
    }
    if (vehicleModel.length < 2 || vehicleModel.length > 80) {
      return res.status(400).json({ error: 'Vehicle model must be 2-80 characters.', field: 'vehicle_model' });
    }
    if (driverPhone.replace(/\D/g, '').length < 8) {
      return res.status(400).json({ error: 'Enter a valid driver phone number.', field: 'driver_phone' });
    }
    if (familyPhone.replace(/\D/g, '').length < 8) {
      return res.status(400).json({ error: 'Enter a valid family emergency (ICE) phone number.', field: 'family_phone' });
    }
    if (!VALID_BLOOD_GROUPS.has(bloodGroup)) {
      return res.status(400).json({ error: 'Select a valid blood group.', field: 'blood_group' });
    }
    if (vaultPin && !/^\d{4}$/.test(vaultPin)) {
      return res.status(400).json({ error: 'Vault PIN must be exactly 4 digits.', field: 'vault_pin' });
    }

    const vehicleUuid = generateVehicleUuid();
    const vaultPinHash = vaultPin ? await bcrypt.hash(vaultPin, 10) : null;

    db.prepare(
      `INSERT INTO Vehicles (
        vehicle_uuid, user_id, plate_number, vehicle_type, vehicle_model,
        driver_phone, family_phone, blood_group, allergies, medical_notes, vault_pin_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      vehicleUuid,
      req.user.user_id,
      plateNumber,
      vehicleType,
      vehicleModel,
      driverPhone,
      familyPhone,
      bloodGroup,
      allergies,
      medicalNotes,
      vaultPinHash
    );

    const created = db
      .prepare(
        `SELECT v.*, 0 AS vault_count, 0 AS active_alert_count, 0 AS scan_count
         FROM Vehicles v WHERE v.vehicle_uuid = ?`
      )
      .get(vehicleUuid);

    return res.status(201).json({ vehicle: serializeVehicle(created) });
  } catch (err) {
    console.error('[Create Vehicle]', err);
    return res.status(500).json({ error: 'Failed to register vehicle.' });
  }
});

router.patch('/:vehicle_uuid', async (req, res) => {
  try {
    const existing = db
      .prepare('SELECT * FROM Vehicles WHERE vehicle_uuid = ? AND user_id = ?')
      .get(req.params.vehicle_uuid, req.user.user_id);

    if (!existing) {
      return res.status(404).json({ error: 'Vehicle not found.' });
    }

    const updates = [];
    const params = [];

    if (typeof req.body.is_active === 'boolean') {
      updates.push('is_active = ?');
      params.push(req.body.is_active ? 1 : 0);
    }
    if (typeof req.body.hide_number === 'boolean') {
      updates.push('hide_number = ?');
      params.push(req.body.hide_number ? 1 : 0);
    }
    if (typeof req.body.is_stolen === 'boolean') {
      updates.push('is_stolen = ?');
      params.push(req.body.is_stolen ? 1 : 0);
    }
    if (typeof req.body.plate_number === 'string') {
      const plate = req.body.plate_number.trim().toUpperCase();
      if (plate.length < 4 || plate.length > 20) {
        return res.status(400).json({ error: 'Registration plate must be 4-20 characters.' });
      }
      updates.push('plate_number = ?');
      params.push(plate);
    }
    if (typeof req.body.vehicle_type === 'string') {
      const vt = req.body.vehicle_type.trim();
      if (!VALID_TYPES.has(vt)) {
        return res.status(400).json({ error: 'Invalid vehicle type.' });
      }
      updates.push('vehicle_type = ?');
      params.push(vt);
    }
    if (typeof req.body.vehicle_model === 'string') {
      const vm = req.body.vehicle_model.trim();
      if (vm.length < 2 || vm.length > 80) {
        return res.status(400).json({ error: 'Vehicle model must be 2-80 characters.' });
      }
      updates.push('vehicle_model = ?');
      params.push(vm);
    }
    if (typeof req.body.driver_phone === 'string') {
      const dp = sanitizePhone(req.body.driver_phone);
      if (dp.replace(/\D/g, '').length < 8) {
        return res.status(400).json({ error: 'Invalid driver phone number.' });
      }
      updates.push('driver_phone = ?');
      params.push(dp);
    }
    if (typeof req.body.family_phone === 'string') {
      const fp = sanitizePhone(req.body.family_phone);
      if (fp.replace(/\D/g, '').length < 8) {
        return res.status(400).json({ error: 'Invalid family emergency phone number.' });
      }
      updates.push('family_phone = ?');
      params.push(fp);
    }
    if (typeof req.body.blood_group === 'string') {
      const bg = req.body.blood_group.trim().toUpperCase();
      if (!VALID_BLOOD_GROUPS.has(bg)) {
        return res.status(400).json({ error: 'Invalid blood group.' });
      }
      updates.push('blood_group = ?');
      params.push(bg);
    }
    if (typeof req.body.allergies === 'string') {
      updates.push('allergies = ?');
      params.push(req.body.allergies.trim());
    }
    if (typeof req.body.medical_notes === 'string') {
      updates.push('medical_notes = ?');
      params.push(req.body.medical_notes.trim());
    }
    if (typeof req.body.vault_pin === 'string' && req.body.vault_pin.trim() !== '') {
      const pin = req.body.vault_pin.trim();
      if (!/^\d{4}$/.test(pin)) {
        return res.status(400).json({ error: 'Vault PIN must be exactly 4 digits.' });
      }
      const hash = await bcrypt.hash(pin, 10);
      updates.push('vault_pin_hash = ?');
      params.push(hash);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid fields provided for update.' });
    }

    params.push(req.params.vehicle_uuid, req.user.user_id);
    db.prepare(`UPDATE Vehicles SET ${updates.join(', ')} WHERE vehicle_uuid = ? AND user_id = ?`).run(...params);

    const updated = db
      .prepare(
        `SELECT v.*,
          (SELECT COUNT(*) FROM Vault_Documents vd WHERE vd.vehicle_uuid = v.vehicle_uuid) AS vault_count,
          (SELECT COUNT(*) FROM Alert_Messages am WHERE am.vehicle_uuid = v.vehicle_uuid AND datetime(am.expires_at) > datetime('now')) AS active_alert_count,
          (SELECT COUNT(*) FROM Scan_Logs sl WHERE sl.vehicle_uuid = v.vehicle_uuid) AS scan_count
         FROM Vehicles v WHERE v.vehicle_uuid = ?`
      )
      .get(req.params.vehicle_uuid);

    const serialized = serializeVehicle(updated);
    broadcastVehicleEvent(req.params.vehicle_uuid, 'status', {
      is_active: serialized.is_active,
      is_stolen: serialized.is_stolen,
      hide_number: serialized.hide_number
    });

    return res.status(200).json({ vehicle: serialized });
  } catch (err) {
    console.error('[Update Vehicle]', err);
    return res.status(500).json({ error: 'Failed to update vehicle.' });
  }
});

router.delete('/:vehicle_uuid', (req, res) => {
  const existing = db
    .prepare('SELECT vehicle_uuid FROM Vehicles WHERE vehicle_uuid = ? AND user_id = ?')
    .get(req.params.vehicle_uuid, req.user.user_id);

  if (!existing) {
    return res.status(404).json({ error: 'Vehicle not found.' });
  }

  const alerts = db
    .prepare('SELECT photo_path, voice_path FROM Alert_Messages WHERE vehicle_uuid = ?')
    .all(existing.vehicle_uuid);
  for (const a of alerts) {
    safeUnlinkUpload(a.photo_path);
    safeUnlinkUpload(a.voice_path);
  }

  const docs = db
    .prepare('SELECT file_path FROM Vault_Documents WHERE vehicle_uuid = ?')
    .all(existing.vehicle_uuid);
  for (const d of docs) {
    safeUnlinkUpload(d.file_path);
  }

  db.prepare('DELETE FROM Vehicles WHERE vehicle_uuid = ? AND user_id = ?').run(
    existing.vehicle_uuid,
    req.user.user_id
  );

  return res.status(200).json({ ok: true });
});

router.get('/:vehicle_uuid/qr', async (req, res) => {
  try {
    const vehicle = db
      .prepare('SELECT vehicle_uuid, plate_number, vehicle_model FROM Vehicles WHERE vehicle_uuid = ? AND user_id = ?')
      .get(req.params.vehicle_uuid, req.user.user_id);

    if (!vehicle) {
      return res.status(404).json({ error: 'Vehicle not found.' });
    }

    const scanUrl = `${getBaseUrl(req)}/v/${vehicle.vehicle_uuid}`;
    const format = req.query.format;

    if (format === 'png') {
      const buffer = await QRCode.toBuffer(scanUrl, {
        type: 'png',
        width: 900,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: '#1E1E1C', light: '#F4EFE6' }
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename="${vehicle.vehicle_uuid}-QR.png"`);
      return res.send(buffer);
    }

    if (format === 'svg') {
      const svg = await QRCode.toString(scanUrl, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: '#1E1E1C', light: '#F4EFE6' }
      });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Content-Disposition', `attachment; filename="${vehicle.vehicle_uuid}-QR.svg"`);
      return res.send(svg);
    }

    const dataUrl = await QRCode.toDataURL(scanUrl, {
      width: 600,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#1E1E1C', light: '#FFFFFF' }
    });
    const svg = await QRCode.toString(scanUrl, {
      type: 'svg',
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#1E1E1C', light: '#FFFFFF' }
    });

    return res.status(200).json({
      vehicle_uuid: vehicle.vehicle_uuid,
      scan_url: scanUrl,
      data_url: dataUrl,
      svg
    });
  } catch (err) {
    console.error('[QR Generate]', err);
    return res.status(500).json({ error: 'Unable to generate QR code.' });
  }
});

module.exports = router;
