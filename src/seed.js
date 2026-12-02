'use strict';
// Usage:
//   npm run seed         -> first-time setup: subjects, programmes, and the first administrator
//   npm run seed:demo    -> the above PLUS sample teachers, students, payments, results (for trying things out)
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { db, settings, setSetting, SETTING_DEFAULTS, nextStudentNo, applyProgrammeCharges, finalizePayment } = require('./db');
const accounts = require('./accounts');
const U = require('./util');

const demo = process.argv.includes('--demo');
const force = process.argv.includes('--force');

// Default settings (only fills in what is missing).
const existing = new Set(db.prepare('SELECT key FROM settings').all().map(r => r.key));
for (const [k, v] of Object.entries(SETTING_DEFAULTS)) if (!existing.has(k)) setSetting(k, v);

const SUBJECTS = ['Core Mathematics', 'English Language', 'Integrated Science', 'Social Studies', 'Elective Mathematics', 'Physics', 'Chemistry', 'Biology',
  'Economics', 'Financial Accounting', 'Business Management', 'Government', 'Literature in English', 'Geography', 'ICT'];
const addSubject = db.prepare('INSERT OR IGNORE INTO subjects(name) VALUES(?)');
SUBJECTS.forEach(s => addSubject.run(s));

// Programmes start with GH₵ 0 fees on purpose: set the real fees under Admin > Classes > Programmes
// before registering students, otherwise they will be charged nothing.
if (!db.prepare('SELECT COUNT(*) c FROM programmes').get().c) {
  const ins = db.prepare('INSERT INTO programmes(name,slug,description,duration) VALUES(?,?,?,?)');
  ins.run('WASSCE Remedial – Science', 'wassce-remedial-science', 'Focused revision and resit preparation in the core and science elective subjects.', 'One term');
  ins.run('WASSCE Remedial – Business', 'wassce-remedial-business', 'Revision and resit preparation for business and accounting subjects.', 'One term');
  ins.run('WASSCE Remedial – General Arts', 'wassce-remedial-general-arts', 'Revision and resit preparation for general arts subjects.', 'One term');
}

// First administrator
let adminInfo = null;
if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
  const password = process.env.ADMIN_PASSWORD || U.tempPassword(12);
  const email = process.env.ADMIN_EMAIL || null;
  if (U.passwordProblem(password)) { console.error('ADMIN_PASSWORD: ' + U.passwordProblem(password)); process.exit(1); }
  db.prepare("INSERT INTO users(username,email,password_hash,role,full_name,must_change_password) VALUES('admin',?,?, 'admin','Administrator',1)").run(email, bcrypt.hashSync(password, 12));
  adminInfo = { username: 'admin', password };
}

if (demo) {
  if (db.prepare('SELECT COUNT(*) c FROM students').get().c && !force) {
    console.log('Students already exist – demo data not added (use --force to add anyway).');
  } else {
    const pw = 'Demo@12345';
    const hash = bcrypt.hashSync(pw, 12);
    const mkUser = (username, email, role, name) => db.prepare('INSERT OR IGNORE INTO users(username,email,password_hash,role,full_name,must_change_password) VALUES(?,?,?,?,?,0)').run(username, email, hash, role, name);
    const uid = u => db.prepare('SELECT id FROM users WHERE username = ?').get(u).id;
    const sub = n => db.prepare('SELECT id FROM subjects WHERE name = ?').get(n).id;

    db.transaction(() => {
      const progs = db.prepare('SELECT id, slug FROM programmes').all();
      const fees = { registration_fee: 10000, tuition_fee: 150000, exam_fee: 20000 };
      db.prepare('UPDATE programmes SET registration_fee = ?, tuition_fee = ?, exam_fee = ?').run(fees.registration_fee, fees.tuition_fee, fees.exam_fee);
      const sci = progs.find(p => p.slug.includes('science')).id, biz = progs.find(p => p.slug.includes('business')).id;
      const yr = settings().academic_year;
      const c1 = db.prepare('INSERT INTO classes(name,programme_id,schedule,room,academic_year) VALUES(?,?,?,?,?)').run('Science A', sci, 'Mon–Fri, 8:00am – 1:00pm', 'Room 1', yr).lastInsertRowid;
      const c2 = db.prepare('INSERT INTO classes(name,programme_id,schedule,room,academic_year) VALUES(?,?,?,?,?)').run('Business A', biz, 'Mon–Fri, 8:00am – 1:00pm', 'Room 2', yr).lastInsertRowid;

      mkUser('bursar@demo.test', 'bursar@demo.test', 'bursar', 'Demo Bursar');
      mkUser('teacher1@demo.test', 'teacher1@demo.test', 'teacher', 'Demo Teacher One');
      mkUser('teacher2@demo.test', 'teacher2@demo.test', 'teacher', 'Demo Teacher Two');
      const insT = db.prepare('INSERT INTO teachers(user_id,full_name,subject_summary,qualification,bio,email) VALUES(?,?,?,?,?,?)');
      const t1 = insT.run(uid('teacher1@demo.test'), 'Demo Teacher One', 'Mathematics & Physics', 'B.Sc. Mathematics', 'Sample teacher profile for testing.', 'teacher1@demo.test').lastInsertRowid;
      const t2 = insT.run(uid('teacher2@demo.test'), 'Demo Teacher Two', 'English & Economics', 'B.A. English', 'Sample teacher profile for testing.', 'teacher2@demo.test').lastInsertRowid;
      const asg = db.prepare('INSERT OR IGNORE INTO teacher_assignments(teacher_id,class_id,subject_id) VALUES(?,?,?)');
      asg.run(t1, c1, sub('Core Mathematics')); asg.run(t1, c1, sub('Physics')); asg.run(t2, c1, sub('English Language')); asg.run(t2, c2, sub('English Language')); asg.run(t2, c2, sub('Economics'));

      const names = [['Kwame Mensah', 'Male', c1, sci], ['Ama Serwaa', 'Female', c1, sci], ['Kofi Boateng', 'Male', c1, sci], ['Akosua Owusu', 'Female', c2, biz], ['Yaw Asante', 'Male', c2, biz], ['Abena Darko', 'Female', c2, biz]];
      const insS = db.prepare('INSERT INTO students(user_id,student_no,full_name,dob,gender,phone,email,guardian_name,guardian_relationship,guardian_phone,class_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
      const ids = names.map(([name, g, cls, prog], i) => {
        const no = nextStudentNo();
        mkUser(no, null, 'student', name);
        const sid = insS.run(uid(no), no, name, `200${i % 4}-0${(i % 9) + 1}-1${i}`, g, `024 000 000${i + 1}`, '', `Guardian of ${name.split(' ')[0]}`, 'Parent', `020 000 000${i + 1}`, cls).lastInsertRowid;
        applyProgrammeCharges(sid, prog, null);
        return { sid, cls };
      });

      // Payments: first student fully paid registration + part tuition; second paid registration
      const rec = (sid, category, amount, method) => {
        const ref = 'DEMO' + Math.random().toString(36).slice(2, 8).toUpperCase();
        const r = db.prepare("INSERT INTO payments(student_id,reference,category,description,amount,method,gateway,status) VALUES(?,?,?,?,?,?,'manual','pending')").run(sid, ref, category, U.CATEGORY_LABEL[category], amount, method);
        finalizePayment(r.lastInsertRowid, { method, transactionId: ref });
      };
      rec(ids[0].sid, 'registration', 10000, 'Cash'); rec(ids[0].sid, 'tuition', 100000, 'Mobile Money');
      rec(ids[1].sid, 'registration', 10000, 'Cash');
      rec(ids[3].sid, 'registration', 10000, 'Mobile Money'); rec(ids[3].sid, 'tuition', 150000, 'Bank transfer'); rec(ids[3].sid, 'examination', 20000, 'Cash');

      // Attendance for the last 4 days + results
      const att = db.prepare('INSERT OR IGNORE INTO attendance(student_id,class_id,date,status,marked_by) VALUES(?,?,?,?,?)');
      for (let d = 0; d < 4; d++) {
        const date = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
        ids.forEach((s, i) => att.run(s.sid, s.cls, date, (i + d) % 5 === 0 ? 'absent' : (i + d) % 7 === 0 ? 'late' : 'present', uid('teacher1@demo.test')));
      }
      const res = db.prepare('INSERT OR IGNORE INTO results(student_id,class_id,subject_id,academic_year,term,assessment,score,max_score,remark,entered_by) VALUES(?,?,?,?,?,?,?,?,?,?)');
      const s0 = settings();
      ids.forEach((s, i) => {
        res.run(s.sid, s.cls, sub('English Language'), s0.academic_year, s0.term, 'Class test 1', 55 + i * 6, 100, i % 2 ? 'Good effort' : 'Needs more practice', uid('teacher2@demo.test'));
        if (s.cls === c1) res.run(s.sid, s.cls, sub('Core Mathematics'), s0.academic_year, s0.term, 'Class test 1', 48 + i * 9, 100, '', uid('teacher1@demo.test'));
      });
      db.prepare('INSERT INTO announcements(title,body,audience) VALUES(?,?,?)').run('Welcome to the new term', 'Classes begin at 8:00am sharp. Please bring your textbooks and a notebook for each subject.', 'all');
      db.prepare('INSERT INTO announcements(title,body,audience,class_id) VALUES(?,?,?,?)').run('Mathematics test on Friday', 'Class test 2 covers Algebra and Statistics.', 'students', c1);
    })();
    console.log('\nDemo accounts (password for all: Demo@12345):');
    console.log('  Bursar   bursar@demo.test');
    console.log('  Teachers teacher1@demo.test, teacher2@demo.test');
    console.log('  Students ' + db.prepare("SELECT username FROM users WHERE role='student' ORDER BY id").all().map(r => r.username).join(', '));
    console.log('Do NOT use demo data on a live site.');
  }
}

if (adminInfo) {
  console.log('\n=====================================================');
  console.log(' First administrator created');
  console.log('   Username: ' + adminInfo.username);
  console.log('   Password: ' + adminInfo.password);
  console.log(' You will be asked to change this password at first login.');
  console.log('=====================================================\n');
} else {
  console.log('Setup complete (an administrator already exists).');
}
