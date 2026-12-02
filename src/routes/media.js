'use strict';
const express = require('express');
const path = require('path');
const { db } = require('../db');
const uploads = require('../uploads');
const access = require('../access');

const router = express.Router();
const notFound = res => res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'File not found.' });
const denied = res => res.status(403).render('errors/error', { title: 'Access denied', code: 403, message: 'You do not have permission to view this file.' });
const send = (res, p, cache) => res.set('Cache-Control', cache).sendFile(p);

// Public images: gallery, activities, school logo.
router.get('/gallery/:file', (req, res) => {
  const p = db.prepare('SELECT 1 FROM gallery WHERE file = ?').get(req.params.file) && uploads.filePath('gallery', req.params.file);
  return p ? send(res, p, 'public, max-age=86400') : notFound(res);
});
router.get('/activity/:file', (req, res) => {
  const p = db.prepare('SELECT 1 FROM activities WHERE file = ?').get(req.params.file) && uploads.filePath('activities', req.params.file);
  return p ? send(res, p, 'public, max-age=86400') : notFound(res);
});
router.get('/logo/:file', (req, res) => {
  const cur = db.prepare("SELECT value FROM settings WHERE key = 'logo'").get();
  const p = cur && cur.value === req.params.file && uploads.filePath('branding', req.params.file);
  return p ? send(res, p, 'public, max-age=3600') : notFound(res);
});

// Teacher photos appear on the public Teachers page; hidden teachers need a login.
router.get('/teacher/:file', (req, res) => {
  const t = db.prepare('SELECT * FROM teachers WHERE photo = ?').get(req.params.file);
  const p = t && uploads.filePath('teachers', req.params.file);
  if (!p) return notFound(res);
  if (!t.show_public && !req.user) return denied(res);
  send(res, p, t.show_public ? 'public, max-age=3600' : 'private, max-age=600');
});

// Student photos are personal data: only staff, the student's own teachers and the student.
router.get('/student/:file', (req, res) => {
  if (!req.user) return denied(res);
  const s = db.prepare('SELECT * FROM students WHERE photo = ?').get(req.params.file);
  const p = s && uploads.filePath('students', req.params.file);
  if (!p) return notFound(res);
  const u = req.user;
  const ok = u.role === 'admin' || u.role === 'bursar'
    || (u.role === 'student' && s.user_id === u.id)
    || (u.role === 'teacher' && (() => { const t = access.teacherByUser(u.id); return t && access.teacherCanSeeStudent(t.id, s.id); })());
  if (!ok) return denied(res);
  send(res, p, 'private, max-age=600');
});

// Class materials: admin, the class's teachers, and students enrolled in that class.
router.get('/material/:file', (req, res) => {
  if (!req.user) return denied(res);
  const m = db.prepare('SELECT * FROM materials WHERE file = ?').get(req.params.file);
  const p = m && uploads.filePath('materials', req.params.file);
  if (!p) return notFound(res);
  const u = req.user;
  let ok = u.role === 'admin';
  if (u.role === 'teacher') { const t = access.teacherByUser(u.id); ok = !!t && access.teacherCanAccessClass(t.id, m.class_id); }
  if (u.role === 'student') { const s = access.studentByUser(u.id); ok = !!s && s.class_id === m.class_id; }
  if (!ok) return denied(res);
  const name = (m.original_name || m.title || 'material').replace(/[^\w.\- ]+/g, '_') || ('material' + path.extname(p));
  res.set('Cache-Control', 'private, max-age=600');
  res.download(p, name);
});

module.exports = router;
