# Shukuriyya Inventory

Inventory, POS, purchasing and accounting app for Shukuriyya (building materials).
Netlify (frontend) + Supabase (Postgres, Auth, Storage).

New here? Start with [docs/NEW_CLIENT_SETUP.md](docs/NEW_CLIENT_SETUP.md): it takes a brand-new Supabase project to a
working system. Backups: [docs/BACKUP.md](docs/BACKUP.md).

## Develop

```bash
npm install
cp .env.example .env.local   # then fill in your Supabase URL + anon key
npm run dev
```

## Rules

- Never commit `.env*` files, database dumps, uploads or backups (see `.gitignore`).
- The browser only ever uses the public **anon** key. Security is enforced by Row Level Security in Postgres.
- Never put the `service_role` / secret key anywhere in this project.
- No public sign-up: staff are created from inside the system (Users & Roles).
- Schema changes go in `supabase/migrations/` as numbered SQL files.
- `node scripts/check-secrets.mjs` must pass before every push.
