'use strict';
const Database = require('./sqlite');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
for (const sub of ['students', 'teachers', 'gallery', 'materials', 'branding', 'activities']) {
  fs.mkdirSync(path.join(UPLOAD_DIR, sub), { recursive: true });
}

const db = new Database(process.env.DB_FILE || path.join(DATA_DIR, 'school.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ---------------------------------------------------------------------------
// Schema. Money is always stored as integer pesewas (GH₵ 1.00 = 100).
// New features later: add tables / columns in `migrate()` below, never rebuild.
// ---------------------------------------------------------------------------
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','teacher','student','bursar')),
  full_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  last_login TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  sess TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS programmes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  duration TEXT NOT NULL DEFAULT '',
  registration_fee INTEGER NOT NULL DEFAULT 0,
  tuition_fee INTEGER NOT NULL DEFAULT 0,
  exam_fee INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  programme_id INTEGER REFERENCES programmes(id) ON DELETE SET NULL,
  schedule TEXT NOT NULL DEFAULT '',
  room TEXT NOT NULL DEFAULT '',
  academic_year TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  code TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY,
  user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  student_no TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  dob TEXT,
  gender TEXT,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  guardian_name TEXT NOT NULL DEFAULT '',
  guardian_relationship TEXT NOT NULL DEFAULT '',
  guardian_phone TEXT NOT NULL DEFAULT '',
  guardian_email TEXT NOT NULL DEFAULT '',
  class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL,
  photo TEXT,
  registered_at TEXT NOT NULL DEFAULT CURRENT_DATE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_students_class ON students(class_id);

CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY,
  user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  subject_summary TEXT NOT NULL DEFAULT '',
  qualification TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  photo TEXT,
  show_public INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS teacher_assignments (
  id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  UNIQUE (teacher_id, class_id, subject_id)
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
  remark TEXT NOT NULL DEFAULT '',
  marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (student_id, class_id, date)
);

CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  academic_year TEXT NOT NULL,
  term TEXT NOT NULL,
  assessment TEXT NOT NULL,
  score REAL NOT NULL,
  max_score REAL NOT NULL DEFAULT 100,
  remark TEXT NOT NULL DEFAULT '',
  entered_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (student_id, subject_id, academic_year, term, assessment)
);

CREATE TABLE IF NOT EXISTS charges (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('registration','tuition','examination','other')),
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  academic_year TEXT NOT NULL DEFAULT '',
  term TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_charges_student ON charges(student_id);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  reference TEXT NOT NULL UNIQUE,
  receipt_no TEXT UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('registration','tuition','examination','other')),
  description TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT '',
  gateway TEXT NOT NULL DEFAULT 'manual',
  transaction_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed')),
  paid_at TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_payments_student ON payments(student_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all','students','teachers')),
  class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL,
  original_name TEXT NOT NULL DEFAULT '',
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS testimonials (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS gallery (
  id INTEGER PRIMARY KEY,
  caption TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  event_date TEXT,
  file TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL,
  dob TEXT,
  gender TEXT,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  guardian_name TEXT NOT NULL DEFAULT '',
  guardian_phone TEXT NOT NULL DEFAULT '',
  programme_id INTEGER REFERENCES programmes(id) ON DELETE SET NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','enrolled','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const SETTING_DEFAULTS = {
  school_name: 'Graham Remedials',
  tagline: 'Second chances. First-class results.',
  about: 'Graham Remedials helps students who need another opportunity to achieve the grades they are capable of. Through focused teaching, small classes and regular assessment, we prepare students for their next step in education.',
  mission: 'To give every student the structure, teaching and encouragement they need to succeed.',
  address: 'Add your school address in Settings',
  phone: '+233 00 000 0000',
  email: 'info@example.com',
  opening_hours: 'Mon – Fri: 8:00am – 5:00pm',
  map_embed_url: '',
  academic_year: '2026/2027',
  term: 'Term 1',
  receipt_footer: 'Thank you for your payment. This receipt is computer generated and valid without a signature.',
  logo: ''
};
const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const putSetting = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

function settings() {
  const out = { ...SETTING_DEFAULTS };
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}
function setSetting(key, value) { putSetting.run(key, String(value ?? '')); }

// ---------------------------------------------------------------------------
// Counters (student numbers, receipt numbers). Call inside a transaction.
// ---------------------------------------------------------------------------
const bump = db.prepare(`INSERT INTO counters(key,value) VALUES(?,1)
  ON CONFLICT(key) DO UPDATE SET value = value + 1 RETURNING value`);
function nextCounter(key) { return bump.get(key).value; }

function nextStudentNo(year = new Date().getUTCFullYear()) {
  return `GRM-${year}-${String(nextCounter('student-' + year)).padStart(4, '0')}`;
}
function nextReceiptNo(year = new Date().getUTCFullYear()) {
  return `GRM-RCT-${year}-${String(nextCounter('receipt-' + year)).padStart(6, '0')}`;
}

function audit(userId, action, detail = '', ip = '') {
  db.prepare('INSERT INTO audit_log(user_id,action,detail,ip) VALUES(?,?,?,?)').run(userId || null, action, String(detail).slice(0, 500), ip);
}

// ---------------------------------------------------------------------------
// Fee helpers: balance = charges - successful payments.
// ---------------------------------------------------------------------------
function feeSummary(studentId) {
  const charged = db.prepare('SELECT category, COALESCE(SUM(amount),0) AS total FROM charges WHERE student_id = ? GROUP BY category').all(studentId);
  const paid = db.prepare("SELECT category, COALESCE(SUM(amount),0) AS total FROM payments WHERE student_id = ? AND status = 'success' GROUP BY category").all(studentId);
  const cats = ['registration', 'tuition', 'examination', 'other'];
  const rows = cats.map(c => {
    const ch = (charged.find(x => x.category === c) || {}).total || 0;
    const pd = (paid.find(x => x.category === c) || {}).total || 0;
    return { category: c, charged: ch, paid: pd, balance: Math.max(ch - pd, 0) };
  });
  const totals = rows.reduce((a, r) => ({ charged: a.charged + r.charged, paid: a.paid + r.paid, balance: a.balance + r.balance }), { charged: 0, paid: 0, balance: 0 });
  let status = 'No fees';
  if (totals.charged > 0) status = totals.balance === 0 ? 'Paid' : totals.paid > 0 ? 'Part paid' : 'Unpaid';
  return { rows, ...totals, status };
}

// Add the standard programme fees as charges for a new student.
function applyProgrammeCharges(studentId, programmeId, createdBy) {
  if (!programmeId) return;
  const p = db.prepare('SELECT * FROM programmes WHERE id = ?').get(programmeId);
  if (!p) return;
  const s = settings();
  const ins = db.prepare('INSERT INTO charges(student_id,category,description,amount,academic_year,term,created_by) VALUES(?,?,?,?,?,?,?)');
  if (p.registration_fee > 0) ins.run(studentId, 'registration', 'Registration fee', p.registration_fee, s.academic_year, s.term, createdBy || null);
  if (p.tuition_fee > 0) ins.run(studentId, 'tuition', `Tuition fee – ${p.name}`, p.tuition_fee, s.academic_year, s.term, createdBy || null);
  if (p.exam_fee > 0) ins.run(studentId, 'examination', 'Examination fee', p.exam_fee, s.academic_year, s.term, createdBy || null);
}

// Mark a payment successful exactly once and issue its receipt number.
// Safe to call repeatedly (callback + webhook can both arrive).
const finalizePayment = db.transaction((paymentId, info) => {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!p) return null;
  if (p.status === 'success') return p;
  const receipt = p.receipt_no || nextReceiptNo();
  db.prepare(`UPDATE payments SET status='success', receipt_no=?, method=?, transaction_id=?, paid_at=COALESCE(?, CURRENT_TIMESTAMP) WHERE id=?`)
    .run(receipt, info.method || p.method, info.transactionId || p.transaction_id, info.paidAt || null, paymentId);
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
});

module.exports = {
  db, DATA_DIR, UPLOAD_DIR, ROOT,
  settings, setSetting, SETTING_DEFAULTS,
  nextCounter, nextStudentNo, nextReceiptNo,
  audit, feeSummary, applyProgrammeCharges, finalizePayment
};
