'use strict';
const express = require('express');
const { db, settings } = require('../../db');
const finance = require('../../finance');
const U = require('../../util');

const router = express.Router();
const ALL = ['admin', 'bursar'];

// Each report = title + which filters it understands + a run() that returns table data.
// To add a report later, add one entry here; the list page, filters, print view and CSV export come for free.
const REPORTS = {
  registrations: {
    title: 'Student registration report', description: 'Students registered in a date range.', roles: ['admin'], filters: ['from', 'to', 'class'],
    run(f) {
      const where = [], p = [];
      if (f.from) { where.push('s.registered_at >= ?'); p.push(f.from); }
      if (f.to) { where.push('s.registered_at <= ?'); p.push(f.to); }
      if (f.class) { where.push('s.class_id = ?'); p.push(f.class); }
      const rows = db.prepare(`SELECT s.student_no, s.full_name, s.gender, s.phone, s.guardian_name, s.guardian_phone, c.name AS cls, s.registered_at
        FROM students s LEFT JOIN classes c ON c.id = s.class_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.registered_at DESC, s.id DESC`).all(...p);
      return { headers: ['Student ID', 'Name', 'Gender', 'Phone', 'Guardian', 'Guardian phone', 'Class', 'Registered'],
        rows: rows.map(r => [r.student_no, r.full_name, r.gender || '', r.phone, r.guardian_name, r.guardian_phone, r.cls || '', r.registered_at]),
        summary: [`${rows.length} student(s) registered`] };
    }
  },
  payments: {
    title: 'Payment report', description: 'All payments with totals by category and method.', roles: ALL, filters: ['from', 'to', 'category', 'method', 'status'],
    run(f) {
      const where = [], p = [];
      if (f.from) { where.push('date(COALESCE(p.paid_at, p.created_at)) >= ?'); p.push(f.from); }
      if (f.to) { where.push('date(COALESCE(p.paid_at, p.created_at)) <= ?'); p.push(f.to); }
      if (U.CATEGORIES.includes(f.category)) { where.push('p.category = ?'); p.push(f.category); }
      if (f.method) { where.push('p.method = ?'); p.push(f.method); }
      if (['pending', 'success', 'failed'].includes(f.status)) { where.push('p.status = ?'); p.push(f.status); }
      const rows = db.prepare(`SELECT p.*, s.full_name, s.student_no FROM payments p JOIN students s ON s.id = p.student_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY COALESCE(p.paid_at, p.created_at) DESC`).all(...p);
      const ok = rows.filter(r => r.status === 'success');
      const byCat = {}; ok.forEach(r => { byCat[r.category] = (byCat[r.category] || 0) + r.amount; });
      return {
        headers: ['Date', 'Receipt no.', 'Student ID', 'Student', 'Type', 'Method', 'Transaction ID', 'Amount (GHS)', 'Status'],
        rows: rows.map(r => [r.paid_at || r.created_at, r.receipt_no || '', r.student_no, r.full_name, U.CATEGORY_LABEL[r.category], r.method, r.transaction_id, U.toCedis(r.amount), r.status]),
        summary: [`Total received: ${U.ghs(ok.reduce((a, r) => a + r.amount, 0))} from ${ok.length} successful payment(s)`,
          ...Object.entries(byCat).map(([c, v]) => `${U.CATEGORY_LABEL[c]}: ${U.ghs(v)}`)]
      };
    }
  },
  outstanding: {
    title: 'Outstanding fees report', description: 'Students who still owe fees, largest balance first.', roles: ALL, filters: ['class'],
    run(f) {
      const rows = finance.outstandingStudents({ classId: f.class || null });
      return { headers: ['Student ID', 'Name', 'Class', 'Phone', 'Guardian phone', 'Charged (GHS)', 'Paid (GHS)', 'Balance (GHS)'],
        rows: rows.map(r => [r.student_no, r.full_name, r.class_name || '', r.phone, r.guardian_phone, U.toCedis(r.charged), U.toCedis(r.paid), U.toCedis(r.balance)]),
        summary: [`${rows.length} student(s) owe a total of ${U.ghs(rows.reduce((a, r) => a + r.balance, 0))}`] };
    }
  },
  students: {
    title: 'Student list', description: 'Class list with contact details and account status.', roles: ALL, filters: ['class', 'status'],
    run(f) {
      const where = [], p = [];
      if (f.class) { where.push('s.class_id = ?'); p.push(f.class); }
      if (f.status === 'active' || f.status === 'inactive') { where.push('u.active = ?'); p.push(f.status === 'active' ? 1 : 0); }
      const rows = db.prepare(`SELECT s.student_no, s.full_name, s.gender, s.phone, s.guardian_name, s.guardian_phone, c.name AS cls, u.active
        FROM students s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN classes c ON c.id = s.class_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.name, s.full_name`).all(...p);
      return { headers: ['Student ID', 'Name', 'Gender', 'Class', 'Phone', 'Guardian', 'Guardian phone', 'Account'],
        rows: rows.map(r => [r.student_no, r.full_name, r.gender || '', r.cls || '', r.phone, r.guardian_name, r.guardian_phone, r.active ? 'Active' : 'Inactive']),
        summary: [`${rows.length} student(s)`] };
    }
  },
  teachers: {
    title: 'Teacher list', description: 'Teachers with their subjects and classes.', roles: ['admin'], filters: [],
    run() {
      const rows = db.prepare(`SELECT t.full_name, t.email, t.phone, t.qualification, u.active,
        (SELECT GROUP_CONCAT(DISTINCT sub.name) FROM teacher_assignments ta JOIN subjects sub ON sub.id = ta.subject_id WHERE ta.teacher_id = t.id) AS subjects,
        (SELECT GROUP_CONCAT(DISTINCT c.name) FROM teacher_assignments ta JOIN classes c ON c.id = ta.class_id WHERE ta.teacher_id = t.id) AS classes
        FROM teachers t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.full_name`).all();
      return { headers: ['Name', 'Email', 'Phone', 'Qualification', 'Subjects', 'Classes', 'Account'],
        rows: rows.map(r => [r.full_name, r.email, r.phone, r.qualification, r.subjects || '', r.classes || '', r.active ? 'Active' : 'Inactive']),
        summary: [`${rows.length} teacher(s)`] };
    }
  },
  attendance: {
    title: 'Attendance report', description: 'Attendance totals per student for a class and date range.', roles: ['admin'], filters: ['from', 'to', 'class'],
    run(f) {
      const where = [], p = [];
      if (f.from) { where.push('a.date >= ?'); p.push(f.from); }
      if (f.to) { where.push('a.date <= ?'); p.push(f.to); }
      if (f.class) { where.push('a.class_id = ?'); p.push(f.class); }
      const rows = db.prepare(`SELECT s.student_no, s.full_name, c.name AS cls,
          SUM(a.status='present') AS present, SUM(a.status='late') AS late, SUM(a.status='absent') AS absent, SUM(a.status='excused') AS excused, COUNT(*) AS total
        FROM attendance a JOIN students s ON s.id = a.student_id JOIN classes c ON c.id = a.class_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} GROUP BY s.id, c.id ORDER BY c.name, s.full_name`).all(...p);
      return { headers: ['Student ID', 'Name', 'Class', 'Present', 'Late', 'Absent', 'Excused', 'Days marked', 'Attendance %'],
        rows: rows.map(r => [r.student_no, r.full_name, r.cls, r.present, r.late, r.absent, r.excused, r.total, r.total ? Math.round(((r.present + r.late) / r.total) * 100) + '%' : '']),
        summary: [`${rows.length} student record(s). Attendance % counts present and late as attended.`] };
    }
  },
  results: {
    title: 'Academic / results report', description: 'Scores and grades by class, subject, term and year.', roles: ['admin'], filters: ['class', 'subject', 'term', 'year'],
    run(f) {
      const where = [], p = [];
      if (f.class) { where.push('r.class_id = ?'); p.push(f.class); }
      if (f.subject) { where.push('r.subject_id = ?'); p.push(f.subject); }
      if (f.term) { where.push('r.term = ?'); p.push(f.term); }
      if (f.year) { where.push('r.academic_year = ?'); p.push(f.year); }
      const rows = db.prepare(`SELECT s.student_no, s.full_name, c.name AS cls, sub.name AS subject, r.academic_year, r.term, r.assessment, r.score, r.max_score, r.remark
        FROM results r JOIN students s ON s.id = r.student_id JOIN classes c ON c.id = r.class_id JOIN subjects sub ON sub.id = r.subject_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.name, s.full_name, sub.name`).all(...p);
      return { headers: ['Student ID', 'Name', 'Class', 'Subject', 'Year', 'Term', 'Assessment', 'Score', 'Out of', 'Grade', 'Remark'],
        rows: rows.map(r => [r.student_no, r.full_name, r.cls, r.subject, r.academic_year, r.term, r.assessment, r.score, r.max_score, U.gradeFor(r.score, r.max_score).grade, r.remark]),
        summary: [`${rows.length} result(s)`] };
    }
  }
};

const allowed = req => Object.entries(REPORTS).filter(([, r]) => r.roles.includes(req.user.role));

router.get('/', (req, res) => {
  res.render('admin/reports', { title: 'Reports', reports: allowed(req).map(([key, r]) => ({ key, ...r })) });
});

router.get('/:name', (req, res) => {
  const rep = REPORTS[req.params.name];
  if (!rep || !rep.roles.includes(req.user.role)) return res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'Report not found.' });
  const q = req.query;
  const f = {
    from: U.isDate(q.from) ? q.from : '', to: U.isDate(q.to) ? q.to : '', class: U.intOrNull(q.class) || '', subject: U.intOrNull(q.subject) || '',
    category: U.str(q.category, 20), method: U.str(q.method, 30), status: U.str(q.status, 12), term: U.str(q.term, 30), year: U.str(q.year, 20)
  };
  const data = rep.run(f);
  if (q.format === 'csv') {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${req.params.name}-report-${U.today()}.csv"`, 'Cache-Control': 'no-store' });
    return res.send(U.toCsv(data.headers, data.rows));
  }
  res.render('admin/report', {
    title: rep.title, rep, key: req.params.name, data, f,
    classes: db.prepare('SELECT id, name FROM classes ORDER BY name').all(),
    subjects: db.prepare('SELECT id, name FROM subjects ORDER BY name').all(),
    years: db.prepare('SELECT DISTINCT academic_year FROM results ORDER BY academic_year DESC').all().map(r => r.academic_year),
    METHODS: ['Cash', 'Mobile Money', 'Bank transfer', 'Cheque', 'Card'],
    generated: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  });
});

module.exports = router;
