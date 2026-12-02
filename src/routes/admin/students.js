'use strict';
const express = require('express');
const { db, audit, nextStudentNo, feeSummary, applyProgrammeCharges, settings } = require('../../db');
const { requireRole } = require('../../auth');
const accounts = require('../../accounts');
const uploads = require('../../uploads');
const U = require('../../util');

const router = express.Router();
const adminOnly = requireRole('admin');

const classOptions = () => db.prepare(`SELECT c.id, c.name, p.name AS programme_name FROM classes c LEFT JOIN programmes p ON p.id = c.programme_id WHERE c.active = 1 ORDER BY c.name`).all();
const getStudent = id => db.prepare(`SELECT s.*, u.active, u.username, u.last_login, u.email AS login_email, c.name AS class_name, c.schedule, p.name AS programme_name
  FROM students s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN classes c ON c.id = s.class_id LEFT JOIN programmes p ON p.id = c.programme_id WHERE s.id = ?`).get(id);
const notFound = res => res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'Student not found.' });

// ---- List with search & filters -------------------------------------------------
router.get('/', (req, res) => {
  const q = U.str(req.query.q, 80), classId = U.intOrNull(req.query.class_id), status = ['active', 'inactive'].includes(req.query.status) ? req.query.status : '';
  const where = [], params = [];
  if (q) { const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`; where.push("(s.full_name LIKE ? ESCAPE '\\' OR s.student_no LIKE ? ESCAPE '\\' OR s.phone LIKE ? ESCAPE '\\' OR s.guardian_name LIKE ? ESCAPE '\\' OR s.guardian_phone LIKE ? ESCAPE '\\')"); params.push(like, like, like, like, like); }
  if (classId) { where.push('s.class_id = ?'); params.push(classId); }
  if (status) { where.push('u.active = ?'); params.push(status === 'active' ? 1 : 0); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM students s LEFT JOIN users u ON u.id = s.user_id ${w}`).get(...params).c;
  const pg = U.paginate(total, req.query.page, 20);
  const rows = db.prepare(`SELECT s.id, s.student_no, s.full_name, s.phone, s.photo, s.registered_at, u.active, c.name AS class_name
    FROM students s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN classes c ON c.id = s.class_id ${w}
    ORDER BY s.id DESC LIMIT ? OFFSET ?`).all(...params, pg.per, pg.offset).map(r => ({ ...r, fees: feeSummary(r.id).status }));
  res.render('admin/students', { title: 'Students', rows, pg, classes: classOptions(), filters: { q, class_id: classId || '', status }, canEdit: req.user.role === 'admin' });
});

// ---- Create ---------------------------------------------------------------------
function readForm(b) {
  const f = {
    full_name: U.str(b.full_name, 120), dob: U.str(b.dob, 10), gender: U.str(b.gender, 10),
    phone: U.str(b.phone, 30), email: U.str(b.email, 120), address: U.str(b.address, 250),
    guardian_name: U.str(b.guardian_name, 120), guardian_relationship: U.str(b.guardian_relationship, 40),
    guardian_phone: U.str(b.guardian_phone, 30), guardian_email: U.str(b.guardian_email, 120),
    class_id: U.intOrNull(b.class_id)
  };
  let err = null;
  if (!f.full_name) err = "Enter the student's full name.";
  else if (!['', 'Male', 'Female'].includes(f.gender)) err = 'Choose a valid gender.';
  else if (f.dob && (!U.isDate(f.dob) || new Date(f.dob) > new Date() || f.dob < '1940-01-01')) err = 'Enter a valid date of birth.';
  else if (f.email && !U.isEmail(f.email)) err = "The student's email address is not valid.";
  else if (f.guardian_email && !U.isEmail(f.guardian_email)) err = "The guardian's email address is not valid.";
  else if (!f.phone && !f.guardian_phone) err = 'Enter a phone number for the student or the guardian.';
  else if (f.class_id && !db.prepare('SELECT 1 FROM classes WHERE id = ? AND active = 1').get(f.class_id)) err = 'Choose a valid class.';
  return { f, err };
}

router.get('/new', adminOnly, (req, res) => {
  let form = { gender: '', class_id: '' }, application = null;
  const appId = U.intOrNull(req.query.application);
  if (appId) {
    application = db.prepare("SELECT * FROM applications WHERE id = ? AND status = 'new'").get(appId);
    if (application) {
      const cls = application.programme_id ? db.prepare('SELECT id FROM classes WHERE programme_id = ? AND active = 1 ORDER BY id LIMIT 1').get(application.programme_id) : null;
      form = { full_name: application.full_name, dob: application.dob || '', gender: application.gender || '', phone: application.phone, email: application.email,
        guardian_name: application.guardian_name, guardian_phone: application.guardian_phone, class_id: cls ? cls.id : '' };
    }
  }
  res.render('admin/student-form', { title: 'Add student', student: null, form, classes: classOptions(), applicationId: application ? application.id : '' });
});

router.post('/', adminOnly, uploads.single('photo'), (req, res) => {
  const { f, err } = readForm(req.body);
  const back = msg => { res.flashNow('error', msg); return res.status(400).render('admin/student-form', { title: 'Add student', student: null, form: f, classes: classOptions(), applicationId: req.body.application_id || '' }); };
  if (req.uploadError) return back(req.uploadError);
  if (err) return back(err);
  let photo = null;
  try { photo = uploads.saveImage(req.file, 'students'); } catch (e) { return back(e.message); }

  const applyFees = req.body.apply_fees === '1';
  const appId = U.intOrNull(req.body.application_id);
  try {
    const out = db.transaction(() => {
      const studentNo = nextStudentNo();
      const acct = accounts.createUser({ username: studentNo, email: f.email || f.guardian_email, full_name: f.full_name, role: 'student' });
      const r = db.prepare(`INSERT INTO students(user_id,student_no,full_name,dob,gender,phone,email,address,guardian_name,guardian_relationship,guardian_phone,guardian_email,class_id,photo)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(acct.id, studentNo, f.full_name, f.dob || null, f.gender || null, f.phone, f.email, f.address, f.guardian_name, f.guardian_relationship, f.guardian_phone, f.guardian_email, f.class_id, photo);
      if (applyFees && f.class_id) {
        const c = db.prepare('SELECT programme_id FROM classes WHERE id = ?').get(f.class_id);
        applyProgrammeCharges(r.lastInsertRowid, c && c.programme_id, req.user.id);
      }
      if (appId) db.prepare("UPDATE applications SET status = 'enrolled' WHERE id = ?").run(appId);
      return { id: r.lastInsertRowid, studentNo, password: acct.password };
    })();
    audit(req.user.id, 'student_created', out.studentNo, req.ip);
    req.session.newCreds = { studentId: out.id, username: out.studentNo, password: out.password, name: f.full_name };
    req.flash('success', `${f.full_name} has been registered as ${out.studentNo}.`);
    res.redirect('/admin/students/' + out.id);
  } catch (e) {
    uploads.remove('students', photo);
    throw e;
  }
});

// ---- Profile ----------------------------------------------------------------------
router.get('/:id', (req, res) => {
  const s = getStudent(req.params.id);
  if (!s) return notFound(res);
  const creds = req.session.newCreds && req.session.newCreds.studentId === s.id ? req.session.newCreds : null;
  if (creds) delete req.session.newCreds;
  const results = db.prepare(`SELECT r.*, sub.name AS subject FROM results r JOIN subjects sub ON sub.id = r.subject_id
    WHERE r.student_id = ? ORDER BY r.academic_year DESC, r.term, sub.name, r.assessment`).all(s.id);
  const att = db.prepare('SELECT status, COUNT(*) c FROM attendance WHERE student_id = ? GROUP BY status').all(s.id);
  const attendance = { present: 0, absent: 0, late: 0, excused: 0 };
  att.forEach(a => { attendance[a.status] = a.c; });
  res.render('admin/student-show', {
    title: s.full_name, s, creds, fees: feeSummary(s.id),
    charges: db.prepare('SELECT * FROM charges WHERE student_id = ? ORDER BY id DESC').all(s.id),
    payments: db.prepare('SELECT * FROM payments WHERE student_id = ? ORDER BY id DESC').all(s.id),
    results, attendance, canEdit: req.user.role === 'admin'
  });
});

// ---- Edit -------------------------------------------------------------------------
router.get('/:id/edit', adminOnly, (req, res) => {
  const s = getStudent(req.params.id);
  if (!s) return notFound(res);
  res.render('admin/student-form', { title: 'Edit student', student: s, form: s, classes: classOptions(), applicationId: '' });
});
router.post('/:id', adminOnly, uploads.single('photo'), (req, res) => {
  const s = getStudent(req.params.id);
  if (!s) return notFound(res);
  const { f, err } = readForm(req.body);
  const back = msg => { res.flashNow('error', msg); return res.status(400).render('admin/student-form', { title: 'Edit student', student: s, form: { ...f }, classes: classOptions(), applicationId: '' }); };
  if (req.uploadError) return back(req.uploadError);
  if (err) return back(err);
  let photo = null;
  try { photo = uploads.saveImage(req.file, 'students'); } catch (e) { return back(e.message); }
  db.transaction(() => {
    db.prepare(`UPDATE students SET full_name=?,dob=?,gender=?,phone=?,email=?,address=?,guardian_name=?,guardian_relationship=?,guardian_phone=?,guardian_email=?,class_id=?,photo=COALESCE(?,photo) WHERE id=?`)
      .run(f.full_name, f.dob || null, f.gender || null, f.phone, f.email, f.address, f.guardian_name, f.guardian_relationship, f.guardian_phone, f.guardian_email, f.class_id, photo, s.id);
    if (s.user_id) db.prepare('UPDATE users SET full_name = ?, email = ? WHERE id = ?').run(f.full_name, f.email || f.guardian_email || null, s.user_id);
  })();
  if (photo) uploads.remove('students', s.photo);
  audit(req.user.id, 'student_updated', s.student_no, req.ip);
  req.flash('success', 'Student details updated.');
  res.redirect('/admin/students/' + s.id);
});

// ---- Account actions --------------------------------------------------------------
router.post('/:id/status', adminOnly, (req, res) => {
  const s = getStudent(req.params.id);
  if (!s || !s.user_id) return notFound(res);
  const active = req.body.active === '1';
  accounts.setActive(s.user_id, active);
  audit(req.user.id, active ? 'student_activated' : 'student_deactivated', s.student_no, req.ip);
  req.flash('success', `${s.full_name}'s account has been ${active ? 'activated' : 'deactivated'}.`);
  res.redirect('/admin/students/' + s.id);
});
router.post('/:id/reset-password', adminOnly, (req, res) => {
  const s = getStudent(req.params.id);
  if (!s || !s.user_id) return notFound(res);
  const password = accounts.resetPassword(s.user_id);
  audit(req.user.id, 'student_password_reset', s.student_no, req.ip);
  req.session.newCreds = { studentId: s.id, username: s.username, password, name: s.full_name };
  req.flash('success', 'A new temporary password has been generated.');
  res.redirect('/admin/students/' + s.id);
});

// ---- Extra charges (and removing a wrong one) --------------------------------------
router.post('/:id/charges', adminOnly, (req, res) => {
  const s = getStudent(req.params.id);
  if (!s) return notFound(res);
  const category = String(req.body.category || ''), amount = U.toPesewas(req.body.amount), description = U.str(req.body.description, 150);
  if (!U.CATEGORIES.includes(category) || !amount || amount <= 0 || !description) {
    req.flash('error', 'Choose a category, enter a description and a valid amount.');
    return res.redirect('/admin/students/' + s.id);
  }
  const sch = settings();
  db.prepare('INSERT INTO charges(student_id,category,description,amount,academic_year,term,created_by) VALUES(?,?,?,?,?,?,?)').run(s.id, category, description, amount, sch.academic_year, sch.term, req.user.id);
  audit(req.user.id, 'charge_added', `${s.student_no} ${category} ${amount}`, req.ip);
  req.flash('success', 'Charge added.');
  res.redirect('/admin/students/' + s.id);
});
router.post('/:id/charges/:chargeId/delete', adminOnly, (req, res) => {
  const s = getStudent(req.params.id);
  const c = s && db.prepare('SELECT * FROM charges WHERE id = ? AND student_id = ?').get(req.params.chargeId, s.id);
  if (!c) return notFound(res);
  const fs = feeSummary(s.id).rows.find(r => r.category === c.category);
  if (fs.charged - c.amount < fs.paid) {
    req.flash('error', 'This charge cannot be removed because payments have already been made against it.');
  } else {
    db.prepare('DELETE FROM charges WHERE id = ?').run(c.id);
    audit(req.user.id, 'charge_removed', `${s.student_no} ${c.category} ${c.amount}`, req.ip);
    req.flash('success', 'Charge removed.');
  }
  res.redirect('/admin/students/' + s.id);
});

module.exports = router;
