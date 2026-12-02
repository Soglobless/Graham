'use strict';
const express = require('express');
const { db, audit, settings } = require('../../db');
const U = require('../../util');

const router = express.Router();

const programmeList = () => db.prepare('SELECT * FROM programmes ORDER BY active DESC, name').all();
const notFound = (res, what = 'Page') => res.status(404).render('errors/error', { title: 'Not found', code: 404, message: `${what} not found.` });

// ---- Programmes (public courses with their fees) -----------------------------------
router.get('/programmes', (req, res) => {
  res.render('admin/programmes', { title: 'Programmes', programmes: programmeList(), tab: 'programmes' });
});
router.get('/programmes/new', (req, res) => res.render('admin/programme-form', { title: 'Add programme', p: null, form: { active: 1 }, tab: 'programmes' }));
function readProgramme(b) {
  const fees = { registration_fee: U.toPesewas(b.registration_fee || '0'), tuition_fee: U.toPesewas(b.tuition_fee || '0'), exam_fee: U.toPesewas(b.exam_fee || '0') };
  const f = { name: U.str(b.name, 100), description: U.str(b.description, 1500), duration: U.str(b.duration, 60), active: b.active === '1' ? 1 : 0, ...fees };
  const err = !f.name ? 'Enter a programme name.' : Object.values(fees).some(v => v === null) ? 'Fees must be valid amounts, for example 1500 or 1500.50.' : null;
  return { f, err };
}
function uniqueSlug(name, exceptId = 0) {
  const base = U.slugify(name); let slug = base, i = 2;
  while (db.prepare('SELECT 1 FROM programmes WHERE slug = ? AND id <> ?').get(slug, exceptId)) slug = `${base}-${i++}`;
  return slug;
}
router.post('/programmes', (req, res) => {
  const { f, err } = readProgramme(req.body);
  if (err) { res.flashNow('error', err); return res.status(400).render('admin/programme-form', { title: 'Add programme', p: null, form: req.body, tab: 'programmes' }); }
  db.prepare('INSERT INTO programmes(name,slug,description,duration,registration_fee,tuition_fee,exam_fee,active) VALUES(?,?,?,?,?,?,?,?)')
    .run(f.name, uniqueSlug(f.name), f.description, f.duration, f.registration_fee, f.tuition_fee, f.exam_fee, f.active);
  audit(req.user.id, 'programme_created', f.name, req.ip);
  req.flash('success', 'Programme added.');
  res.redirect('/admin/classes/programmes');
});
router.get('/programmes/:id/edit', (req, res) => {
  const p = db.prepare('SELECT * FROM programmes WHERE id = ?').get(req.params.id);
  if (!p) return notFound(res, 'Programme');
  res.render('admin/programme-form', { title: 'Edit programme', p, form: { ...p, registration_fee: U.toCedis(p.registration_fee), tuition_fee: U.toCedis(p.tuition_fee), exam_fee: U.toCedis(p.exam_fee) }, tab: 'programmes' });
});
router.post('/programmes/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM programmes WHERE id = ?').get(req.params.id);
  if (!p) return notFound(res, 'Programme');
  const { f, err } = readProgramme(req.body);
  if (err) { res.flashNow('error', err); return res.status(400).render('admin/programme-form', { title: 'Edit programme', p, form: req.body, tab: 'programmes' }); }
  db.prepare('UPDATE programmes SET name=?,slug=?,description=?,duration=?,registration_fee=?,tuition_fee=?,exam_fee=?,active=? WHERE id=?')
    .run(f.name, uniqueSlug(f.name, p.id), f.description, f.duration, f.registration_fee, f.tuition_fee, f.exam_fee, f.active, p.id);
  audit(req.user.id, 'programme_updated', f.name, req.ip);
  req.flash('success', 'Programme updated. Fee changes apply to students registered from now on; existing students keep their charges.');
  res.redirect('/admin/classes/programmes');
});

// ---- Subjects -------------------------------------------------------------------------
router.get('/subjects', (req, res) => {
  const subjects = db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM teacher_assignments WHERE subject_id = s.id) AS uses FROM subjects s ORDER BY s.name`).all();
  res.render('admin/subjects', { title: 'Subjects', subjects, tab: 'subjects' });
});
router.post('/subjects', (req, res) => {
  const name = U.str(req.body.name, 80), code = U.str(req.body.code, 12);
  if (!name) req.flash('error', 'Enter a subject name.');
  else if (db.prepare('SELECT 1 FROM subjects WHERE name = ?').get(name)) req.flash('error', 'That subject already exists.');
  else { db.prepare('INSERT INTO subjects(name, code) VALUES(?,?)').run(name, code); req.flash('success', 'Subject added.'); }
  res.redirect('/admin/classes/subjects');
});
router.post('/subjects/:id/delete', (req, res) => {
  const used = db.prepare('SELECT (SELECT COUNT(*) FROM teacher_assignments WHERE subject_id = ?) + (SELECT COUNT(*) FROM results WHERE subject_id = ?) AS n').get(req.params.id, req.params.id).n;
  if (used) req.flash('error', 'This subject is in use (assigned to a teacher or has results) and cannot be deleted.');
  else { db.prepare('DELETE FROM subjects WHERE id = ?').run(req.params.id); req.flash('success', 'Subject deleted.'); }
  res.redirect('/admin/classes/subjects');
});

// ---- Classes --------------------------------------------------------------------------
router.get('/', (req, res) => {
  const q = U.str(req.query.q, 80);
  const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`;
  const rows = db.prepare(`SELECT c.*, p.name AS programme_name,
      (SELECT COUNT(*) FROM students WHERE class_id = c.id) AS student_count,
      (SELECT COUNT(DISTINCT teacher_id) FROM teacher_assignments WHERE class_id = c.id) AS teacher_count
    FROM classes c LEFT JOIN programmes p ON p.id = c.programme_id
    ${q ? "WHERE c.name LIKE ? ESCAPE '\\'" : ''} ORDER BY c.active DESC, c.name`).all(...(q ? [like] : []));
  res.render('admin/classes', { title: 'Classes', rows, q, tab: 'classes' });
});
router.get('/new', (req, res) => res.render('admin/class-form', { title: 'Add class', c: null, form: { academic_year: settings().academic_year, active: 1 }, programmes: programmeList().filter(p => p.active), tab: 'classes' }));
function readClass(b) {
  const f = { name: U.str(b.name, 100), programme_id: U.intOrNull(b.programme_id), schedule: U.str(b.schedule, 150), room: U.str(b.room, 60), academic_year: U.str(b.academic_year, 20), active: b.active === '1' ? 1 : 0 };
  const err = !f.name ? 'Enter a class name.' : f.programme_id && !db.prepare('SELECT 1 FROM programmes WHERE id = ?').get(f.programme_id) ? 'Choose a valid programme.' : null;
  return { f, err };
}
router.post('/', (req, res) => {
  const { f, err } = readClass(req.body);
  if (err) { res.flashNow('error', err); return res.status(400).render('admin/class-form', { title: 'Add class', c: null, form: f, programmes: programmeList().filter(p => p.active), tab: 'classes' }); }
  const r = db.prepare('INSERT INTO classes(name,programme_id,schedule,room,academic_year,active) VALUES(?,?,?,?,?,?)').run(f.name, f.programme_id, f.schedule, f.room, f.academic_year, f.active);
  audit(req.user.id, 'class_created', f.name, req.ip);
  req.flash('success', 'Class created.');
  res.redirect('/admin/classes/' + r.lastInsertRowid);
});
router.get('/:id', (req, res) => {
  const c = db.prepare('SELECT c.*, p.name AS programme_name FROM classes c LEFT JOIN programmes p ON p.id = c.programme_id WHERE c.id = ?').get(req.params.id);
  if (!c) return notFound(res, 'Class');
  res.render('admin/class-show', {
    title: c.name, c, tab: 'classes',
    students: db.prepare('SELECT s.id, s.student_no, s.full_name, s.phone FROM students s WHERE s.class_id = ? ORDER BY s.full_name').all(c.id),
    teachers: db.prepare(`SELECT t.id, t.full_name, GROUP_CONCAT(sub.name, ', ') AS subjects FROM teacher_assignments ta
      JOIN teachers t ON t.id = ta.teacher_id JOIN subjects sub ON sub.id = ta.subject_id WHERE ta.class_id = ? GROUP BY t.id ORDER BY t.full_name`).all(c.id)
  });
});
router.get('/:id/edit', (req, res) => {
  const c = db.prepare('SELECT * FROM classes WHERE id = ?').get(req.params.id);
  if (!c) return notFound(res, 'Class');
  res.render('admin/class-form', { title: 'Edit class', c, form: c, programmes: programmeList(), tab: 'classes' });
});
router.post('/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM classes WHERE id = ?').get(req.params.id);
  if (!c) return notFound(res, 'Class');
  const { f, err } = readClass(req.body);
  if (err) { res.flashNow('error', err); return res.status(400).render('admin/class-form', { title: 'Edit class', c, form: f, programmes: programmeList(), tab: 'classes' }); }
  db.prepare('UPDATE classes SET name=?,programme_id=?,schedule=?,room=?,academic_year=?,active=? WHERE id=?').run(f.name, f.programme_id, f.schedule, f.room, f.academic_year, f.active, c.id);
  audit(req.user.id, 'class_updated', f.name, req.ip);
  req.flash('success', 'Class updated.');
  res.redirect('/admin/classes/' + c.id);
});

module.exports = router;
