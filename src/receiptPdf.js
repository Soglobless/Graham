'use strict';
const PDFDocument = require('pdfkit');

const GREEN = '#0f3d2e';
const LIGHT = '#a7e3b5';
// The standard PDF fonts have no GH₵ glyph, so the PDF uses "GHS".
const money = p => 'GHS ' + (Number(p) / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = v => {
  const d = new Date(String(v).replace(' ', 'T') + 'Z');
  return isNaN(d) ? String(v || '') : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
};

function receiptPdf(stream, r, school, logoPath) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Receipt ${r.receipt_no}`, Author: school.school_name } });
  doc.pipe(stream);

  // Header band
  doc.rect(0, 0, doc.page.width, 112).fill(GREEN);
  let logoDrawn = false;
  if (logoPath) { try { doc.image(logoPath, 50, 28, { fit: [56, 56] }); logoDrawn = true; } catch (e) { /* fall back to monogram */ } }
  if (!logoDrawn) {
    doc.roundedRect(50, 28, 56, 56, 10).fill('#ffffff');
    doc.fillColor(GREEN).font('Helvetica-Bold').fontSize(34).text((school.school_name || 'G').trim()[0].toUpperCase(), 50, 36, { width: 56, align: 'center' });
    doc.rect(62, 76, 32, 3).fill(LIGHT.replace('#', '#'));
  }
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text(school.school_name, 122, 30, { width: 420 });
  doc.font('Helvetica').fontSize(9).fillColor(LIGHT)
    .text([school.address, school.phone, school.email].filter(Boolean).join('  |  '), 122, 58, { width: 420 });

  // Title
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(18).text('OFFICIAL RECEIPT', 50, 138);
  doc.font('Helvetica').fontSize(10).fillColor('#374151')
    .text(`Receipt No: ${r.receipt_no}`, 330, 138, { width: 215, align: 'right' })
    .text(`Date: ${when(r.paid_at)}`, 330, 153, { width: 215, align: 'right' });

  // Detail rows
  let y = 195;
  const row = (label, value) => {
    const v = String(value === undefined || value === null || value === '' ? '—' : value);
    doc.font('Helvetica').fontSize(8.5).fillColor('#6b7280').text(label.toUpperCase(), 50, y + 2, { width: 150 });
    doc.font('Helvetica').fontSize(11).fillColor('#111827');
    const h = doc.heightOfString(v, { width: 335 });
    doc.text(v, 210, y, { width: 335 });
    y += Math.max(24, h + 12);
    doc.moveTo(50, y - 6).lineTo(545, y - 6).lineWidth(0.5).strokeColor('#e5e7eb').stroke();
  };
  row('Student name', r.student_name);
  row('Student ID', r.student_no);
  row('Programme / class', [r.programme_name, r.class_name].filter(Boolean).join(' – '));
  row('Payment description', r.description || r.category);
  row('Payment method', r.method);
  row('Transaction ID', r.transaction_id || r.reference);
  row('Payment status', 'PAID');

  // Amount box
  y += 12;
  doc.roundedRect(50, y, 495, 64, 8).fill('#f0faf3');
  doc.fillColor(GREEN).font('Helvetica').fontSize(10).text('AMOUNT PAID', 70, y + 14);
  doc.font('Helvetica-Bold').fontSize(24).text(money(r.amount), 70, y + 29);
  doc.roundedRect(430, y + 16, 95, 32, 6).lineWidth(1.5).strokeColor(GREEN).stroke();
  doc.font('Helvetica-Bold').fontSize(14).fillColor(GREEN).text('PAID', 430, y + 24, { width: 95, align: 'center' });

  // Footer
  doc.font('Helvetica').fontSize(9).fillColor('#6b7280')
    .text(school.receipt_footer || '', 50, y + 90, { width: 495, align: 'center' });
  doc.fontSize(8).text(`Reference: ${r.reference}`, 50, doc.page.height - 70, { width: 495, align: 'center' });
  doc.end();
}
module.exports = receiptPdf;
