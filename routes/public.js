const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');
const { db, UPLOADS_ROOT, safeUnlinkUpload } = require('../db/database');
const { addSubscriber, broadcastVehicleEvent } = require('../utils/etaBroadcaster');
const { sendPushToUser } = require('../utils/pushNotifier');

const router = express.Router();

const VALID_ALERT_TYPES = new Set([
  'Scan',
  'Parking',
  'Voice',
  'Photo',
  'Accident',
  'Helpline',
  'StolenAlert'
]);

const alertMediaStorage = multer.diskStorage({
  destination: (_req, file, cb) => {
    const sub = file.fieldname === 'voice' ? 'alerts/voice' : 'alerts/photos';
    const dir = path.join(UPLOADS_ROOT, sub);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    let ext = path.extname(file.originalname || '').toLowerCase();
    if (!ext) {
      if (file.fieldname === 'voice') ext = '.webm';
      else ext = '.jpg';
    }
    cb(null, `${Date.now()}-${crypto.randomBytes(5).toString('hex')}${ext}`);
  }
});

const uploadAlertMedia = multer({
  storage: alertMediaStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'photo' && file.mimetype.startsWith('image/')) {
      return cb(null, true);
    }
    if (
      file.fieldname === 'voice' &&
      (file.mimetype.startsWith('audio/') || file.mimetype === 'video/webm' || file.mimetype === 'application/ogg')
    ) {
      return cb(null, true);
    }
    return cb(new Error('Unsupported media attachment format.'));
  }
});

function maskPhone(phone) {
  if (!phone) return 'HIDDEN';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `•••• ••• ${digits.slice(-4)}`;
}

function getLatestActiveEta(vehicleUuid) {
  const row = db
    .prepare(
      `SELECT alert_id, eta_minutes, owner_eta_until
       FROM Alert_Messages
       WHERE vehicle_uuid = ?
         AND owner_eta_until IS NOT NULL
         AND datetime(expires_at) > datetime('now')
       ORDER BY owner_eta_until DESC
       LIMIT 1`
    )
    .get(vehicleUuid);

  if (!row || !row.owner_eta_until) {
    return { active: false, eta_minutes: null, owner_eta_until: null };
  }

  const expiresMs = Date.parse(row.owner_eta_until);
  if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) {
    return { active: false, eta_minutes: null, owner_eta_until: null };
  }

  return {
    active: true,
    alert_id: row.alert_id,
    eta_minutes: row.eta_minutes,
    owner_eta_until: row.owner_eta_until
  };
}

function buildPreFilledText(plate, issueTag, gps) {
  const tag = issueTag || 'Urgent attention needed near your vehicle.';
  let msg = `VEHICLE ALERT [${plate}]: ${tag}`;
  if (gps) {
    msg += ` Location: https://maps.google.com/?q=${encodeURIComponent(gps)}`;
  }
  return msg;
}

function digitsOnlyForWa(phone) {
  return (phone || '').replace(/\D/g, '');
}

router.get('/:vehicle_uuid', (req, res) => {
  const vehicle = db
    .prepare('SELECT * FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle QR tag not found.' });
  }

  if (req.query.log === '1') {
    const gps = typeof req.query.gps === 'string' ? req.query.gps.trim().slice(0, 64) : null;
    db.prepare(
      `INSERT INTO Scan_Logs (vehicle_uuid, alert_type, gps_coordinates) VALUES (?, 'Scan', ?)`
    ).run(vehicle.vehicle_uuid, gps || null);
  }

  const eta = getLatestActiveEta(vehicle.vehicle_uuid);
  const hideNum = Boolean(vehicle.hide_number);

  return res.status(200).json({
    vehicle: {
      vehicle_uuid: vehicle.vehicle_uuid,
      plate_number: vehicle.plate_number,
      vehicle_type: vehicle.vehicle_type,
      vehicle_model: vehicle.vehicle_model,
      is_stolen: Boolean(vehicle.is_stolen),
      is_active: Boolean(vehicle.is_active),
      hide_number: hideNum,
      driver_phone_display: hideNum ? maskPhone(vehicle.driver_phone) : vehicle.driver_phone,
      // Expose the driver's raw phone only when Privacy Shield is off.
      driver_phone: hideNum ? null : vehicle.driver_phone,
      family_phone: vehicle.family_phone,
      blood_group: vehicle.blood_group || 'Not Specified',
      allergies: vehicle.allergies || 'None reported',
      medical_notes: vehicle.medical_notes || 'No special medical notes recorded.'
    },
    eta,
    server_now: new Date().toISOString()
  });
});

// Direct-contact redirects are available only when Privacy Shield is disabled.
router.get('/:vehicle_uuid/dial', (req, res) => {
  const vehicle = db
    .prepare('SELECT * FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).send('Vehicle not found');
  }

  if (Boolean(vehicle.hide_number)) {
    return res.status(403).send('Privacy Shield is enabled. Direct contact is unavailable.');
  }

  const mode = typeof req.query.mode === 'string' ? req.query.mode : 'tel';
  const target = req.query.target === 'family' ? 'family' : 'driver';
  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().slice(0, 200) : '';
  const gps = typeof req.query.gps === 'string' ? req.query.gps.trim().slice(0, 64) : '';

  const phone = target === 'family' ? vehicle.family_phone : vehicle.driver_phone;
  if (!phone) {
    return res.status(400).send('Contact number unavailable');
  }

  if (target === 'driver' && !vehicle.is_active && !vehicle.is_stolen) {
    return res.status(403).send('Parking alerts are currently paused by the owner.');
  }

  const logType = target === 'family' ? 'Accident' : vehicle.is_stolen ? 'StolenAlert' : 'Parking';
  db.prepare(
    `INSERT INTO Scan_Logs (vehicle_uuid, alert_type, gps_coordinates) VALUES (?, ?, ?)`
  ).run(vehicle.vehicle_uuid, logType, gps || null);

  const text =
    target === 'family'
      ? `EMERGENCY / ACCIDENT ALERT for ${vehicle.plate_number} (${vehicle.vehicle_model}). ${
          tag || 'Bystander triggered an emergency notification.'
        }${gps ? ` Live GPS: https://maps.google.com/?q=${gps}` : ''}`
      : buildPreFilledText(vehicle.plate_number, tag, gps);

  if (mode === 'wa') {
    const waDigits = digitsOnlyForWa(phone);
    return res.redirect(`https://wa.me/${waDigits}?text=${encodeURIComponent(text)}`);
  }
  if (mode === 'sms') {
    return res.redirect(`sms:${phone}?body=${encodeURIComponent(text)}`);
  }
  return res.redirect(`tel:${phone}`);
});

router.get('/:vehicle_uuid/eta', (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid, is_active, is_stolen FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found.' });
  }

  const eta = getLatestActiveEta(vehicle.vehicle_uuid);
  return res.status(200).json({
    ...eta,
    is_active: Boolean(vehicle.is_active),
    is_stolen: Boolean(vehicle.is_stolen),
    server_now: new Date().toISOString()
  });
});

router.get('/:vehicle_uuid/eta-stream', (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid, is_active, is_stolen, hide_number FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).end();
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const eta = getLatestActiveEta(vehicle.vehicle_uuid);
  res.write(
    `event: init\ndata: ${JSON.stringify({
      ...eta,
      is_active: Boolean(vehicle.is_active),
      is_stolen: Boolean(vehicle.is_stolen),
      server_now: new Date().toISOString()
    })}\n\n`
  );

  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 25000);

  addSubscriber(vehicle.vehicle_uuid, res);
  req.on('close', () => clearInterval(heartbeat));
});

router.post('/:vehicle_uuid/alerts', (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid, user_id, plate_number, is_active, is_stolen FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found.' });
  }

  uploadAlertMedia.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'voice', maxCount: 1 }
  ])(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Invalid media upload.' });
    }

    const photoFile = req.files && req.files.photo && req.files.photo[0];
    const voiceFile = req.files && req.files.voice && req.files.voice[0];

    const issueTag =
      typeof req.body.issue_tag === 'string' && req.body.issue_tag.trim()
        ? req.body.issue_tag.trim().slice(0, 160)
        : 'Bystander Dispatch Alert';
    const messageText =
      typeof req.body.message_text === 'string' ? req.body.message_text.trim().slice(0, 600) : '';
    const gps =
      typeof req.body.gps_coordinates === 'string' && req.body.gps_coordinates.trim()
        ? req.body.gps_coordinates.trim().slice(0, 64)
        : null;

    if (!vehicle.is_active && !vehicle.is_stolen && !issueTag.toLowerCase().includes('stolen')) {
      if (photoFile) safeUnlinkUpload(photoFile.path);
      if (voiceFile) safeUnlinkUpload(voiceFile.path);
      return res.status(403).json({
        error: 'Parking alerts are currently paused by the owner. Use Emergency/ICE if urgent.'
      });
    }

    if (!issueTag && !messageText && !photoFile && !voiceFile) {
      return res.status(400).json({ error: 'Provide an issue tag, text note, photo, or voice drop.' });
    }

    const rootDir = path.resolve(__dirname, '..');
    const photoRel = photoFile ? '/' + path.relative(rootDir, photoFile.path).replace(/\\/g, '/') : null;
    const voiceRel = voiceFile ? '/' + path.relative(rootDir, voiceFile.path).replace(/\\/g, '/') : null;

    const info = db
      .prepare(
        `INSERT INTO Alert_Messages (
          vehicle_uuid, issue_tag, message_text, photo_path, voice_path, gps_coordinates, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+24 hours'))`
      )
      .run(vehicle.vehicle_uuid, issueTag, messageText, photoRel, voiceRel, gps);

    let logType = 'Parking';
    if (voiceRel) logType = 'Voice';
    else if (photoRel) logType = 'Photo';
    if (issueTag.toLowerCase().includes('stolen') || vehicle.is_stolen) logType = 'StolenAlert';

    db.prepare(
      `INSERT INTO Scan_Logs (vehicle_uuid, alert_type, gps_coordinates) VALUES (?, ?, ?)`
    ).run(vehicle.vehicle_uuid, logType, gps);

    const created = db
      .prepare('SELECT * FROM Alert_Messages WHERE alert_id = ?')
      .get(info.lastInsertRowid);

    broadcastVehicleEvent(vehicle.vehicle_uuid, 'new_alert', { alert_id: created.alert_id });
    sendPushToUser(vehicle.user_id, {
      title: `Vehicle alert - ${vehicle.plate_number}`,
      plate: vehicle.plate_number,
      body: [created.issue_tag, created.message_text].filter(Boolean).join(': '),
      tag: `svqr-alert-${created.alert_id}`,
      alert_id: created.alert_id
    });

    return res.status(201).json({ alert: created });
  });
});

router.post('/:vehicle_uuid/log', (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found.' });
  }

  const alertType = typeof req.body.alert_type === 'string' ? req.body.alert_type.trim() : 'Scan';
  const safeType = VALID_ALERT_TYPES.has(alertType) ? alertType : 'Scan';
  const gps =
    typeof req.body.gps_coordinates === 'string' && req.body.gps_coordinates.trim()
      ? req.body.gps_coordinates.trim().slice(0, 64)
      : null;

  const info = db
    .prepare('INSERT INTO Scan_Logs (vehicle_uuid, alert_type, gps_coordinates) VALUES (?, ?, ?)')
    .run(vehicle.vehicle_uuid, safeType, gps);

  return res.status(201).json({ log_id: info.lastInsertRowid });
});

router.get('/print/:vehicle_uuid', async (req, res) => {
  try {
    const vehicle = db
      .prepare('SELECT vehicle_uuid, plate_number, vehicle_type, vehicle_model FROM Vehicles WHERE vehicle_uuid = ?')
      .get(req.params.vehicle_uuid);

    if (!vehicle) {
      return res.status(404).json({ error: 'Vehicle not found.' });
    }

    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const scanUrl = `${proto}://${req.get('host')}/v/${vehicle.vehicle_uuid}`;
    const svg = await QRCode.toString(scanUrl, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'H',
      color: { dark: '#1E1E1C', light: '#FFFFFF' }
    });

    return res.status(200).json({
      vehicle,
      scan_url: scanUrl,
      qr_svg: svg
    });
  } catch (err) {
    console.error('[Print Data]', err);
    return res.status(500).json({ error: 'Failed to prepare print sticker.' });
  }
});

module.exports = router;
