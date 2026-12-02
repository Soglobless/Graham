'use strict';
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const { DATA_DIR } = require('./src/db');
const SqliteStore = require('./src/sessionStore');
const { attach, csrf, requireRole } = require('./src/auth');

const isProd = process.env.NODE_ENV === 'production';
const app = express();

app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      frameSrc: ['https://www.google.com', 'https://maps.google.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'self'"],
      // Paystack checkout is reached by redirect after the payment form is submitted.
      formAction: ["'self'", 'https://checkout.paystack.com', 'https://*.paystack.com'],
      ...(isProd ? { upgradeInsecureRequests: [] } : {})
    }
  }
}));

app.use(express.static(path.join(__dirname, 'public'), { maxAge: isProd ? '1d' : 0 }));

// Paystack webhook needs the raw bytes to verify its signature, and no session.
const payments = require('./src/routes/payments');
app.post('/webhooks/paystack', express.raw({ type: '*/*', limit: '1mb' }), payments.webhook);

app.use(express.urlencoded({ extended: false, limit: '200kb' }));

// Session secret: from environment, or generated once and kept in the data folder.
function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(DATA_DIR, '.session_secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8');
}
app.use(session({
  name: 'grm.sid',
  secret: sessionSecret(),
  store: new SqliteStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd && process.env.COOKIE_SECURE !== 'false',
    maxAge: 8 * 60 * 60 * 1000
  }
}));
app.use(attach);
app.use(csrf);

// Never let browsers cache logged-in pages (important after logout on shared computers).
app.use((req, res, next) => {
  if (req.user) res.set('Cache-Control', 'no-store');
  next();
});

app.use('/', require('./src/routes/public'));
app.use('/', require('./src/routes/auth'));
app.use('/media', require('./src/routes/media'));
app.use('/', payments.router);
app.use('/admin', requireRole('admin', 'bursar'), require('./src/routes/admin'));
app.use('/teacher', requireRole('teacher'), require('./src/routes/teacher'));
app.use('/student', requireRole('student'), require('./src/routes/student'));

app.use((req, res) => {
  res.status(404).render('errors/error', { title: 'Page not found', code: 404, message: 'The page you are looking for does not exist.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).render('errors/error', {
    title: 'Something went wrong', code: 500,
    message: isProd ? 'An unexpected error occurred. Please try again.' : String(err && err.message)
  });
});

const PORT = Number(process.env.PORT || 3000);
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Graham Remedials running on http://localhost:${PORT}`);
    const ps = require('./src/paystack');
    console.log(ps.live() ? 'Payments: Paystack LIVE keys configured' : ps.testGatewayAllowed() ? 'Payments: built-in TEST gateway (set PAYSTACK_SECRET_KEY for real payments)' : 'Payments: disabled (no PAYSTACK_SECRET_KEY)');
  });
}
module.exports = app;
