'use strict';
const express = require('express');
const { requireRole } = require('../../auth');

const router = express.Router();
const adminOnly = requireRole('admin');

// Admin and Bursar share this area. The bursar is limited to finance pages and read-only student info.
router.use('/', require('./dashboard'));
router.use('/students', require('./students'));
router.use('/payments', require('./payments'));
router.use('/receipts', require('./receipts'));
router.use('/reports', require('./reports'));

router.use('/teachers', adminOnly, require('./teachers'));
router.use('/classes', adminOnly, require('./classes'));
router.use('/announcements', adminOnly, require('./announcements'));
router.use('/enquiries', adminOnly, require('./enquiries'));
router.use('/website', adminOnly, require('./website'));
router.use('/users', adminOnly, require('./users'));
router.use('/settings', adminOnly, require('./settings'));

module.exports = router;
