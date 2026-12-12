# Setting up Shukuriyya from a new, empty Supabase project

Everything here is done by you (the owner). Never paste passwords or keys into chat: they only ever go into
`.env.local` on your computer, the GitHub secrets page and the Vercel settings page.

## 1. Supabase (the database and sign-in)
1. Create a new project (supabase.com). Pick a region near the shop and set a strong database password; keep it safe.
2. **Authentication → Sign In / Providers → Email:** turn **"Allow new users to sign up" OFF** (staff are created from inside
   the system; there is no public sign-up). Leave "Confirm email" as you prefer.
3. **Authentication → URL Configuration:** set **Site URL** to the live address (for example `https://shukuriyya.vercel.app`,
   later your own domain) and add it under Redirect URLs. Add `http://localhost:5173` while developing.
4. **Connect** (top bar) → copy three things into `.env.local` (copy `.env.example` first):
   - `VITE_SUPABASE_URL` (Project URL)
   - `VITE_SUPABASE_ANON_KEY` (the public "anon" / "publishable" key)
   - `SUPABASE_DB_URL` (Session pooler URI, with your database password filled in)
   The `service_role` / secret key is never used here: do not copy it anywhere.

## 2. Build the database (from this folder)
```
cd scripts/migrate
npm install
node apply.js --target=supabase
```
This applies every file in `supabase/migrations/` once, in order (21 files). The last five add the starter lists and settings
(Nigeria and its states, Naira, payment types, units, time zones, the company profile row and site settings). It only fills
empty tables, so it is safe to re-run. and the table permissions that newer Supabase projects no longer give automatically (without them every screen would say "permission denied"; what each person may see is still decided by the row-level rules). The third lets the sign-in and landing pages show your company name and logo. Nothing else is created: no customers, items, sales or staff.

## 3. The first administrator
1. In Supabase: **Authentication → Users → Add user → Create new user**: enter your email and a password, and tick
   **Auto Confirm User**.
2. Then, from `scripts/migrate`:
   ```
   node bootstrap-admin.js --username=YourName
   ```
   This links that login to a Super Admin profile. (If there is more than one login, add `--email=you@example.com`.)
3. Sign in to the system with that email and password. Everyone else is added from **Users & Roles** inside the system.

## 4. Make it yours (inside the system, as Super Admin)
- **Settings → Company Profile:** name, address, phone, email, upload the logo (it appears across the system and on printed invoices) and signature.
- **Settings → Site:** currency, date format, the public landing page on/off.
- Roles and permissions, categories, brands, units, items, customers and suppliers.

## 5. GitHub and Vercel
1. Create a new **private** GitHub repository. In this folder: `git remote add origin <its address>` then `git push -u origin main`.
   Run `node scripts/check-secrets.mjs` first; it must pass.
2. Vercel: **Add New → Project → Import** the GitHub repository. The framework (Vite), build command and output folder, the
   single-page redirect and the security headers are already in `vercel.json`. Before the first deploy, under **Environment
   Variables** add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the same two public values as in `.env.local`), for
   Production and Preview, then deploy. If you add or change them later, redeploy so the site picks them up.
3. GitHub → **Settings → Secrets and variables → Actions:** add `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_DB_URL`
   (see [BACKUP.md](BACKUP.md)), then run the "Backup (every 3 days) and keep-alive" workflow once and check both jobs are green.
   This also stops Supabase's free plan from pausing the project for inactivity.

## 6. Check it works
- `node test-money.js --target=local` and `node test-staff.js --target=local` (in `scripts/migrate`) prove the money rules
  (198 checks, including the Damages, dashboard-period and receipt-setting rules) and staff sign-ins (41 checks); both also pass against the live Supabase project, rolled back. They need a throwaway local Postgres: create an empty database, run
  `psql -f local-auth-stub.sql` on it, `PG_URL=postgresql://postgres@127.0.0.1:5433/<name> node apply.js --target=local`,
  then run the tests with the same `PG_URL`. Everything runs inside a transaction that is rolled back.
- Settings → Backup → **Download backup** once the first real records exist.

## After running tests on a real project
Tests roll back their records, but a rolled-back insert still uses up a number, so the first real sale or customer would get
a code like SL0045 instead of SL0001. Run `node reset-counters.js --target=supabase` (in `scripts/migrate`) once, before real
use: it only moves counters to just after the highest existing record and changes no data.

## Known to-dos for this copy
- The landing page is written for building materials. Its six product groups are the `RANGE` list at the top of
  `src/landing/Landing.tsx`; edit them to match the shop. The phone and WhatsApp buttons appear once a phone number is saved
  in Company Profile.
- The company name and logo saved under Company Profile show on the sign-in page, sidebar, landing page, printed documents
  and the browser tab icon. `public/logo*.webp` is only the placeholder shown until a logo is uploaded.
- The tests in `scripts/migrate/to-port/` need sample data before they can run; see the README there.
