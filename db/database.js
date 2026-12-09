const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'smart_vehicle_qr.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');
const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');

// Ensure upload directories exist
for (const sub of ['alerts/photos', 'alerts/voice', 'vault']) {
  fs.mkdirSync(path.join(UPLOADS_ROOT, sub), { recursive: true });
}

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
db.exec(schemaSql);
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    keys_json TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES Users(user_id) ON DELETE CASCADE
  )
`);

/**
 * Safely deletes a stored upload file if it resides within UPLOADS_ROOT.
 * @param {string | null} relativeOrAbsPath
 */
function safeUnlinkUpload(relativeOrAbsPath) {
  if (!relativeOrAbsPath) return;
  try {
    const projectRoot = path.resolve(__dirname, '..');
    const isUrlStyleRel =
      relativeOrAbsPath.startsWith('/') && !path.normalize(relativeOrAbsPath).startsWith(UPLOADS_ROOT);
    const candidate = isUrlStyleRel
      ? path.resolve(projectRoot, relativeOrAbsPath.replace(/^\/+/, ''))
      : path.isAbsolute(relativeOrAbsPath)
      ? path.resolve(relativeOrAbsPath)
      : path.resolve(projectRoot, relativeOrAbsPath);

    if (!candidate.startsWith(UPLOADS_ROOT)) return;
    if (fs.existsSync(candidate)) {
      fs.unlinkSync(candidate);
    }
  } catch (err) {
    console.error('[Cleanup] Failed to remove expired file:', relativeOrAbsPath, err.message);
  }
}

/**
 * Purges expired Alert_Messages (older than 24h) and their temporary photo/voice files.
 * @returns {{ deletedRows: number, deletedFiles: number }}
 */
function cleanupExpiredAlerts() {
  const expired = db
    .prepare(
      `SELECT alert_id, photo_path, voice_path
       FROM Alert_Messages
       WHERE datetime(expires_at) <= datetime('now')`
    )
    .all();

  if (expired.length === 0) {
    return { deletedRows: 0, deletedFiles: 0 };
  }

  let deletedFiles = 0;
  for (const row of expired) {
    if (row.photo_path) {
      safeUnlinkUpload(row.photo_path);
      deletedFiles += 1;
    }
    if (row.voice_path) {
      safeUnlinkUpload(row.voice_path);
      deletedFiles += 1;
    }
  }

  const deleteStmt = db.prepare(`DELETE FROM Alert_Messages WHERE alert_id = ?`);
  const deleteAll = db.transaction((rows) => {
    for (const r of rows) {
      deleteStmt.run(r.alert_id);
    }
  });
  deleteAll(expired);

  console.log(`[Cleanup] Purged ${expired.length} expired alert(s) and ${deletedFiles} temp media file(s).`);
  return { deletedRows: expired.length, deletedFiles };
}

/**
 * Starts the startup + periodic (15-minute) alert expiration cleanup job.
 */
function startCleanupScheduler() {
  cleanupExpiredAlerts();
  const timer = setInterval(cleanupExpiredAlerts, 15 * 60 * 1000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

module.exports = {
  db,
  UPLOADS_ROOT,
  safeUnlinkUpload,
  cleanupExpiredAlerts,
  startCleanupScheduler
};
