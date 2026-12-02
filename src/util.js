'use strict';
const crypto = require('crypto');

// ---- Money (integer pesewas <-> GH₵) -------------------------------------
function ghs(pesewas) {
  const n = Number(pesewas || 0) / 100;
  return 'GH₵ ' + n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// "1,250.50" -> 125050 ; returns null when invalid
function toPesewas(input) {
  if (input === undefined || input === null) return null;
  const s = String(input).replace(/[,\s]/g, '').replace(/^GH[₵C]?/i, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}
const toCedis = p => (Number(p || 0) / 100).toFixed(2);

// ---- Grades (WASSCE-style scale used by remedial schools in Ghana) ---------
const GRADE_SCALE = [
  [80, 'A1', 'Excellent'], [70, 'B2', 'Very good'], [65, 'B3', 'Good'],
  [60, 'C4', 'Credit'], [55, 'C5', 'Credit'], [50, 'C6', 'Credit'],
  [45, 'D7', 'Pass'], [40, 'E8', 'Pass'], [0, 'F9', 'Fail']
];
function gradeFor(score, max = 100) {
  const pct = max > 0 ? (score / max) * 100 : 0;
  const g = GRADE_SCALE.find(x => pct >= x[0]) || GRADE_SCALE[GRADE_SCALE.length - 1];
  return { pct: Math.round(pct * 10) / 10, grade: g[1], label: g[2] };
}

// ---- Dates -----------------------------------------------------------------
function today() { return new Date().toISOString().slice(0, 10); }
function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(String(v).length <= 10 ? v + 'T00:00:00Z' : String(v).replace(' ', 'T') + 'Z');
  if (isNaN(d)) return String(v);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function fmtDateTime(v) {
  if (!v) return '—';
  const d = new Date(String(v).replace(' ', 'T') + 'Z');
  if (isNaN(d)) return String(v);
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
}

// ---- Misc ------------------------------------------------------------------
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');

// Readable temporary password (no look-alike characters)
function tempPassword(len = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}
function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain letters and numbers.';
  return null;
}
function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'programme';
}
const str = (v, max = 255) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const intOrNull = v => { const n = parseInt(v, 10); return Number.isInteger(n) ? n : null; };
const isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s));

function paginate(total, page, per = 20) {
  const pages = Math.max(1, Math.ceil(total / per));
  const p = Math.min(Math.max(parseInt(page, 10) || 1, 1), pages);
  return { page: p, pages, per, offset: (p - 1) * per, total };
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}
function toCsv(headers, rows) {
  return '﻿' + [headers, ...rows].map(r => r.map(csvEscape).join(',')).join('\r\n');
}

const CATEGORY_LABEL = { registration: 'Registration fee', tuition: 'Tuition fee', examination: 'Examination fee', other: 'Other school charges' };
const CATEGORIES = Object.keys(CATEGORY_LABEL);

module.exports = {
  ghs, toPesewas, toCedis, gradeFor, GRADE_SCALE, today, fmtDate, fmtDateTime,
  sha256, randomToken, tempPassword, passwordProblem, slugify, str, intOrNull,
  isEmail, isDate, paginate, csvEscape, toCsv, CATEGORY_LABEL, CATEGORIES
};
