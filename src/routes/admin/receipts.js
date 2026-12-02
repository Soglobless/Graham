'use strict';
const express = require('express');
const { db } = require('../../db');
const U = require('../../util');

const router = express.Router();

router.get('/', (req, res) => {
  const q = U.str(req.query.q, 80);
  const from = U.isDate(req.query.from) ? req.query.from : '', to = U.isDate(req.query.to) ? req.query.to : '';
  const where = ["p.status = 'success'", 'p.receipt_no IS NOT NULL'], params = [];
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`;
    where.push("(p.receipt_no LIKE ? ESCAPE '\\' OR s.full_name LIKE ? ESCAPE '\\' OR s.student_no LIKE ? ESCAPE '\\' OR p.transaction_id LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  if (from) { where.push('date(p.paid_at) >= ?'); params.push(from); }
  if (to) { where.push('date(p.paid_at) <= ?'); params.push(to); }
  const base = `FROM payments p JOIN students s ON s.id = p.student_id WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) c ${base}`).get(...params).c;
  const pg = U.paginate(total, req.query.page, 20);
  const rows = db.prepare(`SELECT p.id, p.receipt_no, p.amount, p.category, p.method, p.paid_at, s.full_name, s.student_no ${base} ORDER BY p.paid_at DESC, p.id DESC LIMIT ? OFFSET ?`).all(...params, pg.per, pg.offset);
  res.render('admin/receipts', { title: 'Receipts', rows, pg, filters: { q, from, to } });
});

module.exports = router;
