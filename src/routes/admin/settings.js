'use strict';
const express = require('express');
const { db, settings, setSetting, audit } = require('../../db');
const uploads = require('../../uploads');
const paystack = require('../../paystack');
const { emailEnabled } = require('../../mailer');
const U = require('../../util');

const router = express.Router();

router.get('/', (req, res) => {
  res.render('admin/settings', {
    title: 'Settings',
    gateway: paystack.live() ? 'live' : paystack.testGatewayAllowed() ? 'test' : 'off',
    email: emailEnabled(),
    audit: db.prepare('SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 25').all()
  });
});

router.post('/', uploads.single('logo'), (req, res) => {
  if (req.uploadError) { req.flash('error', req.uploadError); return res.redirect('/admin/settings'); }
  const b = req.body;
  const email = U.str(b.email, 120);
  if (email && !U.isEmail(email)) { req.flash('error', 'Enter a valid school email address.'); return res.redirect('/admin/settings'); }
  const mapUrl = U.str(b.map_embed_url, 600);
  if (mapUrl && !/^https:\/\/www\.google\.com\/maps\/embed\?/.test(mapUrl)) {
    req.flash('error', 'The map link must be a Google Maps "Embed a map" URL (it starts with https://www.google.com/maps/embed?).');
    return res.redirect('/admin/settings');
  }
  let logo = null;
  try { logo = uploads.saveImage(req.file, 'branding', { allowed: ['jpg', 'png'] }); } catch (e) { req.flash('error', e.message); return res.redirect('/admin/settings'); }
  const old = settings();
  const fields = { school_name: 80, tagline: 120, about: 2000, mission: 600, address: 200, phone: 40, opening_hours: 120, academic_year: 20, term: 30, receipt_footer: 300 };
  for (const [k, max] of Object.entries(fields)) if (b[k] !== undefined) setSetting(k, U.str(b[k], max));
  setSetting('email', email);
  setSetting('map_embed_url', mapUrl);
  if (logo) { setSetting('logo', logo); uploads.remove('branding', old.logo); }
  audit(req.user.id, 'settings_updated', '', req.ip);
  req.flash('success', 'Settings saved.');
  res.redirect('/admin/settings');
});

module.exports = router;
