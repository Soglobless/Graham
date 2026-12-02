'use strict';
// End-to-end smoke test: boots the real app on a throw-away database and drives it over HTTP.
// Run with:  npm test
const os = require('os'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-test-'));
process.env.DATA_DIR = dir;
process.env.DB_FILE = path.join(dir, 'test.db');
process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSWORD = 'Admin@12345';
process.env.PAYSTACK_SECRET_KEY = '';
process.env.LOGIN_RATE_LIMIT = '1000';
process.env.FORM_RATE_LIMIT = '1000';
execFileSync(process.execPath, [path.join(__dirname, '..', 'src', 'seed.js'), '--demo'], { env: process.env, stdio: 'ignore' });

const app = require('../server');
const { db } = require('../src/db');

let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra ? '  -> ' + extra : '')); } };

class Client {
  constructor(base) { this.base = base; this.jar = {}; }
  async req(method, url, body) {
    const headers = { Cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    let payload;
    if (body) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(body).toString(); }
    const res = await fetch(this.base + url, { method, headers, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (/expires=Thu, 01 Jan 1970/i.test(c) || v === '') delete this.jar[k]; else this.jar[k] = v;
    }
    return res;
  }
  async get(url) { const r = await this.req('GET', url); r.text_ = await r.text(); return r; }
  async follow(url) { let r = await this.get(url), n = 0; while (r.status >= 300 && r.status < 400 && n++ < 6) r = await this.get(r.headers.get('location')); return r; }
  async csrf(page = '/login') { const r = await this.get(page); const m = /name="_csrf" value="([^"]+)"/.exec(r.text_); return m && m[1]; }
  async post(url, body, page) { const t = await this.csrf(page || '/login'); const r = await this.req('POST', url, { _csrf: t, ...body }); r.text_ = await r.text(); return r; }
  async login(user, pw) { return this.post('/login', { username: user, password: pw }); }
}

(async () => {
  const server = app.listen(0);
  const base = 'http://127.0.0.1:' + server.address().port;
  const anon = new Client(base);
  const bur = new Client(base);

  console.log('\nPublic website');
  for (const p of ['/', '/about', '/programmes', '/teachers', '/gallery', '/activities', '/testimonials', '/contact', '/location', '/enroll', '/login', '/forgot']) {
    const r = await anon.get(p); ok(r.status === 200 && /Graham Remedials/.test(r.text_), `GET ${p} renders`, r.status);
  }
  ok((await anon.get('/nope')).status === 404, '404 page');
  const home = (await anon.get('/')).text_;
  ok(/Enroll Now/.test(home) && /Student Login/.test(home), 'hero has Enroll Now + Student Login buttons');

  console.log('\nForms & protection');
  let r = await anon.req('POST', '/contact', { name: 'x', message: 'y', email: 'a@b.com' });
  ok(r.status === 403, 'POST without CSRF token is rejected');
  r = await anon.post('/contact', { name: 'Ama Parent', phone: '0240000000', message: 'Do you have evening classes?' });
  ok(r.status === 302 && db.prepare('SELECT COUNT(*) c FROM contact_messages').get().c === 1, 'contact message stored');
  r = await anon.post('/enroll', { full_name: 'New Applicant', phone: '0241111111', guardian_name: 'Mr Applicant', programme_id: '1' }, '/enroll');
  ok(r.status === 200 && /received/i.test(r.text_) && db.prepare("SELECT COUNT(*) c FROM applications WHERE full_name='New Applicant'").get().c === 1, 'enrollment application stored');
  r = await anon.post('/webhooks/paystack', {});
  ok((await fetch(base + '/webhooks/paystack', { method: 'POST', body: '{}' })).status === 401, 'Paystack webhook rejects unsigned requests');

  console.log('\nAccess control (anonymous)');
  for (const p of ['/admin', '/admin/students', '/teacher', '/student', '/student/fees', '/receipts/GRM-RCT-2026-000001']) {
    r = await anon.get(p); ok(r.status === 302 && r.headers.get('location') === '/login', `${p} redirects to login`, r.status);
  }
  ok((await anon.get('/media/student/whatever.jpg')).status === 403, 'student photos are not public');

  console.log('\nLogin');
  const bad = new Client(base); r = await bad.login('admin', 'wrong-password');
  ok(/Incorrect/.test((await bad.follow('/login')).text_), 'wrong password rejected');

  const admin = new Client(base);
  r = await admin.login('admin', 'Admin@12345');
  ok(r.headers.get('location') === '/admin', 'admin redirected to /admin');
  r = await admin.get('/admin');
  ok(r.status === 302 && r.headers.get('location') === '/account/password', 'first login forces password change');
  r = await admin.post('/account/password', { current: 'Admin@12345', password: 'Better@Pass99', confirm: 'Better@Pass99' }, '/account/password');
  ok(r.status === 302, 'admin changes password');
  r = await admin.get('/admin');
  ok(r.status === 200 && /Active students/.test(r.text_) && /Outstanding fees/.test(r.text_) && /Register Payment/.test(r.text_) && /Generate Receipt/.test(r.text_), 'admin dashboard shows statistics and quick actions');

  console.log('\nHomepage photo');
  {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const form = new FormData(); form.append('image', new Blob([png], { type: 'image/png' }), 'hero.png');
    const tok = await admin.csrf('/admin/website');
    const cookie = Object.entries(admin.jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const up = await fetch(`${base}/admin/website/hero?_csrf=${tok}`, { method: 'POST', headers: { Cookie: cookie }, body: form, redirect: 'manual' });
    ok(up.status === 302, 'admin uploads homepage photo');
    const hp = (await new Client(base).get('/')).text_;
    const m = /src="(\/media\/hero\/[^"]+)"/.exec(hp);
    ok(!!m, 'home page uses the uploaded photo');
    ok(m && (await fetch(base + m[1])).status === 200, 'homepage photo is publicly viewable');
    const bad = new FormData(); bad.append('image', new Blob(['not an image'], { type: 'image/png' }), 'x.png');
    const up2 = await fetch(`${base}/admin/website/hero?_csrf=${tok}`, { method: 'POST', headers: { Cookie: cookie }, body: bad, redirect: 'manual' });
    ok(up2.status === 302 && (await new Client(base).get('/')).text_.includes(m[1]), 'non-image upload rejected, photo unchanged');
  }

  console.log('\nAdmin: student management');
  const cls = db.prepare("SELECT id FROM classes WHERE name = 'Science A'").get().id;
  r = await admin.post('/admin/students', { full_name: 'Efua Test', dob: '2005-04-12', gender: 'Female', phone: '0245550000', guardian_name: 'Mr Test', guardian_phone: '0205550000', class_id: String(cls), apply_fees: '1' }, '/admin/students/new');
  const created = db.prepare("SELECT * FROM students WHERE full_name = 'Efua Test'").get();
  ok(r.status === 302 && created && /^GRM-\d{4}-\d{4}$/.test(created.student_no), 'student added with auto-generated ID', created && created.student_no);
  const prof = (await admin.get('/admin/students/' + created.id)).text_;
  const tmpPw = (/<code>([^<]+)<\/code>[\s\S]*?<code>([^<]+)<\/code>/.exec(prof) || [])[2];
  ok(tmpPw && tmpPw.length >= 8, 'temporary password shown once to admin');
  ok(db.prepare('SELECT COUNT(*) c FROM charges WHERE student_id = ?').get(created.id).c === 3, 'programme fees applied as charges');
  ok(db.prepare('SELECT password_hash FROM users WHERE id = ?').get(created.user_id).password_hash.startsWith('$2'), 'password stored as bcrypt hash');
  r = await admin.get('/admin/students?q=Efua'); ok(/Efua Test/.test(r.text_), 'student search works');
  r = await admin.get('/admin/search?q=GRM-2026-0001'); ok(r.status === 200, 'global search works');

  console.log('\nStudent portal');
  const stu = new Client(base);
  r = await stu.login(created.student_no, tmpPw);
  ok(r.headers.get('location') === '/student', 'student redirected to /student');
  r = await stu.get('/student/fees');
  ok(r.status === 302 && r.headers.get('location') === '/account/password', 'new student must change password first');
  await stu.post('/account/password', { current: tmpPw, password: 'Student@2026', confirm: 'Student@2026' }, '/account/password');
  for (const p of ['/student', '/student/profile', '/student/subjects', '/student/results', '/student/attendance', '/student/fees', '/student/payments', '/student/receipts', '/student/announcements']) {
    r = await stu.get(p); ok(r.status === 200, `student ${p}`, r.status);
  }
  ok((await stu.get('/admin')).status === 403, 'student blocked from /admin');
  ok((await stu.get('/teacher')).status === 403, 'student blocked from /teacher');
  ok((await stu.get('/admin/students')).status === 403, 'student blocked from student list');

  console.log('\nOnline payment + receipt');
  r = await stu.post('/pay/start', { category: 'tuition', amount: '999999' }, '/student/fees');
  ok(db.prepare('SELECT COUNT(*) c FROM payments WHERE student_id = ?').get(created.id).c === 0, 'cannot pay more than the balance');
  r = await stu.post('/pay/start', { category: 'tuition', amount: '500.00' }, '/student/fees');
  const gw = r.headers.get('location');
  ok(/^\/pay\/test-gateway\/GRM/.test(gw || ''), 'payment started, sent to gateway', gw);
  const pend = db.prepare("SELECT * FROM payments WHERE student_id = ?").get(created.id);
  ok(pend && pend.status === 'pending' && !pend.receipt_no, 'payment pending – no receipt until confirmed');
  r = await stu.post(gw, { outcome: 'success', method: 'momo' }, gw);
  const receiptUrl = r.headers.get('location');
  ok(/^\/receipts\/GRM-RCT-/.test(receiptUrl || ''), 'success redirects to receipt', receiptUrl);
  const paid = db.prepare('SELECT * FROM payments WHERE id = ?').get(pend.id);
  ok(paid.status === 'success' && paid.amount === 50000 && paid.receipt_no && paid.transaction_id, 'transaction recorded automatically', JSON.stringify(paid));
  r = await stu.get(receiptUrl);
  ok(r.status === 200 && /PAYMENT RECEIPT/.test(r.text_) && r.text_.includes(created.student_no) && /500\.00/.test(r.text_), 'receipt shows student, ID and amount');
  r = await stu.req('GET', receiptUrl + '/pdf'); const buf = Buffer.from(await r.arrayBuffer());
  ok(r.status === 200 && /pdf/.test(r.headers.get('content-type')) && buf.slice(0, 4).toString() === '%PDF', 'receipt downloads as a PDF');
  const other = db.prepare("SELECT receipt_no FROM payments WHERE student_id != ? AND receipt_no IS NOT NULL LIMIT 1").get(created.id);
  ok((await stu.get('/receipts/' + other.receipt_no)).status === 403, "student cannot open another student's receipt");
  ok(/500\.00/.test((await stu.get('/student/payments')).text_), 'payment appears in payment history');
  const fees = (await stu.get('/student/fees')).text_;
  ok(/Total paid/.test(fees), 'fees page reflects the payment');
  r = await stu.post(gw, { outcome: 'success' }, gw);
  ok(db.prepare("SELECT COUNT(*) c FROM payments WHERE student_id = ? AND status='success'").get(created.id).c === 1, 'replaying a completed payment does not double-record');

  console.log('\nTeacher portal');
  const t1 = new Client(base); r = await t1.login('teacher1@demo.test', 'Demo@12345');
  ok(r.headers.get('location') === '/teacher', 'teacher redirected to /teacher');
  for (const p of ['/teacher', '/teacher/classes', '/teacher/students', '/teacher/attendance', '/teacher/results', '/teacher/materials', '/teacher/profile']) { r = await t1.get(p); ok(r.status === 200, `teacher ${p}`, r.status); }
  ok((await t1.get('/admin')).status === 403, 'teacher blocked from /admin');
  const c2 = db.prepare("SELECT id FROM classes WHERE name = 'Business A'").get().id;
  const s1 = db.prepare("SELECT id FROM students WHERE student_no = 'GRM-2026-0001'").get().id;
  r = await t1.post('/teacher/attendance', { class_id: String(cls), date: new Date().toISOString().slice(0, 10), ['status_' + s1]: 'late' }, '/teacher/attendance');
  ok(db.prepare("SELECT status FROM attendance WHERE student_id = ? AND date = ?").get(s1, new Date().toISOString().slice(0, 10)).status === 'late', 'teacher marks attendance for own class');
  r = await t1.post('/teacher/attendance', { class_id: String(c2), date: new Date().toISOString().slice(0, 10) }, '/teacher/attendance');
  ok(r.status === 403, "teacher cannot mark attendance for someone else's class");
  const math = db.prepare("SELECT id FROM subjects WHERE name = 'Core Mathematics'").get().id;
  const eng = db.prepare("SELECT id FROM subjects WHERE name = 'English Language'").get().id;
  const body = { year: '2026/2027', term: 'Term 1', assessment: 'Class test 2', max: '100', ['score_' + s1]: '77', ['remark_' + s1]: 'Great improvement' };
  r = await t1.post('/teacher/results', { pair: `${cls}:${math}`, ...body }, '/teacher/results');
  ok(db.prepare("SELECT score FROM results WHERE student_id = ? AND subject_id = ? AND assessment = 'Class test 2'").get(s1, math).score === 77, 'teacher enters results for assigned subject');
  r = await t1.post('/teacher/results', { pair: `${cls}:${eng}`, ...body }, '/teacher/results');
  ok(r.status === 403, 'teacher cannot enter results for a subject they are not assigned');
  r = await t1.post('/teacher/results', { pair: `${cls}:${math}`, ...body, ['score_' + s1]: '150' }, '/teacher/results');
  ok(db.prepare("SELECT score FROM results WHERE student_id = ? AND subject_id = ? AND assessment = 'Class test 2'").get(s1, math).score === 77, 'out-of-range score rejected');
  const outsider = db.prepare("SELECT id FROM students WHERE class_id = ?").get(c2).id;
  ok((await t1.get('/teacher/students/' + outsider)).status === 403, "teacher cannot view students outside their classes");
  const stuA = new Client(base); await stuA.login('GRM-2026-0001', 'Demo@12345');
  ok(/77/.test((await stuA.get('/student/results')).text_), 'student sees the result the teacher entered');

  console.log('\nBursar');
  r = await bur.login('bursar@demo.test', 'Demo@12345');
  ok(r.headers.get('location') === '/admin', 'bursar redirected to finance dashboard');
  r = await bur.post('/admin/payments', { student_no: 'GRM-2026-0002', category: 'tuition', amount: '300', method: 'Cash', date: new Date().toISOString().slice(0, 10) }, '/admin/payments/new');
  ok(/^\/receipts\/GRM-RCT-/.test(r.headers.get('location') || ''), 'bursar registers a payment and gets a receipt');
  ok((await bur.get('/admin/users')).status === 403, 'bursar blocked from Users');
  ok((await bur.get('/admin/website')).status === 403, 'bursar blocked from Website content');
  ok((await bur.get('/admin/settings')).status === 403, 'bursar blocked from Settings');
  ok((await bur.get('/admin/students/new')).status === 403, 'bursar cannot add students');
  r = await bur.get('/admin/payments?q=GRM-2026-0002'); ok(r.status === 200 && /GRM-RCT/.test(r.text_), 'payment search works');
  r = await bur.get('/admin/reports'); ok(r.status === 200, 'reports page loads');

  ok((await admin.get('/admin/reports/not-a-report')).status === 404, 'unknown report is 404');
  console.log('\nReports');
  for (const k of ['students', 'payments', 'outstanding', 'teachers', 'attendance', 'results', 'registrations']) {
    r = await admin.get('/admin/reports/' + k); ok(r.status === 200, `report: ${k}`, r.status);
  }

  console.log('\nAccount lifecycle');
  r = await admin.post(`/admin/students/${created.id}/status`, { active: '0' }, '/admin/students/' + created.id);
  const gone = new Client(base); await gone.login(created.student_no, 'Student@2026');
  ok(/deactivated/i.test((await gone.follow('/login')).text_), 'deactivated student cannot log in');
  ok((await stu.get('/student')).status === 302, 'deactivated student\'s existing session is cut off');
  await admin.post(`/admin/students/${created.id}/status`, { active: '1' }, '/admin/students/' + created.id);
  const back = new Client(base); r = await back.login(created.student_no, 'Student@2026');
  ok(r.headers.get('location') === '/student', 'reactivated student can log in again');

  console.log('\nPassword reset');
  const fg = new Client(base);
  await fg.post('/forgot', { identifier: 'teacher2@demo.test' }, '/forgot');
  const link = (/\/reset\/([a-f0-9]{64})/.exec((await fg.get('/forgot')).text_) || [])[1];
  ok(!!link, 'reset link generated (shown on screen in dev mode only)');
  r = await fg.post('/reset/' + link, { password: 'NewPass@2026', confirm: 'NewPass@2026' }, '/reset/' + link);
  ok(r.headers.get('location') === '/login', 'password reset completes');
  r = await new Client(base).login('teacher2@demo.test', 'NewPass@2026');
  ok(r.headers.get('location') === '/teacher', 'can log in with the new password');
  r = await fg.get('/reset/' + link); ok(r.status === 302, 'reset link cannot be used twice');

  console.log('\nLogout');
  r = await admin.post('/logout', {}, '/admin');
  ok(r.status === 302 && /loggedout/.test(r.headers.get('location')), 'logout works');
  r = await admin.get('/admin'); ok(r.status === 302 && r.headers.get('location') === '/login', 'session is gone after logout');

  console.log(`\n${pass} passed, ${fail} failed`);
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
