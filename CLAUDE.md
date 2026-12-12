# Shukuriyya: project notes for Claude

Inventory, POS, purchasing and accounting system for **Shukuriyya**, a building-materials business in Nigeria.
React + Vite + TypeScript + Tailwind frontend (Vercel), Supabase (Postgres + Auth + Storage) backend.
This project started as a clean copy of an earlier client's system; nothing of that client's data or keys is in it.

## Standing rules (the owner's, carried over from the earlier project; ask if any differ for this client)
- English only. Naira (₦). Printing: A4 and 80 mm receipts.
- Keep the original menus, labels and routes unless the owner asks for a change.
- No public sign-up (it is switched off in Supabase). Staff are created from Users & Roles.
- Selling beyond stock is allowed.
- Never ask for, print or paste passwords, database strings or keys in chat. Keys live only in `.env.local`
  (git-ignored), GitHub secrets and Vercel settings.
- The `service_role` / secret key must never be used in, or appear in, the browser code or this repository.
- `node scripts/check-secrets.mjs` must pass before any push. Only the public anon key may be in the site.
- No Docker. Windows machine; Postgres for local tests runs natively (port 5433 by convention).
- Ask before anything destructive on the real database (restore with `--replace`, deleting data). Tests on the
  real database run only in rolled-back transactions.
- Do not create accounts or enter real credentials on production.
- Test before saying something works; report failures plainly.

## Where things are
- `src/` app code. `src/config/menu.ts` menu, `src/config/permissions.ts` permission keys, `src/landing/` public page.
- `supabase/migrations/` numbered SQL: structure, row-level security, money functions, audit, backup, and
  `20261211000100_starter_data.sql` (starter lists and settings, only into empty tables) and
  `20261211000200_api_table_grants.sql` (table access for signed-in staff; newer Supabase projects do not grant it by default) and
  `20261212000100_damages.sql` (the Damages feature: `db_damages`, `save_damage`, `delete_damage`, `damages_summary`; a damage
  takes its quantity off stock, is valued at the item's purchase price when logged, and is a separate "Damages" line in Profit & Loss) and
  `20261213000100_dashboard_period_and_receipts.sql` (`dashboard_period(from, to)`: the dashboard for any period, with the same
  profit figures as Profit & Loss and "Purchases" meaning received purchases everywhere; plus `receipt_paper` a4 / 80mm / 58mm,
  `receipt_show_logo`, `receipt_show_qr` on `db_sitesettings`, edited in Settings → Site Settings → Receipts).
- `scripts/migrate/` database tools: `apply.js` (migrations), `bootstrap-admin.js` (first Super Admin),
  `restore-backup.js`, `test-money.js` + `test-staff.js` (pass on an empty database), `to-port/` (tests that need
  sample data).
- `docs/NEW_CLIENT_SETUP.md` how this system is stood up; `docs/BACKUP.md` backups and keep-alive.
- `.github/workflows/backup.yml` backup every 3 days and a daily keep-alive (stops Supabase pausing the project).

## Facts worth knowing
- Money is changed only by database functions (`save_sale` etc.), one at a time under an advisory lock; the browser
  never writes money tables directly. Row Level Security is on every table.
- Settings → Company Profile saves company row 1; Settings → Site saves site-settings row 1 (both created by the starter data).
- The company name and logo come from Company Profile and show on the sign-in page, sidebar, top bar, landing page, printed
  documents and the browser tab icon. They are read through the public `public_site_info()` function (`src/landing/publicInfo.ts`,
  `useBrand()`); `public/logo*.webp` is only the placeholder shown until a logo is uploaded.
- Look: pine-teal brand with amber accents on warm stone (light) or a lighter graphite (dark). All colours are tokens at the top
  of `src/index.css` (`brand-*`, `ink-*`, page, and the `html.dark` block); change them there, not per page. The landing page has
  its own palette in `src/landing/landing.css`. Printed documents keep their own colours.
- Old tabs keep old code: `UpdateNotice` offers a refresh when a new version is published.

## Open work
1. Landing page (`src/landing/`) is written for building materials. The six product groups are the `RANGE` list at the top of
   `Landing.tsx`: change them to the shop's real range. It has no photographs yet; the client can supply some.
2. Port the tests in `scripts/migrate/to-port/` (needs a sample-data fixture).
3. Default roles (Manager, Cashier, etc.) are not seeded: only Super Admin exists; decide the roles the client needs.
4. Mock data in `src/dev/mockApi.ts` (preview mode only) still has water-business sample items.
