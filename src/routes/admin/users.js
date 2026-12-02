'use strict';
const express = require('express');
const { db, audit } = require('../../db');
const accounts = require('../../accounts');
const U = require('../../util');

const router = express.Router();

router.get('/', (req, res) => {
  const role = ['admin', 'bursar', 'teacher', 'student'].includes(req.query.role) ? req.query.role : '';
  const q = U.str(req.query.q, 80);
  const where = [], params = [];
  if (role) { where.push('u.role = ?'); params.push(role); }
  if (q) { const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`; where.push("(u.full_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')"); params.push(like, like, like); }
  const rows = db.prepare(`SELECT u.*, t.id AS teacher_id, s.id AS student_id FROM users u
    LEFT JOIN teachers t ON t.user_id = u.id LEFT JOIN students s ON s.user_id = u.id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.role, u.full_name LIMIT 300`).all(...params);
  const creds = req.session.newCreds && req.session.newCreds.userId ? req.session.newCreds : null;
  if (creds) delete req.session.newCreds;
  res.render('admin/users', { title: 'Users', rows, filters: { role, q }, creds });
});

// Admin / bursar accounts. Teacher and student accounts are created from their own pages.
router.post('/', (req, res) => {
  const full_name = U.str(req.body.full_name, 120), email = U.str(req.body.email, 120), role = req.body.role;
  if (!full_name || !U.isEmail(email) || !['admin', 'bursar'].includes(role)) req.flash('error', 'Enter a name, a valid email and choose Administrator or Bursar.');
  else if (db.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(email, email)) req.flash('error', 'A user with that email already exists.');
  else {
    const acct = accounts.createUser({ username: email, email, full_name, role });
    audit(req.user.id, 'user_created', `${role} ${email}`, req.ip);
    req.session.newCreds = { userId: acct.id, username: email, password: acct.password, name: full_name };
    req.flash('success', `${role === 'admin' ? 'Administrator' : 'Bursar'} account created.`);
  }
  res.redirect('/admin/users');
});
router.post('/:id/status', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.redirect('/admin/users');
  const active = req.body.active === '1';
  if (u.id === req.user.id && !active) { req.flash('error', 'You cannot deactivate your own account.'); return res.redirect('/admin/users'); }
  if (!active && u.role === 'admin' && db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").get(u.id).c === 0) {
    req.flash('error', 'There must be at least one active administrator.'); return res.redirect('/admin/users');
  }
  accounts.setActive(u.id, active);
  audit(req.user.id, active ? 'user_activated' : 'user_deactivated', u.username, req.ip);
  req.flash('success', `${u.full_name} has been ${active ? 'activated' : 'deactivated'}.`);
  res.redirect('/admin/users');
});
router.post('/:id/reset-password', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.redirect('/admin/users');
  const password = accounts.resetPassword(u.id);
  audit(req.user.id, 'user_password_reset', u.username, req.ip);
  req.session.newCreds = { userId: u.id, username: u.username, password, name: u.full_name };
  req.flash('success', 'A new temporary password has been generated.');
  res.redirect('/admin/users');
});

module.exports = router;
