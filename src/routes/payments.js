'use strict';
const express = require('express');
const crypto = require('crypto');
const { db, audit, feeSummary, finalizePayment, settings, UPLOAD_DIR } = require('../db');
const { requireLogin, requireRole } = require('../auth');
const access = require('../access');
const paystack = require('../paystack');
const receiptPdf = require('../receiptPdf');
const uploads = require('../uploads');
const U = require('../util');

const router = express.Router();

const toSqlTime = iso => { const d = new Date(iso); return isNaN(d) ? null : d.toISOString().slice(0, 19).replace('T', ' '); };

// Ask Paystack what really happened and record it. Used by the browser callback AND the webhook,
// so the outcome never depends on what the browser (or a forged request) claims.
async function verifyAndFinalize(p) {
  if (p.status === 'success') return { ok: true, payment: p };
  const d = await paystack.verify(p.reference);
  if (d.status === 'success') {
    if (Number(d.amount) !== p.amount || String(d.currency).toUpperCase() !== 'GHS') {
      audit(null, 'payment_amount_mismatch', `${p.reference} expected ${p.amount} got ${d.amount} ${d.currency}`);
      return { ok: false, reason: 'mismatch' };
    }
    const payment = finalizePayment(p.id, { method: paystack.methodLabel(d.channel), transactionId: String(d.id), paidAt: toSqlTime(d.paid_at) });
    audit(null, 'payment_success', p.reference);
    return { ok: true, payment };
  }
  if (['failed', 'abandoned', 'reversed'].includes(d.status)) {
    db.prepare("UPDATE payments SET status = 'failed' WHERE id = ? AND status = 'pending'").run(p.id);
    return { ok: false, reason: d.status };
  }
  return { ok: false, reason: 'pending' };
}

// ---- Paystack webhook (mounted in server.js, before sessions) ----------------
async function webhook(req, res) {
  if (!paystack.validSignature(req.body, req.get('x-paystack-signature'))) return res.sendStatus(401);
  res.sendStatus(200);
  try {
    const event = JSON.parse(req.body.toString('utf8'));
    if (event.event === 'charge.success' && event.data && event.data.reference) {
      const p = db.prepare('SELECT * FROM payments WHERE reference = ?').get(event.data.reference);
      if (p && p.status !== 'success') await verifyAndFinalize(p);
    }
  } catch (e) { console.error('Webhook error:', e.message); }
}

// ---- Student starts an online payment ---------------------------------------
router.post('/pay/start', requireRole('student'), async (req, res) => {
  const back = '/student/fees';
  if (!paystack.paymentsAvailable()) { req.flash('error', 'Online payment is not available right now. Please pay at the school office.'); return res.redirect(back); }
  const s = access.studentByUser(req.user.id);
  if (!s) { req.flash('error', 'Student record not found.'); return res.redirect(back); }

  const category = String(req.body.category || '');
  if (!U.CATEGORIES.includes(category)) { req.flash('error', 'Choose what you are paying for.'); return res.redirect(back); }
  const amount = U.toPesewas(req.body.amount);
  const bal = feeSummary(s.id).rows.find(r => r.category === category).balance;
  if (!amount || amount <= 0) { req.flash('error', 'Enter a valid amount, for example 250 or 250.50.'); return res.redirect(back); }
  if (bal <= 0) { req.flash('error', `You have no outstanding ${U.CATEGORY_LABEL[category].toLowerCase()}.`); return res.redirect(back); }
  if (amount > bal) { req.flash('error', `The most you can pay for ${U.CATEGORY_LABEL[category].toLowerCase()} is ${U.ghs(bal)}.`); return res.redirect(back); }

  const reference = 'GRM' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(4).toString('hex').toUpperCase();
  const r = db.prepare("INSERT INTO payments(student_id, reference, category, description, amount, gateway, status, recorded_by) VALUES(?,?,?,?,?,?, 'pending', ?)")
    .run(s.id, reference, category, `${U.CATEGORY_LABEL[category]} – ${settings().academic_year} ${settings().term}`, amount, paystack.live() ? 'paystack' : 'test', req.user.id);

  if (!paystack.live()) return res.redirect(`/pay/test-gateway/${reference}`);

  try {
    const sch = settings();
    const email = U.isEmail(s.email) ? s.email : U.isEmail(s.guardian_email) ? s.guardian_email : (process.env.PAYSTACK_FALLBACK_EMAIL || (U.isEmail(sch.email) ? sch.email.replace('@', `+${s.student_no.toLowerCase()}@`) : ''));
    if (!U.isEmail(email)) throw new Error('No valid email on file for this student. Ask the school to add one.');
    const base = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
    const data = await paystack.initialize({
      email, amount, reference, callbackUrl: `${base}/pay/callback`,
      metadata: { student_no: s.student_no, student_name: s.full_name, category }
    });
    return res.redirect(data.authorization_url);
  } catch (e) {
    db.prepare("UPDATE payments SET status = 'failed', note = ? WHERE id = ?").run(String(e.message).slice(0, 200), r.lastInsertRowid);
    console.error('Paystack initialize failed:', e.message);
    req.flash('error', 'We could not start the payment: ' + e.message);
    return res.redirect(back);
  }
});

// ---- Built-in test gateway (only when no Paystack key is set) --------------
function ownPending(req, res) {
  const p = db.prepare('SELECT p.*, s.user_id FROM payments p JOIN students s ON s.id = p.student_id WHERE p.reference = ?').get(req.params.reference);
  if (!p || p.user_id !== req.user.id || p.gateway !== 'test') { res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'Payment not found.' }); return null; }
  return p;
}
router.get('/pay/test-gateway/:reference', requireRole('student'), (req, res) => {
  if (!paystack.testGatewayAllowed()) return res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'Not available.' });
  const p = ownPending(req, res); if (!p) return;
  if (p.status !== 'pending') return res.redirect('/student/payments');
  res.render('student/test-gateway', { title: 'Test payment', p });
});
router.post('/pay/test-gateway/:reference', requireRole('student'), (req, res) => {
  if (!paystack.testGatewayAllowed()) return res.status(404).render('errors/error', { title: 'Not found', code: 404, message: 'Not available.' });
  const p = ownPending(req, res); if (!p) return;
  if (p.status !== 'pending') return res.redirect('/student/payments');
  if (req.body.outcome === 'success') {
    const method = req.body.method === 'card' ? 'Card (test)' : 'Mobile Money (test)';
    const fin = finalizePayment(p.id, { method, transactionId: 'TEST-' + crypto.randomBytes(5).toString('hex').toUpperCase() });
    audit(req.user.id, 'payment_success_test', p.reference, req.ip);
    req.flash('success', 'Payment successful (test mode). Your receipt is ready.');
    return res.redirect('/receipts/' + fin.receipt_no);
  }
  db.prepare("UPDATE payments SET status = 'failed', note = 'Cancelled / failed in test gateway' WHERE id = ?").run(p.id);
  req.flash('error', 'The payment was not completed. You have not been charged.');
  res.redirect('/student/fees');
});

// ---- Paystack redirects the browser here after checkout --------------------
router.get('/pay/callback', requireLogin, async (req, res) => {
  const reference = U.str(req.query.reference || req.query.trxref, 100);
  const p = reference && db.prepare('SELECT p.*, s.user_id AS owner FROM payments p JOIN students s ON s.id = p.student_id WHERE p.reference = ?').get(reference);
  const isStaff = ['admin', 'bursar'].includes(req.user.role);
  if (!p || (!isStaff && p.owner !== req.user.id)) { req.flash('error', 'Payment not found.'); return res.redirect('/'); }
  const fees = req.user.role === 'student' ? '/student/fees' : '/admin/payments';
  try {
    const r = paystack.live() ? await verifyAndFinalize(p) : { ok: p.status === 'success', payment: p };
    if (r.ok) { req.flash('success', 'Payment received. Thank you!'); return res.redirect('/receipts/' + r.payment.receipt_no); }
    req.flash(r.reason === 'pending' ? 'info' : 'error',
      r.reason === 'pending' ? 'Your payment is still being processed. It will appear in your payment history once confirmed.'
        : r.reason === 'mismatch' ? 'The amount paid did not match this charge, so it has been held for review. Please contact the school office.'
          : 'The payment was not completed. You have not been charged.');
  } catch (e) {
    console.error('Verify failed:', e.message);
    req.flash('error', 'We could not confirm your payment yet. If money left your account, it will be recorded automatically; otherwise contact the school office with reference ' + p.reference + '.');
  }
  res.redirect(fees);
});

// ---- Receipts ---------------------------------------------------------------
function loadReceipt(no) {
  return db.prepare(`SELECT p.*, s.full_name AS student_name, s.student_no, s.user_id AS student_user_id,
      c.name AS class_name, pr.name AS programme_name
    FROM payments p JOIN students s ON s.id = p.student_id
    LEFT JOIN classes c ON c.id = s.class_id LEFT JOIN programmes pr ON pr.id = c.programme_id
    WHERE p.receipt_no = ? AND p.status = 'success'`).get(no);
}
function receiptFor(req, res) {
  const r = loadReceipt(req.params.receiptNo);
  const allowed = r && (['admin', 'bursar'].includes(req.user.role) || (req.user.role === 'student' && r.student_user_id === req.user.id));
  if (!allowed) { res.status(r ? 403 : 404).render('errors/error', { title: r ? 'Access denied' : 'Not found', code: r ? 403 : 404, message: r ? 'You do not have permission to view this receipt.' : 'Receipt not found.' }); return null; }
  return r;
}
router.get('/receipts/:receiptNo', requireLogin, (req, res) => {
  const r = receiptFor(req, res); if (!r) return;
  res.render('receipt', { title: 'Receipt ' + r.receipt_no, r, back: req.user.role === 'student' ? '/student/receipts' : '/admin/receipts' });
});
router.get('/receipts/:receiptNo/pdf', requireLogin, (req, res) => {
  const r = receiptFor(req, res); if (!r) return;
  const sch = settings();
  const logoPath = sch.logo && /\.(png|jpg)$/.test(sch.logo) ? uploads.filePath('branding', sch.logo) : null;
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Receipt-${r.receipt_no}.pdf"`, 'Cache-Control': 'no-store' });
  receiptPdf(res, r, sch, logoPath);
});

module.exports = { router, webhook, verifyAndFinalize };
