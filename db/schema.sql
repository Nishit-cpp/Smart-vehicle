PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS Users (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  keys_json TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES Users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS Vehicles (
  vehicle_uuid TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  plate_number TEXT NOT NULL,
  vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('Car', 'Bike', 'Scooter')),
  vehicle_model TEXT NOT NULL,
  driver_phone TEXT NOT NULL,
  family_phone TEXT NOT NULL,
  blood_group TEXT DEFAULT '',
  allergies TEXT DEFAULT '',
  medical_notes TEXT DEFAULT '',
  is_stolen INTEGER NOT NULL DEFAULT 0 CHECK (is_stolen IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  hide_number INTEGER NOT NULL DEFAULT 0 CHECK (hide_number IN (0, 1)),
  vault_pin_hash TEXT DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES Users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS Alert_Messages (
  alert_id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_uuid TEXT NOT NULL,
  issue_tag TEXT NOT NULL,
  message_text TEXT DEFAULT '',
  photo_path TEXT DEFAULT NULL,
  voice_path TEXT DEFAULT NULL,
  gps_coordinates TEXT DEFAULT NULL,
  eta_minutes INTEGER DEFAULT NULL,
  owner_eta_until DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT (datetime('now')),
  expires_at DATETIME NOT NULL DEFAULT (datetime('now', '+24 hours')),
  FOREIGN KEY (vehicle_uuid) REFERENCES Vehicles(vehicle_uuid) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS Vault_Documents (
  doc_id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_uuid TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('RC', 'Insurance', 'PUC')),
  file_path TEXT NOT NULL,
  original_name TEXT DEFAULT '',
  mime_type TEXT DEFAULT '',
  uploaded_at DATETIME NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (vehicle_uuid) REFERENCES Vehicles(vehicle_uuid) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS Scan_Logs (
  log_id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_uuid TEXT NOT NULL,
  scan_timestamp DATETIME NOT NULL DEFAULT (datetime('now')),
  alert_type TEXT NOT NULL CHECK (alert_type IN ('Scan', 'Parking', 'Voice', 'Photo', 'Accident', 'Helpline', 'StolenAlert')),
  gps_coordinates TEXT DEFAULT NULL,
  FOREIGN KEY (vehicle_uuid) REFERENCES Vehicles(vehicle_uuid) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_vehicles_user ON Vehicles(user_id);
CREATE INDEX IF NOT EXISTS idx_alerts_vehicle ON Alert_Messages(vehicle_uuid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_expires ON Alert_Messages(expires_at);
CREATE INDEX IF NOT EXISTS idx_vault_vehicle ON Vault_Documents(vehicle_uuid);
CREATE INDEX IF NOT EXISTS idx_logs_vehicle ON Scan_Logs(vehicle_uuid, scan_timestamp DESC);
