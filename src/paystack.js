'use strict';
const crypto = require('crypto');

const BASE = 'https://api.paystack.co';
const secret = () => process.env.PAYSTACK_SECRET_KEY || '';
const live = () => !!secret();
// The built-in test gateway only exists outside production (or when explicitly allowed).
const testGatewayAllowed = () => !live() && (process.env.NODE_ENV !== 'production' || process.env.ALLOW_TEST_GATEWAY === 'true');
const paymentsAvailable = () => live() || testGatewayAllowed();

async function api(path, options = {}) {
  const res = await fetch(BASE + path, {
    ...options,
    headers: { Authorization: `Bearer ${secret()}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(20000)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status === false) throw new Error(json.message || `Paystack error (${res.status})`);
  return json.data;
}

// amount is in pesewas (Paystack's smallest GHS unit), exactly how we store it.
function initialize({ email, amount, reference, callbackUrl, metadata }) {
  return api('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email, amount, reference, currency: 'GHS', callback_url: callbackUrl,
      channels: ['mobile_money', 'card', 'bank'],
      metadata
    })
  });
}
const verify = reference => api('/transaction/verify/' + encodeURIComponent(reference));

function validSignature(rawBody, signature) {
  if (!live() || !signature || !rawBody) return false;
  const expected = crypto.createHmac('sha512', secret()).update(rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function methodLabel(channel) {
  return ({ mobile_money: 'Mobile Money', card: 'Card', bank: 'Bank transfer', bank_transfer: 'Bank transfer', ussd: 'USSD', qr: 'QR' })[channel] || 'Online';
}

module.exports = { live, testGatewayAllowed, paymentsAvailable, initialize, verify, validSignature, methodLabel };
