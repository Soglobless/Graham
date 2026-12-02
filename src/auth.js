'use strict';
const crypto = require('crypto');
const { db, settings, audit } = require('./db');
const util = require('./util');
const { navFor, icon } = require('./nav');

const HOME = { admin: '/admin', bursar: '/admin', teacher: '/teacher', student: '/student' };
const homeFor = role => HOME[role] || '/login';

// Loads the logged-in user, exposes helpers to every view, handles flash messages.
function attach(req, res, next) {
  req.flash = (type, msg) => { (req.session.flash = req.session.flash || []).push({ type, msg }); };

  let user = null;
  if (req.session && req.session.userId) {
    user = db.prepare('SELECT id, username, email, role, full_name, active, must_change_password FROM users WHERE id = ?').get(req.session.userId);
    if (!user || !user.active) { user = null; delete req.session.userId; }
  }
  req.user = user;

  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');

  res.locals.user = user;
  res.locals.csrfToken = req.session.csrf;
  res.locals.school = settings();
  res.locals.flash = req.session.flash || [];
  req.session.flash = [];
  // flash for the page being rendered right now (req.flash is for the next page)
  res.flashNow = (type, msg) => res.locals.flash.push({ type, msg });
  res.locals.nav = user ? navFor(user.role) : [];
  res.locals.currentPath = req.path;
  res.locals.icon = icon;
  res.locals.ghs = util.ghs;
  res.locals.fmtDate = util.fmtDate;
  res.locals.fmtDateTime = util.fmtDateTime;
  res.locals.toCedis = util.toCedis;
  res.locals.CATEGORY_LABEL = util.CATEGORY_LABEL;
  res.locals.gradeFor = util.gradeFor;
  res.locals.photoUrl = (kind, file) => (file ? `/media/${kind}/${encodeURIComponent(file)}` : '/img/avatar.svg');
  res.locals.q = req.query || {};
  next();
}

// Forms must post the session's CSRF token (body, query string or header).
function csrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path === '/webhooks/paystack') return next(); // verified by HMAC signature instead
  const sent = (req.body && req.body._csrf) || req.query._csrf || req.get('x-csrf-token') || '';
  const real = (req.session && req.session.csrf) || '';
  const a = Buffer.from(String(sent)), b = Buffer.from(real);
  if (!real || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).render('errors/error', { title: 'Session expired', code: 403, message: 'Your form session expired or was invalid. Please go back, refresh the page and try again.' });
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) {
    if (req.method === 'GET') req.session.returnTo = req.originalUrl;
    req.flash('error', 'Please log in to continue.');
    return res.redirect('/login');
  }
  // Force a password change after first login / admin reset
  if (req.user.must_change_password && !['/account/password', '/logout'].includes(req.path)) {
    return res.redirect('/account/password');
  }
  next();
}

const requireRole = (...roles) => (req, res, next) => {
  requireLogin(req, res, err => {
    if (err) return next(err);
    if (!roles.includes(req.user.role)) {
      audit(req.user.id, 'access_denied', `${req.method} ${req.originalUrl}`, req.ip);
      return res.status(403).render('errors/error', { title: 'Access denied', code: 403, message: 'You do not have permission to view this page.' });
    }
    next();
  });
};

module.exports = { attach, csrf, requireLogin, requireRole, homeFor };
