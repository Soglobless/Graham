'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { db, audit } = require('../db');
const U = require('../util');

const router = express.Router();

const formLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: Number(process.env.FORM_RATE_LIMIT || 20),
  standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (req, res) => res.status(429).render('errors/error', { title: 'Too many requests', code: 429, message: 'You have sent too many forms. Please try again later.' })
});

const programmes = () => db.prepare('SELECT * FROM programmes WHERE active = 1 ORDER BY name').all();
const publicTeachers = () => db.prepare('SELECT * FROM teachers WHERE show_public = 1 AND (user_id IS NULL OR user_id IN (SELECT id FROM users WHERE active = 1)) ORDER BY full_name').all();

router.get('/', (req, res) => {
  res.render('public/home', {
    title: 'Home',
    programmes: programmes().slice(0, 6),
    teachers: publicTeachers().slice(0, 4),
    testimonials: db.prepare('SELECT * FROM testimonials WHERE active = 1 ORDER BY id DESC LIMIT 3').all(),
    gallery: db.prepare('SELECT * FROM gallery ORDER BY id DESC LIMIT 6').all(),
    activities: db.prepare('SELECT * FROM activities ORDER BY COALESCE(event_date, created_at) DESC LIMIT 3').all(),
    counts: {
      students: db.prepare("SELECT COUNT(*) c FROM students s JOIN users u ON u.id = s.user_id WHERE u.active = 1").get().c,
      teachers: publicTeachers().length,
      programmes: programmes().length
    }
  });
});
router.get('/about', (req, res) => res.render('public/about', { title: 'About Us' }));
router.get('/programmes', (req, res) => res.render('public/programmes', { title: 'Programmes', programmes: programmes() }));
router.get('/teachers', (req, res) => res.render('public/teachers', { title: 'Our Teachers', teachers: publicTeachers() }));
router.get('/gallery', (req, res) => res.render('public/gallery', { title: 'Student Gallery', gallery: db.prepare('SELECT * FROM gallery ORDER BY id DESC').all() }));
router.get('/activities', (req, res) => res.render('public/activities', { title: 'School Activities', activities: db.prepare('SELECT * FROM activities ORDER BY COALESCE(event_date, created_at) DESC').all() }));
router.get('/testimonials', (req, res) => res.render('public/testimonials', { title: 'Testimonials', testimonials: db.prepare('SELECT * FROM testimonials WHERE active = 1 ORDER BY id DESC').all() }));
router.get('/location', (req, res) => res.render('public/location', { title: 'Location' }));

router.get('/contact', (req, res) => res.render('public/contact', { title: 'Contact Us', form: {} }));
router.post('/contact', formLimiter, (req, res) => {
  if (req.body.website) return res.redirect('/contact'); // honeypot filled in by bots
  const f = { name: U.str(req.body.name, 100), email: U.str(req.body.email, 120), phone: U.str(req.body.phone, 30), message: U.str(req.body.message, 2000) };
  const err = !f.name ? 'Please enter your name.' : !f.message ? 'Please write a message.'
    : (!f.email && !f.phone) ? 'Please give an email address or phone number so we can reply.'
    : (f.email && !U.isEmail(f.email)) ? 'Please enter a valid email address.' : null;
  if (err) { res.flashNow('error', err); return res.status(400).render('public/contact', { title: 'Contact Us', form: f }); }
  db.prepare('INSERT INTO contact_messages(name,email,phone,message) VALUES(?,?,?,?)').run(f.name, f.email, f.phone, f.message);
  req.flash('success', 'Thank you! Your message has been received and we will get back to you soon.');
  res.redirect('/contact');
});

router.get('/enroll', (req, res) => res.render('public/enroll', { title: 'Enroll Now', programmes: programmes(), form: { programme_id: req.query.programme || '' } }));
router.post('/enroll', formLimiter, (req, res) => {
  if (req.body.website) return res.redirect('/enroll');
  const f = {
    full_name: U.str(req.body.full_name, 120), dob: U.str(req.body.dob, 10), gender: U.str(req.body.gender, 10),
    phone: U.str(req.body.phone, 30), email: U.str(req.body.email, 120),
    guardian_name: U.str(req.body.guardian_name, 120), guardian_phone: U.str(req.body.guardian_phone, 30),
    programme_id: U.intOrNull(req.body.programme_id), message: U.str(req.body.message, 1000)
  };
  const err = !f.full_name ? "Please enter the student's full name."
    : !f.phone && !f.guardian_phone ? 'Please give a phone number for the student or guardian.'
    : (f.email && !U.isEmail(f.email)) ? 'Please enter a valid email address.'
    : (f.dob && !U.isDate(f.dob)) ? 'Please enter a valid date of birth.'
    : !['', 'Male', 'Female'].includes(f.gender) ? 'Please choose a valid gender.'
    : f.programme_id && !db.prepare('SELECT 1 FROM programmes WHERE id = ? AND active = 1').get(f.programme_id) ? 'Please choose a valid programme.' : null;
  if (err) { res.flashNow('error', err); return res.status(400).render('public/enroll', { title: 'Enroll Now', programmes: programmes(), form: f }); }
  const r = db.prepare('INSERT INTO applications(full_name,dob,gender,phone,email,guardian_name,guardian_phone,programme_id,message) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(f.full_name, f.dob || null, f.gender || null, f.phone, f.email, f.guardian_name, f.guardian_phone, f.programme_id, f.message);
  audit(null, 'application_received', `#${r.lastInsertRowid}`, req.ip);
  res.render('public/enroll-done', { title: 'Application received', name: f.full_name });
});

module.exports = router;
