# Graham Remedials – website & school management system

Node.js 22+ + Express + SQLite (built in – no extra build tools needed). One server gives you the public website and the Admin, Bursar, Teacher and Student portals.

## Run it (5 minutes)
```bash
npm install
npm run seed:demo      # first admin + sample teachers/students (for trying it out)
npm start              # http://localhost:3000
```
For a real launch use `npm run seed` instead (no demo data). It prints the first admin login (`admin`); you must change the password on first login.

Demo logins (password `Demo@12345`): `bursar@demo.test`, `teacher1@demo.test`, `teacher2@demo.test`, students `GRM-2026-0001` … `0006`.

## First things to do as admin
1. **Settings** – school name, address, phone, email, logo, Google Maps embed URL, current term.
2. **Classes → Programmes** – set the real registration / tuition / exam fees (seeded at GH₵ 0).
3. **Classes** – create classes; **Teachers** – add teachers and assign subjects + classes.
4. **Students** – register students (ID like `GRM-2026-0001` and a temporary password are generated).
5. **Website** – upload gallery photos, activities and (real) testimonials.

## Payments (Paystack, Mobile Money)
Set `PAYSTACK_SECRET_KEY` in `.env`. In the Paystack dashboard set the webhook URL to `https://YOUR-DOMAIN/webhooks/paystack`.
Payments are always confirmed server-side with Paystack (callback and webhook) before a receipt is issued; the amount is checked against the charge. Without a key, a clearly labelled TEST gateway is used outside production.

## Roles
| Role | Can do |
|---|---|
| Admin | everything |
| Bursar | payments, receipts, finance reports, view students |
| Teacher | only their assigned classes/subjects: attendance, results, materials, remarks |
| Student | own profile, results, attendance, fees, payments, receipts, announcements |

## Security built in
bcrypt hashing · login lockout + rate limiting · CSRF tokens · secure session cookies · role checks on every route · student photos/materials served only to permitted users · uploads validated · helmet CSP · audit log · password reset by emailed one-time link.

## Tests
`npm test` boots the app on a temporary database and checks ~100 flows (login per role, access control, enrolment, payment → receipt → PDF, attendance, results, reports, password reset).

## Adding features later
Add tables/columns in `src/db.js`, a router in `src/routes/`, views in `views/`, and a link in `src/nav.js`. Nothing else needs to change.

## Deploying
Any Node host (Render, Railway, a VPS). Keep the `data/` folder on persistent storage (or set `DATA_DIR`) – it holds the database and uploads. Back it up regularly. Use HTTPS.
