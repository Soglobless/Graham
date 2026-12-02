'use strict';
const express = require('express');
const { db, audit } = require('../../db');
const U = require('../../util');

const router = express.Router();

const classes = () => db.prepare('SELECT id, name FROM classes WHERE active = 1 ORDER BY name').all();

router.get('/', (req, res) => {
  const rows = db.prepare(`SELECT a.*, c.name AS class_name FROM announcements a LEFT JOIN classes c ON c.id = a.class_id ORDER BY a.id DESC LIMIT 100`).all();
  res.render('admin/announcements', { title: 'Announcements', rows, classes: classes() });
});
router.post('/', (req, res) => {
  const title = U.str(req.body.title, 150), body = U.str(req.body.body, 3000);
  const audience = ['all', 'students', 'teachers'].includes(req.body.audience) ? req.body.audience : 'all';
  const classId = U.intOrNull(req.body.class_id);
  if (!title || !body) req.flash('error', 'Enter a title and a message.');
  else if (classId && !db.prepare('SELECT 1 FROM classes WHERE id = ?').get(classId)) req.flash('error', 'Choose a valid class.');
  else {
    db.prepare('INSERT INTO announcements(title,body,audience,class_id,created_by) VALUES(?,?,?,?,?)').run(title, body, audience, classId, req.user.id);
    audit(req.user.id, 'announcement_posted', title, req.ip);
    req.flash('success', 'Announcement published.');
  }
  res.redirect('/admin/announcements');
});
router.post('/:id/delete', (req, res) => {
  db.prepare('DELETE FROM announcements WHERE id = ?').run(req.params.id);
  req.flash('success', 'Announcement deleted.');
  res.redirect('/admin/announcements');
});

module.exports = router;
