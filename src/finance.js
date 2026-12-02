'use strict';
const { db } = require('./db');

// Balance per student & category = charges - successful payments (never below zero).
const BAL_CTE = `
WITH ch AS (SELECT student_id, category, SUM(amount) AS total FROM charges GROUP BY student_id, category),
     pd AS (SELECT student_id, category, SUM(amount) AS total FROM payments WHERE status = 'success' GROUP BY student_id, category),
     bal AS (SELECT ch.student_id, ch.category, ch.total AS charged, COALESCE(pd.total, 0) AS paid,
                    MAX(ch.total - COALESCE(pd.total, 0), 0) AS balance
             FROM ch LEFT JOIN pd ON pd.student_id = ch.student_id AND pd.category = ch.category)`;

function outstandingStudents({ classId } = {}) {
  const params = [];
  let where = '';
  if (classId) { where = 'WHERE s.class_id = ?'; params.push(classId); }
  return db.prepare(`${BAL_CTE}
    SELECT s.id, s.student_no, s.full_name, cl.name AS class_name, s.phone, s.guardian_name, s.guardian_phone,
           SUM(bal.charged) AS charged, SUM(bal.paid) AS paid, SUM(bal.balance) AS balance
    FROM bal JOIN students s ON s.id = bal.student_id LEFT JOIN classes cl ON cl.id = s.class_id
    ${where}
    GROUP BY s.id HAVING SUM(bal.balance) > 0 ORDER BY balance DESC, s.full_name`).all(...params);
}
function totalOutstanding() {
  return db.prepare(`${BAL_CTE} SELECT COALESCE(SUM(balance), 0) AS total FROM bal`).get().total;
}
function totalCollected() {
  return db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'success'").get().total;
}
function monthlyCollections(months = 6) {
  const rows = db.prepare(`SELECT strftime('%Y-%m', paid_at) AS month, SUM(amount) AS total
    FROM payments WHERE status = 'success' AND paid_at >= date('now', ?) GROUP BY month ORDER BY month`).all(`-${months - 1} months`);
  const out = [];
  const d = new Date();
  d.setUTCDate(1);
  for (let i = months - 1; i >= 0; i--) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    const key = x.toISOString().slice(0, 7);
    out.push({ key, label: x.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }), total: (rows.find(r => r.month === key) || {}).total || 0 });
  }
  return out;
}

module.exports = { outstandingStudents, totalOutstanding, totalCollected, monthlyCollections };
