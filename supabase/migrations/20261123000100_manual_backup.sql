-- Manual backup: a person holding the permission "backup_download" (Super Admins always do) can download every record
-- as one file from Settings > Backup. The file is built in pages, table by table, by these functions; nothing is written
-- anywhere except one line in the audit trail saying who took a backup and when.
--
-- What is in it: every table in the public schema (all business data, staff profiles and roles, settings, the audit trail)
-- plus the app's own settings table. What is NOT in it: staff sign-in passwords (they live in Supabase's login system).

-- The list of tables a backup covers: always read from the database, so a table added later is included automatically.
CREATE OR REPLACE FUNCTION app_private.backup_tables() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(array_agg(t.table_name::text ORDER BY t.table_name), '{}') || ARRAY['app_private.app_settings']
    FROM information_schema.tables t WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
$$;

-- What a backup will contain right now: table names with exact row counts, and which database versions are installed.
CREATE OR REPLACE FUNCTION public.backup_manifest() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_t text; v_n bigint; v_out jsonb := '[]'::jsonb;
BEGIN
  IF NOT app_private.has_perm('backup_download') THEN RAISE EXCEPTION 'You do not have permission to take a backup'; END IF;
  FOREACH v_t IN ARRAY app_private.backup_tables() LOOP
    EXECUTE format('SELECT count(*) FROM %s', CASE WHEN v_t LIKE '%.%' THEN split_part(v_t, '.', 1) || '.' || quote_ident(split_part(v_t, '.', 2)) ELSE 'public.' || quote_ident(v_t) END) INTO v_n;
    v_out := v_out || jsonb_build_array(jsonb_build_object('name', v_t, 'rows', v_n));
  END LOOP;
  RETURN jsonb_build_object(
    'created_at', now(),
    'tables', v_out,
    'migrations', coalesce((SELECT jsonb_agg(m.name ORDER BY m.name) FROM app_private.applied_migrations m), '[]'::jsonb));
END
$$;

-- One page of one table, in id order, after the last id already received (so rows removed in the meantime cannot make a page skip any).
-- Every value is sent as exact text (money as 12345.60, dates as written), so nothing is rounded on the way.
CREATE OR REPLACE FUNCTION public.backup_rows(p_table text, p_after bigint DEFAULT 0, p_limit integer DEFAULT 1000) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rows jsonb; v_last bigint;
BEGIN
  IF NOT app_private.has_perm('backup_download') THEN RAISE EXCEPTION 'You do not have permission to take a backup'; END IF;
  IF NOT (p_table = ANY (app_private.backup_tables())) THEN RAISE EXCEPTION 'Unknown table'; END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 2000 THEN RAISE EXCEPTION 'Page size must be between 1 and 2000'; END IF;

  IF p_table = 'app_private.app_settings' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', s.key, 'value', s.value) ORDER BY s.key), '[]'::jsonb) INTO v_rows FROM app_private.app_settings s;
    RETURN jsonb_build_object('rows', v_rows, 'last_id', NULL);
  END IF;

  EXECUTE format($q$SELECT coalesce(jsonb_agg(r.o ORDER BY r.rid), '[]'::jsonb), max(r.rid)
                      FROM (SELECT t.id AS rid, (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each_text(to_jsonb(t)) e) AS o
                              FROM public.%I t WHERE t.id > $1 ORDER BY t.id LIMIT $2) r$q$, p_table)
    INTO v_rows, v_last USING p_after, p_limit;
  RETURN jsonb_build_object('rows', v_rows, 'last_id', v_last);
END
$$;

-- Written when the download has finished, so the trail shows who took a backup.
CREATE OR REPLACE FUNCTION public.record_backup(p_tables integer, p_rows integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app_private.has_perm('backup_download') THEN RAISE EXCEPTION 'You do not have permission to take a backup'; END IF;
  PERFORM app_private.audit_write('created', 'Backup', NULL, NULL, NULL,
    'Downloaded a backup (' || p_tables || ' tables, ' || p_rows || ' records)', jsonb_build_object('tables', p_tables, 'records', p_rows));
END
$$;

-- When the last backup was taken, and by whom (shown on the Backup page).
CREATE OR REPLACE FUNCTION public.last_backup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record;
BEGIN
  IF NOT app_private.has_perm('backup_download') THEN RAISE EXCEPTION 'You do not have permission to take a backup'; END IF;
  SELECT a.at, a.username, a.summary INTO r FROM public.audit_log a WHERE a.entity = 'Backup' ORDER BY a.at DESC, a.id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('at', r.at, 'by', r.username, 'summary', r.summary);
END
$$;

REVOKE ALL ON FUNCTION public.backup_manifest(), public.backup_rows(text, bigint, integer), public.record_backup(integer, integer), public.last_backup() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_manifest(), public.backup_rows(text, bigint, integer), public.record_backup(integer, integer), public.last_backup() TO authenticated;
REVOKE ALL ON FUNCTION app_private.backup_tables() FROM PUBLIC, anon, authenticated;
