const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const { db, UPLOADS_ROOT } = require('./database');

async function seed() {
  console.log('[Seed] Initializing Smart Vehicle QR v4.0 demo dataset...');

  const demoEmail = 'demo@retroqr.io';
  const passwordHash = await bcrypt.hash('demo1234', 10);
  const pinHash = await bcrypt.hash('1234', 10);

  // Upsert demo user
  let user = db.prepare('SELECT user_id FROM Users WHERE email = ?').get(demoEmail);
  if (!user) {
    const res = db
      .prepare('INSERT INTO Users (full_name, email, password_hash) VALUES (?, ?, ?)')
      .run('Vikramaditya Rao', demoEmail, passwordHash);
    user = { user_id: res.lastInsertRowid };
  } else {
    db.prepare('UPDATE Users SET password_hash = ? WHERE user_id = ?').run(passwordHash, user.user_id);
  }

  const vehicles = [
    {
      vehicle_uuid: 'VEH-8492',
      plate_number: 'MH12AB8492',
      vehicle_type: 'Car',
      vehicle_model: 'Honda City ZX (Silver)',
      driver_phone: '+919820112233',
      family_phone: '+919820998877',
      blood_group: 'O+',
      allergies: 'Penicillin',
      medical_notes: 'Mild asthma; carries inhaler in center console.',
      is_stolen: 0,
      is_active: 1,
      hide_number: 1,
      vault_pin_hash: pinHash
    },
    {
      vehicle_uuid: 'VEH-3107',
      plate_number: 'KA03MN3107',
      vehicle_type: 'Bike',
      vehicle_model: 'Royal Enfield Classic 350',
      driver_phone: '+919845054321',
      family_phone: '+919845099911',
      blood_group: 'B+',
      allergies: 'Sulfa drugs',
      medical_notes: 'Type-1 diabetic; emergency glucose tabs in tank pouch.',
      is_stolen: 0,
      is_active: 1,
      hide_number: 0,
      vault_pin_hash: pinHash
    },
    {
      vehicle_uuid: 'VEH-9054',
      plate_number: 'DL08SC9054',
      vehicle_type: 'Scooter',
      vehicle_model: 'Honda Activa 6G (Matte Grey)',
      driver_phone: '+919811223344',
      family_phone: '+919811556677',
      blood_group: 'AB+',
      allergies: 'None',
      medical_notes: 'No chronic conditions reported.',
      is_stolen: 1,
      is_active: 1,
      hide_number: 1,
      vault_pin_hash: null
    }
  ];

  const upsertVehicle = db.prepare(
    `INSERT INTO Vehicles (
      vehicle_uuid, user_id, plate_number, vehicle_type, vehicle_model,
      driver_phone, family_phone, blood_group, allergies, medical_notes,
      is_stolen, is_active, hide_number, vault_pin_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(vehicle_uuid) DO UPDATE SET
      user_id = excluded.user_id,
      plate_number = excluded.plate_number,
      vehicle_type = excluded.vehicle_type,
      vehicle_model = excluded.vehicle_model,
      driver_phone = excluded.driver_phone,
      family_phone = excluded.family_phone,
      blood_group = excluded.blood_group,
      allergies = excluded.allergies,
      medical_notes = excluded.medical_notes,
      is_stolen = excluded.is_stolen,
      is_active = excluded.is_active,
      hide_number = excluded.hide_number,
      vault_pin_hash = excluded.vault_pin_hash`
  );

  for (const v of vehicles) {
    upsertVehicle.run(
      v.vehicle_uuid,
      user.user_id,
      v.plate_number,
      v.vehicle_type,
      v.vehicle_model,
      v.driver_phone,
      v.family_phone,
      v.blood_group,
      v.allergies,
      v.medical_notes,
      v.is_stolen,
      v.is_active,
      v.hide_number,
      v.vault_pin_hash
    );
  }

  // Create crisp sample SVG vault documents for VEH-8492 (RC + Insurance + PUC)
  const vaultDir = path.join(UPLOADS_ROOT, 'vault', 'VEH-8492');
  fs.mkdirSync(vaultDir, { recursive: true });

  const sampleDocs = [
    {
      doc_type: 'RC',
      filename: 'sample-rc-VEH-8492.png',
      title: 'REGISTRATION CERTIFICATE (RC)',
      lines: ['REG NO: MH12AB8492', 'OWNER: VIKRAMADITYA RAO', 'CLASS: LMV CAR // HONDA CITY ZX', 'VALID UPTO: 2036-08-19']
    },
    {
      doc_type: 'Insurance',
      filename: 'sample-insurance-VEH-8492.png',
      title: 'MOTOR INSURANCE POLICY',
      lines: ['POLICY: POL-994821-COMPREHENSIVE', 'VEHICLE: MH12AB8492', 'COVER: OWN DAMAGE + THIRD PARTY', 'STATUS: ACTIVE']
    },
    {
      doc_type: 'PUC',
      filename: 'sample-puc-VEH-8492.png',
      title: 'POLLUTION UNDER CONTROL (PUC)',
      lines: ['CERT NO: PUC-MH12-77412', 'VEHICLE: MH12AB8492 (PETROL BS-VI)', 'CO EMISSION: 0.04% (PASS)', 'STATUS: VALID']
    }
  ];

  // Clear old seeded vault docs for VEH-8492 and insert fresh SVG/PNG previews
  // Wait: routes/vault.js accepts PNG/JPG/WEBP/PDF; let's create valid minimal PNGs or SVG?
  // Wait: let's write genuine valid SVG saved or PNG! Even better: let's generate clean 1x1 or real PNG using a small pure-JS PNG generator, OR SVG? Wait: vault.js fileFilter checks image/jpeg, image/png, image/webp, application/pdf! Let's generate real clean PDF documents (valid minimal PDF 1.4!) so they open natively in every browser AND match application/pdf!
  db.prepare('DELETE FROM Vault_Documents WHERE vehicle_uuid = ?').run('VEH-8492');

  for (const doc of sampleDocs) {
    const pdfName = doc.filename.replace('.png', '.pdf');
    const absPdf = path.join(vaultDir, pdfName);
    const pdfContent = buildSimplePdf(doc.title, doc.lines);
    fs.writeFileSync(absPdf, pdfContent, 'utf8');
    const relPath = path.relative(path.resolve(__dirname, '..'), absPdf).replace(/\\/g, '/');

    db.prepare(
      `INSERT INTO Vault_Documents (vehicle_uuid, doc_type, file_path, original_name, mime_type)
       VALUES (?, ?, ?, ?, ?)`
    ).run('VEH-8492', doc.doc_type, relPath, pdfName, 'application/pdf');
  }

  // Insert 1 sample incoming alert if none exist for VEH-8492
  const existingAlert = db
    .prepare(`SELECT alert_id FROM Alert_Messages WHERE vehicle_uuid = 'VEH-8492'`)
    .get();
  if (!existingAlert) {
    db.prepare(
      `INSERT INTO Alert_Messages (
        vehicle_uuid, issue_tag, message_text, gps_coordinates, expires_at
      ) VALUES (?, ?, ?, ?, datetime('now', '+24 hours'))`
    ).run(
      'VEH-8492',
      'Your vehicle is blocking my pathway/gate.',
      'Parked right across Gate B exit — please move within 5 minutes.',
      '18.520430,73.856744'
    );
  }

  // Insert sample scan log if none exist
  const existingLog = db.prepare(`SELECT log_id FROM Scan_Logs WHERE vehicle_uuid = 'VEH-8492'`).get();
  if (!existingLog) {
    db.prepare(
      `INSERT INTO Scan_Logs (vehicle_uuid, alert_type, gps_coordinates) VALUES ('VEH-8492', 'Parking', '18.520430,73.856744')`
    ).run();
    db.prepare(
      `INSERT INTO Scan_Logs (vehicle_uuid, alert_type, gps_coordinates) VALUES ('VEH-9054', 'Scan', '28.613939,77.209023')`
    ).run();
  }

  console.log('[Seed] Done. Demo login: demo@retroqr.io / demo1234 | VEH-8492 PIN: 1234');
}

function escapePdfText(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildSimplePdf(title, lines) {
  const streamLines = [
    'BT',
    '/F1 18 Tf',
    '50 740 Td',
    `(${escapePdfText(title)}) Tj`,
    '/F1 12 Tf',
    '0 -28 Td',
    ...lines.flatMap((line) => [`(${escapePdfText(line)}) Tj`, '0 -20 Td']),
    'ET'
  ].join('\n');

  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(streamLines, 'utf8')} >> stream\n${streamLines}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> endobj'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return pdf;
}

if (require.main === module) {
  seed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed] Failed:', err);
      process.exit(1);
    });
}

module.exports = { seed };
