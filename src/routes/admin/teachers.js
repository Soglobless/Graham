'use strict';
const express = require('express');
const { db, audit } = require('../../db');
const accounts = require('../../accounts');
const uploads = require('../../uploads');
const U = require('../../util');

const router = express.Router();

const getTeacher = id => db.prepare('SELECT t.*, u.active, u.username, u.last_login FROM teachers t LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ?').get(id);
const notFound = res => res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'Teacher not found.' });
const subjectList = () => db.prepare('SELECT * FROM subjects ORDER BY name').all();
const classList = () => db.prepare('SELECT id, name FROM classes WHERE active = 1 ORDER BY name').all();

router.get('/', (req, res) => {
  const q = U.str(req.query.q, 80), status = ['active', 'inactive'].includes(req.query.status) ? req.query.status : '';
  const where = [], params = [];
  if (q) { const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`; where.push("(t.full_name LIKE ? ESCAPE '\\' OR t.subject_summary LIKE ? ESCAPE '\\' OR t.email LIKE ? ESCAPE '\\' OR t.phone LIKE ? ESCAPE '\\')"); params.push(like, like, like, like); }
  if (status) { where.push('u.active = ?'); params.push(status === 'active' ? 1 : 0); }
  const rows = db.prepare(`SELECT t.*, u.active, (SELECT COUNT(DISTINCT class_id) FROM teacher_assignments WHERE teacher_id = t.id) AS class_count
    FROM teachers t LEFT JOIN users u ON u.id = t.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.full_name`).all(...params);
  res.render('admin/teachers', { title: 'Teachers', rows, filters: { q, status } });
});

function readForm(b) {
  const f = {
    full_name: U.str(b.full_name, 120), email: U.str(b.email, 120), phone: U.str(b.phone, 30),
    subject_summary: U.str(b.subject_summary, 150), qualification: U.str(b.qualification, 200),
    bio: U.str(b.bio, 1200), show_public: b.show_public === '1' ? 1 : 0
  };
  const err = !f.full_name ? "Enter the teacher's full name."
    : !U.isEmail(f.email) ? 'Enter a valid email address (the teacher logs in with it).'
    : null;
  return { f, err };
}

router.get('/new', (req, res) => res.render('admin/teacher-form', { title: 'Add teacher', teacher: null, form: { show_public: 1 } }));
router.post('/', uploads.single('photo'), (req, res) => {
  const { f, err } = readForm(req.body);
  const back = msg => { res.flashNow('error', msg); return res.status(400).render('admin/teacher-form', { title: 'Add teacher', teacher: null, form: f }); };
  if (req.uploadError) return back(req.uploadError);
  if (err) return back(err);
  if (db.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(f.email, f.email)) return back('A user with that email address already exists.');
  let photo = null;
  try { photo = uploads.saveImage(req.file, 'teachers'); } catch (e) { return back(e.message); }
  try {
    const out = db.transaction(() => {
      const acct = accounts.createUser({ username: f.email, email: f.email, full_name: f.full_name, role: 'teacher' });
      const r = db.prepare('INSERT INTO teachers(user_id,full_name,subject_summary,qualification,bio,phone,email,photo,show_public) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(acct.id, f.full_name, f.subject_summary, f.qualification, f.bio, f.phone, f.email, photo, f.show_public);
      return { id: r.lastInsertRowid, password: acct.password };
    })();
    audit(req.user.id, 'teacher_created', f.email, req.ip);
    req.session.newCreds = { teacherId: out.id, username: f.email, password: out.password, name: f.full_name };
    req.flash('success', `${f.full_name} has been added. Now assign their classes and subjects below.`);
    res.redirect('/admin/teachers/' + out.id);
  } catch (e) { uploads.remove('teachers', photo); throw e; }
});

router.get('/:id', (req, res) => {
  const t = getTeacher(req.params.id);
  if (!t) return notFound(res);
  const creds = req.session.newCreds && req.session.newCreds.teacherId === t.id ? req.session.newCreds : null;
  if (creds) delete req.session.newCreds;
  const assignments = db.prepare(`SELECT ta.id, c.name AS class_name, c.id AS class_id, s.name AS subject_name
    FROM teacher_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    WHERE ta.teacher_id = ? ORDER BY c.name, s.name`).all(t.id);
  res.render('admin/teacher-show', { title: t.full_name, t, creds, assignments, classes: classList(), subjects: subjectList() });
});

router.get('/:id/edit', (req, res) => {
  const t = getTeacher(req.params.id);
  if (!t) return notFound(res);
  res.render('admin/teacher-form', { title: 'Edit teacher', teacher: t, form: t });
});
router.post('/:id', uploads.single('photo'), (req, res) => {
  const t = getTeacher(req.params.id);
  if (!t) return notFound(res);
  const { f, err } = readForm(req.body);
  const back = msg => { res.flashNow('error', msg); return res.status(400).render('admin/teacher-form', { title: 'Edit teacher', teacher: t, form: f }); };
  if (req.uploadError) return back(req.uploadError);
  if (err) return back(err);
  if (db.prepare('SELECT 1 FROM users WHERE (username = ? OR email = ?) AND id <> ?').get(f.email, f.email, t.user_id || 0)) return back('Another user already uses that email address.');
  let photo = null;
  try { photo = uploads.saveImage(req.file, 'teachers'); } catch (e) { return back(e.message); }
  db.transaction(() => {
    db.prepare('UPDATE teachers SET full_name=?,subject_summary=?,qualification=?,bio=?,phone=?,email=?,show_public=?,photo=COALESCE(?,photo) WHERE id=?')
      .run(f.full_name, f.subject_summary, f.qualification, f.bio, f.phone, f.email, f.show_public, photo, t.id);
    if (t.user_id) db.prepare('UPDATE users SET full_name = ?, email = ?, username = ? WHERE id = ?').run(f.full_name, f.email, f.email, t.user_id);
  })();
  if (photo) uploads.remove('teachers', t.photo);
  audit(req.user.id, 'teacher_updated', f.email, req.ip);
  req.flash('success', 'Teacher profile updated.');
  res.redirect('/admin/teachers/' + t.id);
});

router.post('/:id/status', (req, res) => {
  const t = getTeacher(req.params.id);
  if (!t || !t.user_id) return notFound(res);
  const active = req.body.active === '1';
  accounts.setActive(t.user_id, active);
  audit(req.user.id, active ? 'teacher_activated' : 'teacher_deactivated', t.email, req.ip);
  req.flash('success', `${t.full_name}'s account has been ${active ? 'activated' : 'deactivated'}.`);
  res.redirect('/admin/teachers/' + t.id);
});
router.post('/:id/reset-password', (req, res) => {
  const t = getTeacher(req.params.id);
  if (!t || !t.user_id) return notFound(res);
  const password = accounts.resetPassword(t.user_id);
  audit(req.user.id, 'teacher_password_reset', t.email, req.ip);
  req.session.newCreds = { teacherId: t.id, username: t.username, password, name: t.full_name };
  req.flash('success', 'A new temporary password has been generated.');
  res.redirect('/admin/teachers/' + t.id);
});

// Assign a class + subject. A teacher only ever sees classes/subjects they are assigned to.
router.post('/:id/assignments', (req, res) => {
  const t = getTeacher(req.params.id);
  if (!t) return notFound(res);
  const classId = U.intOrNull(req.body.class_id), subjectId = U.intOrNull(req.body.subject_id);
  if (!classId || !subjectId || !db.prepare('SELECT 1 FROM classes WHERE id = ?').get(classId) || !db.prepare('SELECT 1 FROM subjects WHERE id = ?').get(subjectId)) {
    req.flash('error', 'Choose a class and a subject.');
  } else {
    const r = db.prepare('INSERT OR IGNORE INTO teacher_assignments(teacher_id,class_id,subject_id) VALUES(?,?,?)').run(t.id, classId, subjectId);
    req.flash(r.changes ? 'success' : 'info', r.changes ? 'Assignment added.' : 'That assignment already exists.');
    if (r.changes) audit(req.user.id, 'teacher_assigned', `${t.email} class ${classId} subject ${subjectId}`, req.ip);
  }
  res.redirect('/admin/teachers/' + t.id);
});
router.post('/:id/assignments/:aid/delete', (req, res) => {
  const t = getTeacher(req.params.id);
  if (!t) return notFound(res);
  db.prepare('DELETE FROM teacher_assignments WHERE id = ? AND teacher_id = ?').run(req.params.aid, t.id);
  req.flash('success', 'Assignment removed.');
  res.redirect('/admin/teachers/' + t.id);
});

module.exports = router;
