const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const bcrypt = require('bcrypt');
const multer = require('multer');
const { db, UPLOADS_ROOT, safeUnlinkUpload } = require('../db/database');
const { requireAuth, optionalAuth } = require('../middleware/auth');

const router = express.Router();
const VALID_DOC_TYPES = new Set(['RC', 'Insurance', 'PUC']);
const VAULT_COOKIE_TTL_MS = 15 * 60 * 1000;

function getVaultSecret() {
  const secretFile = path.join(__dirname, '..', 'db', '.session-secret');
  if (fs.existsSync(secretFile)) {
    return fs.readFileSync(secretFile, 'utf8').trim() + '_vault';
  }
  return (process.env.SESSION_SECRET || 'smart-vehicle-qr-vault-key') + '_vault';
}

function signVaultToken(vehicleUuid) {
  const payload = Buffer.from(
    JSON.stringify({ v: vehicleUuid, exp: Date.now() + VAULT_COOKIE_TTL_MS }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getVaultSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyVaultToken(token, vehicleUuid) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expected = crypto.createHmac('sha256', getVaultSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed.v === vehicleUuid && typeof parsed.exp === 'number' && Date.now() <= parsed.exp;
  } catch {
    return false;
  }
}

function vaultCookieName(vehicleUuid) {
  return `svqr_vault_${vehicleUuid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

function isVaultAuthorized(req, vehicle) {
  if (req.user && req.user.user_id === vehicle.user_id) {
    return true;
  }
  const cookieVal = req.cookies && req.cookies[vaultCookieName(vehicle.vehicle_uuid)];
  return verifyVaultToken(cookieVal, vehicle.vehicle_uuid);
}

const vaultStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const dir = path.join(UPLOADS_ROOT, 'vault', req.params.vehicle_uuid.replace(/[^a-zA-Z0-9_-]/g, ''));
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
    const safeExt = /\.(png|jpe?g|webp|pdf)$/.test(ext) ? ext : '.bin';
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${safeExt}`);
  }
});

const uploadVaultDoc = multer({
  storage: vaultStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    return cb(new Error('Only JPG, PNG, WEBP, or PDF files are permitted in the Digital Glovebox.'));
  }
});

// --- Owner Authenticated Glovebox Management ---

router.get('/owner/:vehicle_uuid', requireAuth, (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid, vault_pin_hash FROM Vehicles WHERE vehicle_uuid = ? AND user_id = ?')
    .get(req.params.vehicle_uuid, req.user.user_id);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found.' });
  }

  const docs = db
    .prepare(
      `SELECT doc_id, vehicle_uuid, doc_type, original_name, mime_type, uploaded_at
       FROM Vault_Documents
       WHERE vehicle_uuid = ?
       ORDER BY uploaded_at DESC`
    )
    .all(vehicle.vehicle_uuid);

  return res.status(200).json({
    has_vault_pin: Boolean(vehicle.vault_pin_hash),
    documents: docs
  });
});

router.post('/owner/:vehicle_uuid', requireAuth, (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid FROM Vehicles WHERE vehicle_uuid = ? AND user_id = ?')
    .get(req.params.vehicle_uuid, req.user.user_id);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found.' });
  }

  uploadVaultDoc.single('document')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Upload failed.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Select a document file (JPG, PNG, WEBP, or PDF).' });
    }

    const docType = typeof req.body.doc_type === 'string' ? req.body.doc_type.trim() : '';
    if (!VALID_DOC_TYPES.has(docType)) {
      safeUnlinkUpload(req.file.path);
      return res.status(400).json({ error: 'Document type must be RC, Insurance, or PUC.' });
    }

    const relPath = path.relative(path.resolve(__dirname, '..'), req.file.path).replace(/\\/g, '/');

    // Keep one latest document per doc_type per vehicle for crisp roadside display
    const previous = db
      .prepare('SELECT doc_id, file_path FROM Vault_Documents WHERE vehicle_uuid = ? AND doc_type = ?')
      .all(vehicle.vehicle_uuid, docType);

    for (const oldDoc of previous) {
      safeUnlinkUpload(oldDoc.file_path);
      db.prepare('DELETE FROM Vault_Documents WHERE doc_id = ?').run(oldDoc.doc_id);
    }

    const info = db
      .prepare(
        `INSERT INTO Vault_Documents (vehicle_uuid, doc_type, file_path, original_name, mime_type)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(vehicle.vehicle_uuid, docType, relPath, req.file.originalname, req.file.mimetype);

    const created = db
      .prepare(
        `SELECT doc_id, vehicle_uuid, doc_type, original_name, mime_type, uploaded_at
         FROM Vault_Documents WHERE doc_id = ?`
      )
      .get(info.lastInsertRowid);

    return res.status(201).json({ document: created });
  });
});

router.delete('/owner/:vehicle_uuid/:doc_id', requireAuth, (req, res) => {
  const doc = db
    .prepare(
      `SELECT vd.doc_id, vd.file_path
       FROM Vault_Documents vd
       INNER JOIN Vehicles v ON v.vehicle_uuid = vd.vehicle_uuid
       WHERE vd.doc_id = ? AND vd.vehicle_uuid = ? AND v.user_id = ?`
    )
    .get(req.params.doc_id, req.params.vehicle_uuid, req.user.user_id);

  if (!doc) {
    return res.status(404).json({ error: 'Document not found.' });
  }

  safeUnlinkUpload(doc.file_path);
  db.prepare('DELETE FROM Vault_Documents WHERE doc_id = ?').run(doc.doc_id);
  return res.status(200).json({ ok: true });
});

// --- Public PIN-Locked Digital Glovebox ---

router.get('/public/:vehicle_uuid/status', optionalAuth, (req, res) => {
  const vehicle = db
    .prepare(
      `SELECT vehicle_uuid, user_id, plate_number, vehicle_type, vehicle_model, vault_pin_hash
       FROM Vehicles WHERE vehicle_uuid = ?`
    )
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle record not found.' });
  }

  const unlocked = isVaultAuthorized(req, vehicle);
  return res.status(200).json({
    vehicle_uuid: vehicle.vehicle_uuid,
    plate_number: vehicle.plate_number,
    vehicle_type: vehicle.vehicle_type,
    vehicle_model: vehicle.vehicle_model,
    has_pin: Boolean(vehicle.vault_pin_hash),
    unlocked
  });
});

router.post('/public/:vehicle_uuid/unlock', async (req, res) => {
  try {
    const vehicle = db
      .prepare(
        `SELECT vehicle_uuid, plate_number, vehicle_type, vehicle_model, vault_pin_hash
         FROM Vehicles WHERE vehicle_uuid = ?`
      )
      .get(req.params.vehicle_uuid);

    if (!vehicle) {
      return res.status(404).json({ error: 'Vehicle record not found.' });
    }
    if (!vehicle.vault_pin_hash) {
      return res.status(400).json({ error: 'Owner has not configured a 4-digit Vault PIN for this vehicle.' });
    }

    const pin = typeof req.body.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{4}$/.test(pin)) {
      return res.status(400).json({ error: 'Enter a 4-digit numeric PIN.' });
    }

    const valid = await bcrypt.compare(pin, vehicle.vault_pin_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Incorrect 4-digit Vault PIN.' });
    }

    res.cookie(vaultCookieName(vehicle.vehicle_uuid), signVaultToken(vehicle.vehicle_uuid), {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: VAULT_COOKIE_TTL_MS,
      path: '/'
    });

    const documents = db
      .prepare(
        `SELECT doc_id, vehicle_uuid, doc_type, original_name, mime_type, uploaded_at
         FROM Vault_Documents
         WHERE vehicle_uuid = ?
         ORDER BY CASE doc_type WHEN 'RC' THEN 1 WHEN 'Insurance' THEN 2 ELSE 3 END, uploaded_at DESC`
      )
      .all(vehicle.vehicle_uuid);

    return res.status(200).json({ unlocked: true, documents });
  } catch (err) {
    console.error('[Vault Unlock]', err);
    return res.status(500).json({ error: 'Vault verification failed.' });
  }
});

router.post('/public/:vehicle_uuid/lock', (req, res) => {
  res.clearCookie(vaultCookieName(req.params.vehicle_uuid), { path: '/' });
  return res.status(200).json({ ok: true });
});

router.get('/public/:vehicle_uuid/documents', optionalAuth, (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid, user_id FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle record not found.' });
  }
  if (!isVaultAuthorized(req, vehicle)) {
    return res.status(401).json({ error: 'Vault is locked. Enter the 4-digit PIN.' });
  }

  const documents = db
    .prepare(
      `SELECT doc_id, vehicle_uuid, doc_type, original_name, mime_type, uploaded_at
       FROM Vault_Documents
       WHERE vehicle_uuid = ?
       ORDER BY CASE doc_type WHEN 'RC' THEN 1 WHEN 'Insurance' THEN 2 ELSE 3 END, uploaded_at DESC`
    )
    .all(vehicle.vehicle_uuid);

  return res.status(200).json({ documents });
});

router.get('/public/:vehicle_uuid/file/:doc_id', optionalAuth, (req, res) => {
  const vehicle = db
    .prepare('SELECT vehicle_uuid, user_id FROM Vehicles WHERE vehicle_uuid = ?')
    .get(req.params.vehicle_uuid);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found.' });
  }
  if (!isVaultAuthorized(req, vehicle)) {
    return res.status(401).json({ error: 'Vault locked. PIN required.' });
  }

  const doc = db
    .prepare('SELECT * FROM Vault_Documents WHERE doc_id = ? AND vehicle_uuid = ?')
    .get(req.params.doc_id, vehicle.vehicle_uuid);

  if (!doc) {
    return res.status(404).json({ error: 'Document not found.' });
  }

  const absPath = path.resolve(__dirname, '..', doc.file_path);
  if (!absPath.startsWith(UPLOADS_ROOT) || !fs.existsSync(absPath)) {
    return res.status(404).json({ error: 'Stored file missing on disk.' });
  }

  if (doc.mime_type) {
    res.setHeader('Content-Type', doc.mime_type);
  }
  return res.sendFile(absPath);
});

module.exports = router;
