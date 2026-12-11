# Backups: a button in the app, plus an automatic copy every 3 days

## 1. The Backup button (Settings → Backup)
A Super Admin (or anyone given the permission **Download a backup** in Roles & Permissions) opens **Settings → Backup** and presses **Download backup**. In under a minute the browser saves one file, `shukuriyya-backup-<date>-<time>.json.gz`, in the Downloads folder. It contains every record: sales, purchases, payments, customers, suppliers, items, stock, expenses, staff profiles, roles, settings, SMS settings and the audit trail.

- **It checks itself.** Every table is counted in the database and matched against what was downloaded; if someone saved a sale while the download ran, the tables that changed are fetched again. The file also carries a fingerprint (SHA-256), so any later damage is noticed when it is restored.
- **It is recorded.** Each download is one line in the Audit Trail (who, when, how many records), and the page shows when the last backup was taken.
- **Keep it private.** It holds customer and supplier details and the SMS settings. Keep it on your own computer or a flash drive; never in email or chat.
- **Not inside:** staff sign-in passwords (Supabase keeps those). After a restore each person gets a new temporary password under Users & Roles (key button). Uploaded pictures (logo, signature) are also not inside.

### Bringing the system back from a downloaded file
Give the file to your developer. They run (from `scripts/migrate`):
```
node apply.js --target=supabase                       # the database structure, if it is a new empty project
node restore-backup.js --file=<the file> --target=supabase --confirm-restore --replace
```
The restore replaces everything in ONE all-or-nothing step, writes a safety copy of whatever was there first, refuses a damaged or incomplete file, and finishes by checking that every table holds exactly what the file says. The restore tool was proven on a live system with over ten thousand records: restored into an empty database, every table matched value by value. Its end-to-end test (`scripts/migrate/to-port/test-backup.mjs`) needs sample data and is waiting to be ported.

## 2. The automatic copy every 3 days (below)

## What happens
Every 3rd day of the month at 02:30 (Nigerian time: the 1st, 4th, 7th and so on) GitHub runs the "Backup (every 3 days) and keep-alive" job (`.github/workflows/backup.yml`). GitHub counts the days from the 1st, so the gap from the 31st to the 1st is one day. You can also run it by hand from the Actions tab at any time:

1. It checks that the repository is **private** and stops if it is not (the backup contains customer and sales records).
2. (A separate part of the same file, `keep-alive`, runs every day, at about 14:30 Nigerian time, and also with each backup.) It asks the database a real question, the same public one the website's front page asks, and fails loudly if the database does not answer. This replaced an older ping that read an address Supabase no longer lets the public key read: it got a refusal (HTTP 401) every time and so did not count as activity.
3. It copies **all business data** (every table: sales, payments, customers, suppliers, items, stock, expenses, staff profiles and roles, the audit trail, settings) into one file named `shukuriyya-backup-<date>`.
4. It opens that file again and refuses to finish if the main tables are missing.
5. It keeps the file for **90 days** (about the last 30 copies).

The backup file never goes into the code. It is stored as a private "artifact" of the job run, which only people with access to the private repository can download. The three keys the job needs are kept in GitHub's secret store, which never shows them again, not even to you, and hides them in the job logs.

## One-time set-up (about 5 minutes)
GitHub → your repository `shukuriyya-inv` → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**. Add these three, one at a time (name exactly as shown). Take each value from your own `.env.local` file on your computer; **never type or paste them anywhere else (not in chat, not in an email)**:

| Secret name | Value (from `.env.local`) |
|---|---|
| `SUPABASE_URL` | the line `VITE_SUPABASE_URL=...` (only the part after the `=`) |
| `SUPABASE_ANON_KEY` | the line `VITE_SUPABASE_ANON_KEY=...` (only the part after the `=`) |
| `SUPABASE_DB_URL` | the line `SUPABASE_DB_URL=...` (only the part after the `=`, starting with `postgresql://`) |

Then **Actions** tab → "Backup (every 3 days) and keep-alive" → **Run workflow** → wait about two minutes. A green tick means it works; open the run and, under **Artifacts**, you will see `shukuriyya-backup-…`. From then on it runs by itself every night.

Make sure the repository stays **private** (Settings → General → Danger Zone → shows "Change visibility"; it should say Private).

## Keeping the keys safe
- `.env.local` is never uploaded: it is listed in `.gitignore`, and the "Secrets check" job (`.github/workflows/secrets-check.yml`, script `scripts/check-secrets.mjs`) fails the push if a secret key, a database password, a token, an `.env` file or a data backup ever gets into the code. The website itself contains only the public key, which is meant to be public (the database's access rules protect the data).
- If you ever think a key was seen by someone: Supabase → Project Settings → Database → **Reset database password**, and Project Settings → API keys → roll the keys; then update the GitHub secrets and `.env.local`.

## Restoring from a backup
Download the `shukuriyya-backup-…` file from the job run (Artifacts), unzip it once (GitHub zips artifacts) and give the `.dump` file to your developer. They load it with PostgreSQL's `pg_restore` into the project and check the row counts. This was proven on a live system: a backup was restored into an empty database and every table had exactly the same number of rows, the money totals were identical and the audit trail was identical to the last character.

What the backup does **not** contain:
- Staff **sign-in accounts** (passwords). The staff list and roles are in the backup; after a restore, use Users & Roles → the key button to create each missing sign-in again.
- **Uploaded pictures** (company logo and signature). Upload them again in Company Profile.
