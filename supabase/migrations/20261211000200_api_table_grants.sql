-- Table access for signed-in staff.
-- Older Supabase projects automatically let the "authenticated" role (everyone who is signed in) reach every table in the
-- public schema; newer projects do not, so a database built only from the earlier files would refuse every read and write
-- the app makes ("permission denied for table ..."). This grants it explicitly.
--
-- This is only the first gate. What each person may actually see or change is still decided by Row Level Security (every
-- table has it on) and by the money functions. The audit trail has a read policy only, so nobody can write it directly.
-- Visitors who are not signed in (the "anon" role) get NO table access at all; they may only call public_site_info().

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- tables and sequences added by later migrations
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO authenticated;

-- make sure the public (not signed in) role still has nothing
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- signed-in staff never need to empty, re-link or add triggers to a table through the web API
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM authenticated;
