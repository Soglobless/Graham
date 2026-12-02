'use strict';
const bcrypt = require('bcryptjs');
const { db } = require('./db');
const U = require('./util');

// New accounts get a random temporary password that must be changed at first login.
function createUser({ username, email, full_name, role }) {
  const password = U.tempPassword(10);
  const r = db.prepare('INSERT INTO users(username,email,password_hash,role,full_name,must_change_password) VALUES(?,?,?,?,?,1)')
    .run(username, email || null, bcrypt.hashSync(password, 12), role, full_name);
  return { id: r.lastInsertRowid, password };
}
function resetPassword(userId) {
  const password = U.tempPassword(10);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?').run(bcrypt.hashSync(password, 12), userId);
  db.prepare('DELETE FROM sessions WHERE sess LIKE ? OR sess LIKE ?').run(`%"userId":${userId},%`, `%"userId":${userId}}%`);
  return password;
}
function setActive(userId, active) {
  db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, userId);
  if (!active) db.prepare('DELETE FROM sessions WHERE sess LIKE ? OR sess LIKE ?').run(`%"userId":${userId},%`, `%"userId":${userId}}%`);
}
module.exports = { createUser, resetPassword, setActive };
