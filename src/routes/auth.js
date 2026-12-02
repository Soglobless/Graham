'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { db, audit } = require('../db');
const { requireLogin, homeFor } = require('../auth');
const { sendMail, emailEnabled } = require('../mailer');
const U = require('../util');

const router = express.Router();
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.LOGIN_RATE_LIMIT || 30),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).render('errors/error', { title: 'Too many attempts', code: 429, message: 'Too many attempts from this device. Please wait 15 minutes and try again.' })
});

const safeReturn = to => (typeof to === 'string' && /^\/(?!\/)[^\\]*$/.test(to) ? to : null);

router.get('/login', (req, res) => {
  if (req.user) return res.redirect(homeFor(req.user.role));
  res.render('auth/login', { title: 'Login', loggedOut: req.query.loggedout === '1' });
});

router.post('/login', limiter, async (req, res) => {
  const identifier = U.str(req.body.username, 120);
  const password = String(req.body.password || '');
  const fail = msg => { req.flash('error', msg); res.redirect('/login'); };
  if (!identifier || !password) return fail('Enter your username and password.');

  const u = db.prepare('SELECT * FROM users WHERE username = ? OR email = ? ORDER BY (username = ?) DESC LIMIT 1').get(identifier, identifier, identifier);
  if (u && u.locked_until && u.locked_until > Date.now()) {
    const mins = Math.ceil((u.locked_until - Date.now()) / 60000);
    return fail(`This account is temporarily locked after too many failed attempts. Try again in ${mins} minute(s).`);
  }
  const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok) {
    if (u) {
      const fails = u.failed_attempts + 1;
      if (fails >= MAX_FAILS) {
        db.prepare('UPDATE users SET failed_attempts = 0, locked_until = ? WHERE id = ?').run(Date.now() + LOCK_MS, u.id);
        audit(u.id, 'account_locked', '', req.ip);
      } else {
        db.prepare('UPDATE users SET failed_attempts = ? WHERE id = ?').run(fails, u.id);
      }
    }
    audit(u && u.id, 'login_failed', identifier, req.ip);
    return fail('Incorrect username or password.');
  }
  if (!u.active) return fail('This account has been deactivated. Please contact the school office.');

  db.prepare("UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login = CURRENT_TIMESTAMP WHERE id = ?").run(u.id);
  audit(u.id, 'login', '', req.ip);
  const returnTo = safeReturn(req.session.returnTo);
  req.session.regenerate(err => {
    if (err) throw err;
    req.session.userId = u.id;
    let dest = homeFor(u.role);
    // only honour returnTo when it belongs to the user's own area
    if (returnTo && returnTo.startsWith(dest === '/login' ? '/__' : dest)) dest = returnTo;
    req.session.save(() => res.redirect(dest));
  });
});

router.post('/logout', (req, res) => {
  const id = req.user && req.user.id;
  req.session.destroy(() => {
    if (id) audit(id, 'logout', '', req.ip);
    res.clearCookie('grm.sid');
    res.redirect('/login?loggedout=1');
  });
});

// ---- Forgot / reset password ------------------------------------------------
router.get('/forgot', (req, res) => res.render('auth/forgot', { title: 'Reset password' }));

router.post('/forgot', limiter, async (req, res) => {
  const identifier = U.str(req.body.identifier, 120);
  const generic = 'If an account with an email address exists for that username or email, a reset link has been sent. Students without an email on file should ask the school office to reset their password.';
  const u = identifier ? db.prepare("SELECT * FROM users WHERE (username = ? OR email = ?) AND active = 1 AND email IS NOT NULL AND email <> '' LIMIT 1").get(identifier, identifier) : null;
  if (u) {
    const token = U.randomToken(32);
    db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ?').run(u.id);
    db.prepare('INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES(?,?,?)').run(u.id, U.sha256(token), Date.now() + 60 * 60 * 1000);
    const base = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
    const link = `${base}/reset/${token}`;
    try {
      await sendMail({
        to: u.email,
        subject: 'Reset your Graham Remedials password',
        text: `Hello ${u.full_name},\n\nUse this link to choose a new password (valid for 1 hour):\n${link}\n\nIf you did not ask for this, ignore this email.`
      });
    } catch (e) { console.error('Reset email failed:', e.message); }
    audit(u.id, 'password_reset_requested', '', req.ip);
    // Development convenience only: show the link when no email service is configured.
    if (!emailEnabled() && process.env.NODE_ENV !== 'production') req.flash('info', `Development mode (no email service set up). Reset link: ${link}`);
  }
  req.flash('success', generic);
  res.redirect('/forgot');
});

function findToken(token) {
  return db.prepare('SELECT * FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?').get(U.sha256(String(token)), Date.now());
}
router.get('/reset/:token', (req, res) => {
  if (!findToken(req.params.token)) {
    req.flash('error', 'That reset link is invalid or has expired. Please request a new one.');
    return res.redirect('/forgot');
  }
  res.render('auth/reset', { title: 'Choose a new password', token: req.params.token });
});
router.post('/reset/:token', (req, res) => {
  const t = findToken(req.params.token);
  if (!t) { req.flash('error', 'That reset link is invalid or has expired.'); return res.redirect('/forgot'); }
  const { password, confirm } = req.body;
  const problem = U.passwordProblem(password);
  if (problem) { req.flash('error', problem); return res.redirect('/reset/' + req.params.token); }
  if (password !== confirm) { req.flash('error', 'The two passwords do not match.'); return res.redirect('/reset/' + req.params.token); }
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked_until = NULL WHERE id = ?').run(bcrypt.hashSync(password, 12), t.user_id);
  db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ?').run(t.user_id);
  db.prepare('DELETE FROM sessions WHERE sess LIKE ? OR sess LIKE ?').run(`%"userId":${t.user_id},%`, `%"userId":${t.user_id}}%`);
  audit(t.user_id, 'password_reset_done', '', req.ip);
  req.flash('success', 'Password updated. You can now log in.');
  res.redirect('/login');
});

// ---- Change own password (also forced after first login) ---------------------
router.get('/account/password', requireLogin, (req, res) => {
  res.render('auth/change-password', { title: 'Change password', forced: !!req.user.must_change_password });
});
router.post('/account/password', requireLogin, async (req, res) => {
  const { current, password, confirm } = req.body;
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!(await bcrypt.compare(String(current || ''), row.password_hash))) { req.flash('error', 'Your current password is incorrect.'); return res.redirect('/account/password'); }
  const problem = U.passwordProblem(password);
  if (problem) { req.flash('error', problem); return res.redirect('/account/password'); }
  if (password !== confirm) { req.flash('error', 'The two new passwords do not match.'); return res.redirect('/account/password'); }
  if (password === current) { req.flash('error', 'Choose a password different from the current one.'); return res.redirect('/account/password'); }
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(await bcrypt.hash(password, 12), req.user.id);
  audit(req.user.id, 'password_changed', '', req.ip);
  req.flash('success', 'Your password has been changed.');
  res.redirect(homeFor(req.user.role));
});

module.exports = router;
