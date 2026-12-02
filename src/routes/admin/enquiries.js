'use strict';
const express = require('express');
const { db } = require('../../db');

const router = express.Router();

router.get('/', (req, res) => {
  const tab = req.query.tab === 'messages' ? 'messages' : 'applications';
  res.render('admin/enquiries', {
    title: 'Enquiries', tab,
    applications: db.prepare(`SELECT a.*, p.name AS programme_name FROM applications a LEFT JOIN programmes p ON p.id = a.programme_id ORDER BY (a.status = 'new') DESC, a.id DESC LIMIT 200`).all(),
    messages: db.prepare('SELECT * FROM contact_messages ORDER BY is_read, id DESC LIMIT 200').all()
  });
});
router.post('/applications/:id/status', (req, res) => {
  const status = req.body.status === 'rejected' ? 'rejected' : 'new';
  db.prepare("UPDATE applications SET status = ? WHERE id = ? AND status <> 'enrolled'").run(status, req.params.id);
  req.flash('success', status === 'rejected' ? 'Application marked as declined.' : 'Application re-opened.');
  res.redirect('/admin/enquiries?tab=applications');
});
router.post('/messages/:id/read', (req, res) => {
  db.prepare('UPDATE contact_messages SET is_read = ? WHERE id = ?').run(req.body.read === '0' ? 0 : 1, req.params.id);
  res.redirect('/admin/enquiries?tab=messages');
});
router.post('/messages/:id/delete', (req, res) => {
  db.prepare('DELETE FROM contact_messages WHERE id = ?').run(req.params.id);
  req.flash('success', 'Message deleted.');
  res.redirect('/admin/enquiries?tab=messages');
});

module.exports = router;
