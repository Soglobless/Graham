'use strict';
const nodemailer = require('nodemailer');

let transport = null;
function getTransport() {
  if (transport !== null) return transport;
  if (process.env.SMTP_HOST) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
    });
  } else {
    transport = false;
  }
  return transport;
}
const emailEnabled = () => !!getTransport();

// Sends email when SMTP is configured; otherwise logs to the console (development).
async function sendMail({ to, subject, text }) {
  const t = getTransport();
  if (!t) {
    console.log(`\n[mail not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return false;
  }
  await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
  return true;
}
module.exports = { sendMail, emailEnabled };
