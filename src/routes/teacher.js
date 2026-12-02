'use strict';
const express = require('express');
const { db, audit, settings } = require('../db');
const access = require('../access');
const uploads = require('../uploads');
const U = require('../util');

const router = express.Router();

// Load the teacher record for the logged-in user and the (class, subject) pairs they may work with.
router.use((req, res, next) => {
  const t = access.teacherByUser(req.user.id);
  if (!t) return res.status(403).render('errors/error', { title: 'No teacher profile', code: 403, message: 'Your account has no teacher profile. Please contact the school office.' });
  req.teacher = t;
  req.pairs = db.prepare(`SELECT ta.class_id, ta.subject_id, c.name AS class_name, s.name AS subject_name
    FROM teacher_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    WHERE ta.teacher_id = ? AND c.active = 1 ORDER BY c.name, s.name`).all(t.id);
  req.classIds = [...new Set(req.pairs.map(p => p.class_id))];
  res.locals.teacher = t;
  next();
});

const inList = ids => ids.length ? ids.map(() => '?').join(',') : 'NULL';
const denied = res => res.status(403).render('errors/error', { title: 'Access denied', code: 403, message: 'You are not assigned to that class or subject.' });

function myClasses(req) {
  return req.classIds.length ? db.prepare(`SELECT c.*, p.name AS programme_name, (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id) AS student_count
    FROM classes c LEFT JOIN programmes p ON p.id = c.programme_id WHERE c.id IN (${inList(req.classIds)}) ORDER BY c.name`).all(...req.classIds) : [];
}

// ---- Dashboard ---------------------------------------------------------------------------
router.get('/', (req, res) => {
  const classes = myClasses(req);
  const today = U.today();
  const marked = new Set(req.classIds.length ? db.prepare(`SELECT DISTINCT class_id FROM attendance WHERE date = ? AND class_id IN (${inList(req.classIds)})`).all(today, ...req.classIds).map(r => r.class_id) : []);
  const studentCount = req.classIds.length ? db.prepare(`SELECT COUNT(*) c FROM students WHERE class_id IN (${inList(req.classIds)})`).get(...req.classIds).c : 0;
  const announcements = db.prepare(`SELECT * FROM announcements WHERE audience IN ('all','teachers') AND (class_id IS NULL ${req.classIds.length ? 'OR class_id IN (' + inList(req.classIds) + ')' : ''}) ORDER BY id DESC LIMIT 5`).all(...req.classIds);
  res.render('teacher/dashboard', { title: 'Dashboard', classes, marked, today, studentCount, subjectCount: new Set(req.pairs.map(p => p.subject_id)).size, announcements });
});

// ---- Classes -------------------------------------------------------------------------------
router.get('/classes', (req, res) => {
  const classes = myClasses(req).map(c => ({ ...c, subjects: req.pairs.filter(p => p.class_id === c.id).map(p => p.subject_name) }));
  res.render('teacher/classes', { title: 'My Classes', classes });
});
router.get('/classes/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!req.classIds.includes(id)) return denied(res);
  const c = db.prepare('SELECT c.*, p.name AS programme_name FROM classes c LEFT JOIN programmes p ON p.id = c.programme_id WHERE c.id = ?').get(id);
  res.render('teacher/class-show', {
    title: c.name, c, subjects: req.pairs.filter(p => p.class_id === id),
    students: db.prepare('SELECT id, student_no, full_name, gender, phone, photo FROM students WHERE class_id = ? ORDER BY full_name').all(id),
    materials: db.prepare('SELECT m.*, s.name AS subject_name FROM materials m LEFT JOIN subjects s ON s.id = m.subject_id WHERE m.class_id = ? ORDER BY m.id DESC').all(id)
  });
});

// ---- Students (only those in classes the teacher is assigned to) -------------------------------
router.get('/students', (req, res) => {
  const q = U.str(req.query.q, 80), classId = U.intOrNull(req.query.class_id);
  let rows = [];
  if (req.classIds.length) {
    const where = [`s.class_id IN (${inList(req.classIds)})`], params = [...req.classIds];
    if (classId) { if (!req.classIds.includes(classId)) return denied(res); where.push('s.class_id = ?'); params.push(classId); }
    if (q) { const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`; where.push("(s.full_name LIKE ? ESCAPE '\\' OR s.student_no LIKE ? ESCAPE '\\')"); params.push(like, like); }
    rows = db.prepare(`SELECT s.id, s.student_no, s.full_name, s.gender, s.phone, s.photo, c.name AS class_name FROM students s JOIN classes c ON c.id = s.class_id WHERE ${where.join(' AND ')} ORDER BY c.name, s.full_name`).all(...params);
  }
  res.render('teacher/students', { title: 'Students', rows, classes: myClasses(req), filters: { q, class_id: classId || '' } });
});
router.get('/students/:id', (req, res) => {
  if (!access.teacherCanSeeStudent(req.teacher.id, Number(req.params.id))) return denied(res);
  const s = db.prepare('SELECT s.*, c.name AS class_name FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.id = ?').get(req.params.id);
  // Results only for subjects this teacher teaches in that class; no fee/payment data at all.
  const results = db.prepare(`SELECT r.*, sub.name AS subject FROM results r JOIN subjects sub ON sub.id = r.subject_id
    WHERE r.student_id = ? AND EXISTS (SELECT 1 FROM teacher_assignments ta WHERE ta.teacher_id = ? AND ta.class_id = r.class_id AND ta.subject_id = r.subject_id)
    ORDER BY r.academic_year DESC, r.term, sub.name`).all(s.id, req.teacher.id);
  const att = { present: 0, absent: 0, late: 0, excused: 0 };
  db.prepare('SELECT status, COUNT(*) c FROM attendance WHERE student_id = ? AND class_id = ? GROUP BY status').all(s.id, s.class_id).forEach(a => { att[a.status] = a.c; });
  res.render('teacher/student-show', { title: s.full_name, s, results, att });
});

// ---- Attendance -----------------------------------------------------------------------------------
router.get('/attendance', (req, res) => {
  const classes = myClasses(req);
  const classId = U.intOrNull(req.query.class_id) || (classes[0] && classes[0].id) || null;
  const date = U.isDate(req.query.date) && req.query.date <= U.today() ? req.query.date : U.today();
  if (classId && !req.classIds.includes(classId)) return denied(res);
  let students = [];
  if (classId) {
    students = db.prepare(`SELECT s.id, s.student_no, s.full_name, a.status, a.remark FROM students s
      LEFT JOIN attendance a ON a.student_id = s.id AND a.class_id = s.class_id AND a.date = ? WHERE s.class_id = ? ORDER BY s.full_name`).all(date, classId);
  }
  res.render('teacher/attendance', { title: 'Attendance', classes, classId, date, students, today: U.today() });
});
router.post('/attendance', (req, res) => {
  const classId = U.intOrNull(req.body.class_id), date = U.str(req.body.date, 10);
  if (!classId || !req.classIds.includes(classId)) return denied(res);
  if (!U.isDate(date) || date > U.today()) { req.flash('error', 'Choose a valid date (not in the future).'); return res.redirect('/teacher/attendance?class_id=' + classId); }
  const students = db.prepare('SELECT id FROM students WHERE class_id = ?').all(classId);
  const up = db.prepare(`INSERT INTO attendance(student_id,class_id,date,status,remark,marked_by) VALUES(?,?,?,?,?,?)
    ON CONFLICT(student_id,class_id,date) DO UPDATE SET status = excluded.status, remark = excluded.remark, marked_by = excluded.marked_by`);
  let n = 0;
  db.transaction(() => {
    for (const s of students) {
      const st = req.body['status_' + s.id];
      if (!['present', 'absent', 'late', 'excused'].includes(st)) continue;
      up.run(s.id, classId, date, st, U.str(req.body['remark_' + s.id], 150), req.user.id); n++;
    }
  })();
  audit(req.user.id, 'attendance_marked', `class ${classId} ${date} (${n})`, req.ip);
  req.flash('success', `Attendance saved for ${n} student(s) on ${U.fmtDate(date)}.`);
  res.redirect(`/teacher/attendance?class_id=${classId}&date=${date}`);
});

// ---- Results ------------------------------------------------------------------------------------
const ASSESSMENTS = ['Class test 1', 'Class test 2', 'Mid-term exam', 'End of term exam', 'Mock exam', 'Assignment'];
router.get('/results', (req, res) => {
  const sch = settings();
  const pair = String(req.query.pair || '');
  const [cId, sId] = pair.split(':').map(Number);
  const sel = req.pairs.find(p => p.class_id === cId && p.subject_id === sId) || null;
  if (pair && !sel) return denied(res);
  const f = { pair, year: U.str(req.query.year, 20) || sch.academic_year, term: U.str(req.query.term, 30) || sch.term, assessment: U.str(req.query.assessment, 60) || ASSESSMENTS[0], max: Number(req.query.max) > 0 ? Number(req.query.max) : 100 };
  let students = [];
  if (sel) {
    students = db.prepare(`SELECT s.id, s.student_no, s.full_name, r.score, r.max_score, r.remark FROM students s
      LEFT JOIN results r ON r.student_id = s.id AND r.subject_id = ? AND r.academic_year = ? AND r.term = ? AND r.assessment = ?
      WHERE s.class_id = ? ORDER BY s.full_name`).all(sel.subject_id, f.year, f.term, f.assessment, sel.class_id);
    const existingMax = students.find(s => s.max_score);
    if (existingMax && !req.query.max) f.max = existingMax.max_score;
  }
  res.render('teacher/results', { title: 'Results', pairs: req.pairs, sel, f, students, ASSESSMENTS, TERMS: ['Term 1', 'Term 2', 'Term 3'] });
});
router.post('/results', (req, res) => {
  const [cId, sId] = String(req.body.pair || '').split(':').map(Number);
  if (!access.teacherCanAccessClassSubject(req.teacher.id, cId, sId)) return denied(res);
  const year = U.str(req.body.year, 20), term = U.str(req.body.term, 30), assessment = U.str(req.body.assessment, 60), max = Number(req.body.max);
  const back = `/teacher/results?pair=${cId}:${sId}&year=${encodeURIComponent(year)}&term=${encodeURIComponent(term)}&assessment=${encodeURIComponent(assessment)}&max=${max || 100}`;
  if (!year || !term || !assessment || !(max > 0) || max > 1000) { req.flash('error', 'Fill in the year, term, assessment name and the maximum mark.'); return res.redirect(back); }
  const students = db.prepare('SELECT id FROM students WHERE class_id = ?').all(cId);
  const up = db.prepare(`INSERT INTO results(student_id,class_id,subject_id,academic_year,term,assessment,score,max_score,remark,entered_by) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(student_id,subject_id,academic_year,term,assessment) DO UPDATE SET score=excluded.score, max_score=excluded.max_score, remark=excluded.remark, entered_by=excluded.entered_by, class_id=excluded.class_id, updated_at=CURRENT_TIMESTAMP`);
  let saved = 0; const bad = [];
  db.transaction(() => {
    for (const s of students) {
      const raw = String(req.body['score_' + s.id] ?? '').trim();
      if (raw === '') continue;
      const score = Number(raw);
      if (!Number.isFinite(score) || score < 0 || score > max) { bad.push(s.id); continue; }
      up.run(s.id, cId, sId, year, term, assessment, score, max, U.str(req.body['remark_' + s.id], 200), req.user.id); saved++;
    }
  })();
  audit(req.user.id, 'results_saved', `class ${cId} subject ${sId} ${year} ${term} ${assessment} (${saved})`, req.ip);
  if (bad.length) req.flash('error', `${bad.length} score(s) were not saved because they were not between 0 and ${max}.`);
  req.flash('success', `${saved} result(s) saved.`);
  res.redirect(back);
});

// ---- Materials ----------------------------------------------------------------------------------
router.get('/materials', (req, res) => {
  const rows = req.classIds.length ? db.prepare(`SELECT m.*, c.name AS class_name, s.name AS subject_name FROM materials m JOIN classes c ON c.id = m.class_id
    LEFT JOIN subjects s ON s.id = m.subject_id WHERE m.class_id IN (${inList(req.classIds)}) ORDER BY m.id DESC`).all(...req.classIds) : [];
  res.render('teacher/materials', { title: 'Materials', rows, pairs: req.pairs });
});
router.post('/materials', uploads.single('file'), (req, res) => {
  const [cId, sId] = String(req.body.pair || '').split(':').map(Number);
  const title = U.str(req.body.title, 150), description = U.str(req.body.description, 500);
  if (req.uploadError) req.flash('error', req.uploadError);
  else if (!access.teacherCanAccessClassSubject(req.teacher.id, cId, sId)) req.flash('error', 'Choose one of your classes and subjects.');
  else if (!title) req.flash('error', 'Give the material a title.');
  else if (!req.file) req.flash('error', 'Choose a file to upload.');
  else {
    try {
      const file = uploads.saveDocument(req.file, 'materials');
      db.prepare('INSERT INTO materials(class_id,subject_id,title,description,file,original_name,uploaded_by) VALUES(?,?,?,?,?,?,?)').run(cId, sId, title, description, file, U.str(req.file.originalname, 120), req.user.id);
      audit(req.user.id, 'material_uploaded', title, req.ip);
      req.flash('success', 'Material uploaded. Students in that class can now download it.');
    } catch (e) { req.flash('error', e.message); }
  }
  res.redirect('/teacher/materials');
});
router.post('/materials/:id/delete', (req, res) => {
  const m = db.prepare('SELECT * FROM materials WHERE id = ?').get(req.params.id);
  if (!m || !req.classIds.includes(m.class_id)) return denied(res);
  db.prepare('DELETE FROM materials WHERE id = ?').run(m.id);
  uploads.remove('materials', m.file);
  req.flash('success', 'Material deleted.');
  res.redirect('/teacher/materials');
});

// ---- Own profile (limited fields; subjects, classes and email are managed by the admin) ------------
router.get('/profile', (req, res) => {
  const t = db.prepare('SELECT * FROM teachers WHERE id = ?').get(req.teacher.id);
  res.render('teacher/profile', { title: 'Profile', t, assignments: req.pairs });
});
router.post('/profile', uploads.single('photo'), (req, res) => {
  if (req.uploadError) { req.flash('error', req.uploadError); return res.redirect('/teacher/profile'); }
  let photo = null;
  try { photo = uploads.saveImage(req.file, 'teachers'); } catch (e) { req.flash('error', e.message); return res.redirect('/teacher/profile'); }
  db.prepare('UPDATE teachers SET phone = ?, bio = ?, photo = COALESCE(?, photo) WHERE id = ?').run(U.str(req.body.phone, 30), U.str(req.body.bio, 1200), photo, req.teacher.id);
  if (photo) uploads.remove('teachers', req.teacher.photo);
  req.flash('success', 'Profile updated.');
  res.redirect('/teacher/profile');
});

module.exports = router;
