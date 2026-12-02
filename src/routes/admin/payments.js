'use strict';
const express = require('express');
const { db, audit, feeSummary, finalizePayment, settings } = require('../../db');
const { requireRole } = require('../../auth');
const U = require('../../util');
const crypto = require('crypto');

const router = express.Router();
const adminOnly = requireRole('admin');
const METHODS = ['Cash', 'Mobile Money', 'Bank transfer', 'Cheque', 'Card'];

function paymentFilters(q) {
  const where = [], params = [];
  const text = U.str(q.q, 80);
  if (text) {
    const like = `%${text.replace(/[%_\\]/g, m => '\\' + m)}%`;
    where.push("(s.full_name LIKE ? ESCAPE '\\' OR s.student_no LIKE ? ESCAPE '\\' OR p.reference LIKE ? ESCAPE '\\' OR p.receipt_no LIKE ? ESCAPE '\\' OR p.transaction_id LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like, like);
  }
  const status = ['pending', 'success', 'failed'].includes(q.status) ? q.status : '';
  const category = U.CATEGORIES.includes(q.category) ? q.category : '';
  const method = METHODS.includes(q.method) ? q.method : '';
  const from = U.isDate(q.from) ? q.from : '', to = U.isDate(q.to) ? q.to : '';
  if (status) { where.push('p.status = ?'); params.push(status); }
  if (category) { where.push('p.category = ?'); params.push(category); }
  if (method) { where.push('p.method = ?'); params.push(method); }
  if (from) { where.push("date(COALESCE(p.paid_at, p.created_at)) >= ?"); params.push(from); }
  if (to) { where.push("date(COALESCE(p.paid_at, p.created_at)) <= ?"); params.push(to); }
  return { w: where.length ? 'WHERE ' + where.join(' AND ') : '', params, f: { q: text, status, category, method, from, to } };
}

router.get('/', (req, res) => {
  const { w, params, f } = paymentFilters(req.query);
  const base = `FROM payments p JOIN students s ON s.id = p.student_id ${w}`;
  const total = db.prepare(`SELECT COUNT(*) c ${base}`).get(...params).c;
  const sum = db.prepare(`SELECT COALESCE(SUM(CASE WHEN p.status='success' THEN p.amount END),0) s ${base}`).get(...params).s;
  const pg = U.paginate(total, req.query.page, 20);
  const rows = db.prepare(`SELECT p.*, s.full_name, s.student_no ${base} ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(...params, pg.per, pg.offset);
  res.render('admin/payments', { title: 'Payments', rows, pg, sum, filters: f, METHODS, isAdmin: req.user.role === 'admin' });
});

// ---- Register a payment received at the office (cash, MoMo to the school number, bank...) ---------
router.get('/new', (req, res) => {
  const students = db.prepare('SELECT student_no, full_name FROM students ORDER BY full_name LIMIT 1000').all();
  let student = null;
  const sn = U.str(req.query.student, 40);
  if (sn) student = db.prepare('SELECT s.*, c.name AS class_name FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.student_no = ?').get(sn);
  res.render('admin/payment-form', { title: 'Register payment', students, student, fees: student ? feeSummary(student.id) : null, form: { student_no: sn, date: U.today(), method: 'Cash' }, METHODS });
});
router.post('/', (req, res) => {
  const f = {
    student_no: U.str(req.body.student_no, 40), category: String(req.body.category || ''), amount: U.str(req.body.amount, 20),
    method: String(req.body.method || ''), transaction_id: U.str(req.body.transaction_id, 60), date: U.str(req.body.date, 10), note: U.str(req.body.note, 200)
  };
  const student = db.prepare('SELECT * FROM students WHERE student_no = ?').get(f.student_no);
  const amount = U.toPesewas(f.amount);
  const err = !student ? 'No student found with that Student ID.'
    : !U.CATEGORIES.includes(f.category) ? 'Choose what the payment is for.'
    : !amount || amount <= 0 ? 'Enter a valid amount, for example 250 or 250.50.'
    : !METHODS.includes(f.method) ? 'Choose a payment method.'
    : !U.isDate(f.date) || f.date > U.today() ? 'Enter a valid payment date (not in the future).' : null;
  let bal = 0;
  if (!err) bal = feeSummary(student.id).rows.find(r => r.category === f.category).balance;
  const err2 = err || (bal <= 0 ? `${student.full_name} has no outstanding ${U.CATEGORY_LABEL[f.category].toLowerCase()}. Add a charge to the student first if one is missing.`
    : amount > bal ? `The amount is more than the outstanding balance of ${U.ghs(bal)} for this category.` : null);
  if (err2) {
    res.flashNow('error', err2);
    const students = db.prepare('SELECT student_no, full_name FROM students ORDER BY full_name LIMIT 1000').all();
    return res.status(400).render('admin/payment-form', { title: 'Register payment', students, student: student || null, fees: student ? feeSummary(student.id) : null, form: f, METHODS });
  }
  const sch = settings();
  const reference = 'OFF' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
  const payment = db.transaction(() => {
    const r = db.prepare("INSERT INTO payments(student_id,reference,category,description,amount,method,gateway,transaction_id,status,recorded_by,note) VALUES(?,?,?,?,?,?, 'manual', ?, 'pending', ?, ?)")
      .run(student.id, reference, f.category, `${U.CATEGORY_LABEL[f.category]} – ${sch.academic_year} ${sch.term}`, amount, f.method, f.transaction_id || reference, req.user.id, f.note);
    return finalizePayment(r.lastInsertRowid, { method: f.method, transactionId: f.transaction_id || reference, paidAt: `${f.date} ${new Date().toISOString().slice(11, 19)}` });
  })();
  audit(req.user.id, 'payment_registered', `${payment.receipt_no} ${student.student_no} ${amount}`, req.ip);
  req.flash('success', `Payment recorded. Receipt ${payment.receipt_no} has been generated.`);
  res.redirect('/receipts/' + payment.receipt_no);
});

router.get('/:id', (req, res) => {
  const p = db.prepare(`SELECT p.*, s.full_name, s.student_no, u.full_name AS recorded_by_name FROM payments p JOIN students s ON s.id = p.student_id
    LEFT JOIN users u ON u.id = p.recorded_by WHERE p.id = ?`).get(req.params.id);
  if (!p) return res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'Payment not found.' });
  res.render('admin/payment-show', { title: 'Payment', p, isAdmin: req.user.role === 'admin' });
});
// Pending online payments that never completed can be closed off by the admin.
router.post('/:id/cancel', adminOnly, (req, res) => {
  const r = db.prepare("UPDATE payments SET status = 'failed', note = 'Cancelled by admin' WHERE id = ? AND status = 'pending'").run(req.params.id);
  if (r.changes) audit(req.user.id, 'payment_cancelled', String(req.params.id), req.ip);
  req.flash(r.changes ? 'success' : 'error', r.changes ? 'Pending payment cancelled.' : 'Only pending payments can be cancelled.');
  res.redirect('/admin/payments/' + req.params.id);
});

module.exports = router;
