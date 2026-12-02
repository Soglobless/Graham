'use strict';
const express = require('express');
const { db } = require('../../db');
const finance = require('../../finance');
const U = require('../../util');

const router = express.Router();

router.get('/', (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const stats = {
    students: db.prepare('SELECT COUNT(*) c FROM students s JOIN users u ON u.id = s.user_id WHERE u.active = 1').get().c,
    teachers: db.prepare('SELECT COUNT(*) c FROM teachers t JOIN users u ON u.id = t.user_id WHERE u.active = 1').get().c,
    classes: db.prepare('SELECT COUNT(*) c FROM classes WHERE active = 1').get().c,
    programmes: db.prepare('SELECT COUNT(*) c FROM programmes WHERE active = 1').get().c,
    collected: finance.totalCollected(),
    outstanding: finance.totalOutstanding(),
    pending: db.prepare("SELECT COUNT(*) c FROM payments WHERE status = 'pending'").get().c,
    newApplications: db.prepare("SELECT COUNT(*) c FROM applications WHERE status = 'new'").get().c,
    unreadMessages: db.prepare('SELECT COUNT(*) c FROM contact_messages WHERE is_read = 0').get().c
  };
  const recentStudents = db.prepare(`SELECT s.id, s.student_no, s.full_name, s.registered_at, c.name AS class_name
    FROM students s LEFT JOIN classes c ON c.id = s.class_id ORDER BY s.id DESC LIMIT 5`).all();
  const recentPayments = db.prepare(`SELECT p.id, p.receipt_no, p.amount, p.category, p.method, p.paid_at, s.full_name, s.student_no
    FROM payments p JOIN students s ON s.id = p.student_id WHERE p.status = 'success' ORDER BY p.paid_at DESC, p.id DESC LIMIT 5`).all();
  const monthly = finance.monthlyCollections(6);
  res.render('admin/dashboard', {
    title: 'Dashboard', stats, recentStudents, recentPayments, monthly,
    maxMonth: Math.max(1, ...monthly.map(m => m.total)), isAdmin
  });
});

// Global search across students, teachers, classes, payments and receipts.
router.get('/search', (req, res) => {
  const q = U.str(req.query.q, 80);
  const isAdmin = req.user.role === 'admin';
  const out = { students: [], teachers: [], classes: [], payments: [] };
  if (q.length >= 2) {
    const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`;
    out.students = db.prepare(`SELECT s.id, s.student_no, s.full_name, s.phone, c.name AS class_name FROM students s LEFT JOIN classes c ON c.id = s.class_id
      WHERE s.full_name LIKE ? ESCAPE '\\' OR s.student_no LIKE ? ESCAPE '\\' OR s.phone LIKE ? ESCAPE '\\' OR s.guardian_name LIKE ? ESCAPE '\\' ORDER BY s.full_name LIMIT 15`).all(like, like, like, like);
    out.payments = db.prepare(`SELECT p.id, p.reference, p.receipt_no, p.amount, p.status, p.category, p.created_at, s.full_name, s.student_no
      FROM payments p JOIN students s ON s.id = p.student_id
      WHERE p.reference LIKE ? ESCAPE '\\' OR p.receipt_no LIKE ? ESCAPE '\\' OR p.transaction_id LIKE ? ESCAPE '\\' OR s.full_name LIKE ? ESCAPE '\\' OR s.student_no LIKE ? ESCAPE '\\'
      ORDER BY p.id DESC LIMIT 15`).all(like, like, like, like, like);
    if (isAdmin) {
      out.teachers = db.prepare("SELECT id, full_name, subject_summary, email FROM teachers WHERE full_name LIKE ? ESCAPE '\\' OR subject_summary LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' ORDER BY full_name LIMIT 15").all(like, like, like);
      out.classes = db.prepare("SELECT id, name, schedule FROM classes WHERE name LIKE ? ESCAPE '\\' ORDER BY name LIMIT 15").all(like);
    }
  }
  res.render('admin/search', { title: 'Search', query: q, out, isAdmin });
});

module.exports = router;
