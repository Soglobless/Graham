'use strict';
const express = require('express');
const { db, audit } = require('../../db');
const uploads = require('../../uploads');
const U = require('../../util');

const router = express.Router();

router.get('/', (req, res) => {
  res.render('admin/website', {
    title: 'Website content',
    gallery: db.prepare('SELECT * FROM gallery ORDER BY id DESC').all(),
    testimonials: db.prepare('SELECT * FROM testimonials ORDER BY id DESC').all(),
    activities: db.prepare('SELECT * FROM activities ORDER BY COALESCE(event_date, created_at) DESC').all()
  });
});

// ---- Gallery ----
router.post('/gallery', uploads.single('image'), (req, res) => {
  if (req.uploadError) req.flash('error', req.uploadError);
  else if (!req.file) req.flash('error', 'Choose a photo to upload.');
  else {
    try {
      const file = uploads.saveImage(req.file, 'gallery');
      db.prepare('INSERT INTO gallery(caption,file) VALUES(?,?)').run(U.str(req.body.caption, 150), file);
      req.flash('success', 'Photo added to the gallery.');
    } catch (e) { req.flash('error', e.message); }
  }
  res.redirect('/admin/website#gallery');
});
router.post('/gallery/:id/delete', (req, res) => {
  const g = db.prepare('SELECT * FROM gallery WHERE id = ?').get(req.params.id);
  if (g) { db.prepare('DELETE FROM gallery WHERE id = ?').run(g.id); uploads.remove('gallery', g.file); req.flash('success', 'Photo removed.'); }
  res.redirect('/admin/website#gallery');
});

// ---- Testimonials (only add real ones, from real people who agreed) ----
router.post('/testimonials', (req, res) => {
  const name = U.str(req.body.name, 100), role = U.str(req.body.role, 100), quote = U.str(req.body.quote, 800);
  if (!name || !quote) req.flash('error', 'Enter the name and what they said.');
  else { db.prepare('INSERT INTO testimonials(name,role,quote) VALUES(?,?,?)').run(name, role, quote); req.flash('success', 'Testimonial added.'); }
  res.redirect('/admin/website#testimonials');
});
router.post('/testimonials/:id/toggle', (req, res) => {
  db.prepare('UPDATE testimonials SET active = 1 - active WHERE id = ?').run(req.params.id);
  res.redirect('/admin/website#testimonials');
});
router.post('/testimonials/:id/delete', (req, res) => {
  db.prepare('DELETE FROM testimonials WHERE id = ?').run(req.params.id);
  req.flash('success', 'Testimonial deleted.');
  res.redirect('/admin/website#testimonials');
});

// ---- Activities ----
router.post('/activities', uploads.single('image'), (req, res) => {
  const title = U.str(req.body.title, 150), description = U.str(req.body.description, 1000), date = U.str(req.body.event_date, 10);
  if (req.uploadError) req.flash('error', req.uploadError);
  else if (!title) req.flash('error', 'Enter a title for the activity.');
  else if (date && !U.isDate(date)) req.flash('error', 'Enter a valid date.');
  else {
    try {
      const file = uploads.saveImage(req.file, 'activities');
      db.prepare('INSERT INTO activities(title,description,event_date,file) VALUES(?,?,?,?)').run(title, description, date || null, file);
      audit(req.user.id, 'activity_added', title, req.ip);
      req.flash('success', 'Activity added.');
    } catch (e) { req.flash('error', e.message); }
  }
  res.redirect('/admin/website#activities');
});
router.post('/activities/:id/delete', (req, res) => {
  const a = db.prepare('SELECT * FROM activities WHERE id = ?').get(req.params.id);
  if (a) { db.prepare('DELETE FROM activities WHERE id = ?').run(a.id); uploads.remove('activities', a.file); req.flash('success', 'Activity deleted.'); }
  res.redirect('/admin/website#activities');
});

module.exports = router;
