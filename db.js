const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'rayyfitness.db');
const SECRET_PATH = path.join(DATA_DIR, '.secret');

for (const dir of [DATA_DIR, UPLOADS_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function getAppSecret() {
  if (fs.existsSync(SECRET_PATH)) {
    const existing = fs.readFileSync(SECRET_PATH, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_PATH, generated, 'utf8');
  return generated;
}

const APP_SECRET = getAppSecret();

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, originalHex] = stored.split(':');
  const candidate = crypto.scryptSync(String(password), salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (candidate.length !== original.length) return false;
  return crypto.timingSafeEqual(candidate, original);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function localDateStr(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function localDateTimeStr(date = new Date()) {
  return `${localDateStr(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + Number(days));
  return localDateStr(dt);
}

function diffDays(fromDateStr, toDateStr) {
  const [y1, m1, d1] = fromDateStr.split('-').map(Number);
  const [y2, m2, d2] = toDateStr.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

function normalizeWhatsApp(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  } else if (digits.startsWith('8')) {
    digits = '62' + digits;
  }
  return digits;
}

function createQrToken(memberCode) {
  const sig = crypto
    .createHmac('sha256', APP_SECRET)
    .update(memberCode)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  return `RAYYFIT|${memberCode}|${sig}`;
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'resepsionis')),
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS packages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    duration_days INTEGER NOT NULL,
    price INTEGER NOT NULL,
    description TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_code TEXT NOT NULL UNIQUE,
    qr_token TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    phone_wa TEXT NOT NULL,
    gender TEXT DEFAULT 'L',
    photo_path TEXT DEFAULT '',
    package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
    package_name TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS attendance_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    check_in_at TEXT NOT NULL,
    check_out_at TEXT DEFAULT NULL,
    duration_minutes INTEGER DEFAULT NULL,
    scan_method TEXT NOT NULL DEFAULT 'qr',
    checked_in_by TEXT DEFAULT '',
    checked_out_by TEXT DEFAULT '',
    note TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
    package_name TEXT NOT NULL,
    amount INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'Cash',
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    payment_date TEXT NOT NULL,
    recorded_by TEXT DEFAULT '',
    notes TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_members_code ON members(member_code);
  CREATE INDEX IF NOT EXISTS idx_members_end_date ON members(end_date);
  CREATE INDEX IF NOT EXISTS idx_attendance_member ON attendance_logs(member_id);
  CREATE INDEX IF NOT EXISTS idx_attendance_checkin ON attendance_logs(check_in_at);
  CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date);
`);

function seedDefaults() {
  const now = localDateTimeStr();
  const today = localDateStr();

  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (username, full_name, role, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    );
    insertUser.run('admin', 'Admin ManGYM', 'admin', hashPassword('admin'), now);
    insertUser.run('kasir', 'Resepsionis RayyFitness', 'resepsionis', hashPassword('kasir123'), now);
  }

  const pkgCount = db.prepare('SELECT COUNT(*) AS cnt FROM packages').get().cnt;
  if (pkgCount === 0) {
    const insertPkg = db.prepare(
      'INSERT INTO packages (name, duration_days, price, description, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    );
    insertPkg.run('Bulanan Reguler', 30, 175000, 'Akses gym full 30 hari', now);
    insertPkg.run('Bulanan Pelajar / Mahasiswa', 30, 140000, 'Khusus pelajar/mahasiswa dengan kartu identitas', now);
    insertPkg.run('Paket 3 Bulan', 90, 480000, 'Hemat Rp 45.000 untuk akses 3 bulan', now);
    insertPkg.run('Paket 6 Bulan', 180, 900000, 'Hemat Rp 150.000 untuk akses 6 bulan', now);
    insertPkg.run('Paket Tahunan VIP', 365, 1650000, 'Akses penuh 1 tahun + free konsultasi program', now);
    insertPkg.run('Harian / Visit', 1, 25000, 'Sekali datang latihan', now);
  }

  const defaultSettings = [
    ['gym_name', 'RayyFitness'],
    ['gym_tagline', 'STRONG EVERYDAY • DIGITAL MEMBERSHIP'],
    ['gym_address', 'RayyFitness Gym Center'],
    ['expiring_threshold_days', '7'],
    ['wa_template_card', 'Halo *{name}* 👋\n\nBerikut adalah *Kartu Membership Digital RayyFitness* Anda:\n• ID Member: *{member_code}*\n• Paket: {package_name}\n• Berlaku s/d: *{end_date}*\n\nSimpan gambar kartu di atas ya! Saat mau latihan, cukup tunjukkan QR Code pada kartu tersebut ke resepsionis untuk *Check-in & Check-out*. Selamat berlatih di RayyFitness! 💪🔥'],
    ['wa_template_reminder', 'Halo *{name}* 👋\n\nMengingatkan dari *RayyFitness*, masa aktif membership Anda (*{member_code}* - {package_name}) {expiry_status} pada tanggal *{end_date}*.\n\nYuk perpanjang paket Anda di meja resepsionis supaya latihan tetap lancar! 💪🏋️']
  ];

  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v);
  }

  const memberCount = db.prepare('SELECT COUNT(*) AS cnt FROM members').get().cnt;
  if (memberCount === 0) {
    const insertMember = db.prepare(`
      INSERT INTO members (
        member_code, qr_token, full_name, phone_wa, gender, photo_path,
        package_id, package_name, start_date, end_date, status, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, 'active', ?, ?, ?)
    `);
    const insertPayment = db.prepare(`
      INSERT INTO payments (
        member_id, package_id, package_name, amount, payment_method,
        period_start, period_end, payment_date, recorded_by, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const demos = [
      {
        code: 'RF-0001',
        name: 'Budi Santoso',
        wa: '6281234567890',
        gender: 'L',
        pkgId: 1,
        pkgName: 'Bulanan Reguler',
        price: 175000,
        start: addDays(today, -10),
        end: addDays(today, 20),
        notes: 'Member contoh aktif',
        method: 'QRIS'
      },
      {
        code: 'RF-0002',
        name: 'Siti Rahmawati',
        wa: '6281298765432',
        gender: 'P',
        pkgId: 2,
        pkgName: 'Bulanan Pelajar / Mahasiswa',
        price: 140000,
        start: addDays(today, -27),
        end: addDays(today, 3),
        notes: 'Member contoh hampir habis',
        method: 'Cash'
      },
      {
        code: 'RF-0003',
        name: 'Andi Wijaya',
        wa: '6281355551234',
        gender: 'L',
        pkgId: 1,
        pkgName: 'Bulanan Reguler',
        price: 175000,
        start: addDays(today, -35),
        end: addDays(today, -5),
        notes: 'Member contoh sudah expired',
        method: 'Transfer'
      }
    ];

    for (const d of demos) {
      const res = insertMember.run(
        d.code,
        createQrToken(d.code),
        d.name,
        d.wa,
        d.gender,
        d.pkgId,
        d.pkgName,
        d.start,
        d.end,
        d.notes,
        now,
        now
      );
      insertPayment.run(
        res.lastInsertRowid,
        d.pkgId,
        d.pkgName,
        d.price,
        d.method,
        d.start,
        d.end,
        `${d.start} 09:00:00`,
        'admin',
        'Pendaftaran awal (data contoh)'
      );
    }
  }
}

seedDefaults();

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

function enrichMember(row, thresholdDays = null) {
  if (!row) return null;
  const threshold = thresholdDays ?? (Number(getSetting('expiring_threshold_days', '7')) || 7);
  const today = localDateStr();
  const daysLeft = diffDays(today, row.end_date);

  let effectiveStatus = 'active';
  if (row.status === 'inactive') {
    effectiveStatus = 'inactive';
  } else if (daysLeft < 0) {
    effectiveStatus = 'expired';
  } else if (daysLeft <= threshold) {
    effectiveStatus = 'expiring';
  }

  const openSession = db
    .prepare('SELECT id, check_in_at FROM attendance_logs WHERE member_id = ? AND check_out_at IS NULL ORDER BY id DESC LIMIT 1')
    .get(row.id);

  return {
    ...row,
    days_left: daysLeft,
    effective_status: effectiveStatus,
    is_checked_in: Boolean(openSession),
    open_session: openSession || null
  };
}

function generateNextMemberCode() {
  const rows = db.prepare("SELECT member_code FROM members WHERE member_code LIKE 'RF-%'").all();
  let maxNum = 0;
  for (const r of rows) {
    const m = /^RF-(\d+)$/i.exec(r.member_code);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `RF-${String(maxNum + 1).padStart(4, '0')}`;
}

module.exports = {
  db,
  APP_SECRET,
  UPLOADS_DIR,
  hashPassword,
  verifyPassword,
  localDateStr,
  localDateTimeStr,
  addDays,
  diffDays,
  normalizeWhatsApp,
  createQrToken,
  getSetting,
  getAllSettings,
  enrichMember,
  generateNextMemberCode
};
