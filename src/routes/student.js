'use strict';
const express = require('express');
const { db, feeSummary } = require('../db');
const access = require('../access');
const paystack = require('../paystack');
const U = require('../util');

const router = express.Router();

router.use((req, res, next) => {
  const s = db.prepare(`SELECT s.*, c.name AS class_name, c.schedule, p.name AS programme_name FROM students s
    LEFT JOIN classes c ON c.id = s.class_id LEFT JOIN programmes p ON p.id = c.programme_id WHERE s.user_id = ?`).get(req.user.id);
  if (!s) return res.status(403).render('errors/error', { title: 'No student record', code: 403, message: 'Your account has no student record. Please contact the school office.' });
  req.student = s;
  res.locals.student = s;
  next();
});

const announcements = (s, limit = 50) => db.prepare(`SELECT * FROM announcements WHERE audience IN ('all','students') AND (class_id IS NULL OR class_id = ?) ORDER BY id DESC LIMIT ?`).all(s.class_id || 0, limit);

router.get('/', (req, res) => {
  const s = req.student;
  const att = { present: 0, absent: 0, late: 0, excused: 0 };
  db.prepare('SELECT status, COUNT(*) c FROM attendance WHERE student_id = ? GROUP BY status').all(s.id).forEach(a => { att[a.status] = a.c; });
  const total = att.present + att.absent + att.late + att.excused;
  const results = db.prepare('SELECT score, max_score FROM results WHERE student_id = ?').all(s.id);
  const avg = results.length ? results.reduce((a, r) => a + (r.score / r.max_score) * 100, 0) / results.length : null;
  res.render('student/dashboard', {
    title: 'Dashboard', fees: feeSummary(s.id), att, attPct: total ? Math.round(((att.present + att.late) / total) * 100) : null,
    resultCount: results.length, avg: avg === null ? null : Math.round(avg * 10) / 10,
    avgGrade: avg === null ? null : U.gradeFor(avg).grade, announcements: announcements(s, 4)
  });
});

router.get('/profile', (req, res) => res.render('student/profile', { title: 'Profile' }));

router.get('/subjects', (req, res) => {
  const s = req.student;
  res.render('student/subjects', {
    title: 'Subjects',
    subjects: s.class_id ? db.prepare(`SELECT sub.name, sub.code, GROUP_CONCAT(t.full_name, ', ') AS teachers FROM teacher_assignments ta
      JOIN subjects sub ON sub.id = ta.subject_id JOIN teachers t ON t.id = ta.teacher_id WHERE ta.class_id = ? GROUP BY sub.id ORDER BY sub.name`).all(s.class_id) : [],
    materials: s.class_id ? db.prepare(`SELECT m.*, sub.name AS subject_name FROM materials m LEFT JOIN subjects sub ON sub.id = m.subject_id WHERE m.class_id = ? ORDER BY m.id DESC`).all(s.class_id) : []
  });
});

router.get('/results', (req, res) => {
  const rows = db.prepare(`SELECT r.*, sub.name AS subject FROM results r JOIN subjects sub ON sub.id = r.subject_id WHERE r.student_id = ?
    ORDER BY r.academic_year DESC, r.term, r.assessment, sub.name`).all(req.student.id);
  const groups = [];
  for (const r of rows) {
    const key = `${r.academic_year} – ${r.term}`;
    let g = groups.find(x => x.key === key);
    if (!g) groups.push(g = { key, rows: [] });
    g.rows.push({ ...r, ...U.gradeFor(r.score, r.max_score) });
  }
  groups.forEach(g => { g.avg = Math.round((g.rows.reduce((a, r) => a + r.pct, 0) / g.rows.length) * 10) / 10; g.avgGrade = U.gradeFor(g.avg).grade; });
  res.render('student/results', { title: 'Results', groups, scale: U.GRADE_SCALE });
});

router.get('/attendance', (req, res) => {
  const records = db.prepare('SELECT a.date, a.status, a.remark, c.name AS class_name FROM attendance a JOIN classes c ON c.id = a.class_id WHERE a.student_id = ? ORDER BY a.date DESC LIMIT 120').all(req.student.id);
  const att = { present: 0, absent: 0, late: 0, excused: 0 };
  db.prepare('SELECT status, COUNT(*) c FROM attendance WHERE student_id = ? GROUP BY status').all(req.student.id).forEach(a => { att[a.status] = a.c; });
  const total = att.present + att.absent + att.late + att.excused;
  res.render('student/attendance', { title: 'Attendance', records, att, total, pct: total ? Math.round(((att.present + att.late) / total) * 100) : null });
});

router.get('/fees', (req, res) => {
  const fees = feeSummary(req.student.id);
  res.render('student/fees', {
    title: 'Fees', fees, payable: fees.rows.filter(r => r.balance > 0),
    charges: db.prepare('SELECT * FROM charges WHERE student_id = ? ORDER BY id DESC').all(req.student.id),
    gateway: paystack.live() ? 'live' : paystack.testGatewayAllowed() ? 'test' : 'off'
  });
});
router.get('/payments', (req, res) => {
  res.render('student/payments', { title: 'Payment history', rows: db.prepare('SELECT * FROM payments WHERE student_id = ? ORDER BY id DESC').all(req.student.id) });
});
router.get('/receipts', (req, res) => {
  res.render('student/receipts', { title: 'Receipts', rows: db.prepare("SELECT * FROM payments WHERE student_id = ? AND status = 'success' AND receipt_no IS NOT NULL ORDER BY paid_at DESC, id DESC").all(req.student.id) });
});
router.get('/announcements', (req, res) => res.render('student/announcements', { title: 'Announcements', rows: announcements(req.student) }));

module.exports = router;
