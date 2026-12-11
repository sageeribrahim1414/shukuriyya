-- Checked operations for the Roles and Users screens.

-- Staff identities must be unique (login linking is by email, display by username).
CREATE UNIQUE INDEX IF NOT EXISTS db_users_username_uq ON public.db_users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS db_users_email_uq ON public.db_users (lower(email)) WHERE email IS NOT NULL AND email <> '';

-- A role that still has staff assigned can never be deleted (by anyone, through any route).
CREATE OR REPLACE FUNCTION app_private.guard_role_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  IF OLD.is_super THEN RAISE EXCEPTION 'The Super Admin role cannot be deleted'; END IF;
  SELECT count(*) INTO n FROM public.db_users WHERE role_id = OLD.id;
  IF n > 0 THEN
    RAISE EXCEPTION '% staff member(s) still have the role "%". Move them to another role first.', n, OLD.role_name;
  END IF;
  RETURN OLD;
END
$$;
CREATE TRIGGER trg_guard_role_delete BEFORE DELETE ON public.db_roles
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_role_delete();

-- Create or update a role together with its permissions, in one step.
-- A non-Super-Admin can only grant permissions they hold themselves (no escalation).
CREATE OR REPLACE FUNCTION public.save_role(p_id integer, p_name text, p_description text, p_status integer, p_permissions text[])
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id       integer := p_id;
  v_name     text := btrim(coalesce(p_name, ''));
  v_perms    text[];
  v_existing text[] := '{}';
  v_missing  text[];
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;

  IF v_id IS NULL THEN
    IF NOT app_private.has_perm('roles_add') THEN RAISE EXCEPTION 'You do not have permission to add roles'; END IF;
  ELSE
    IF NOT app_private.has_perm('roles_edit') THEN RAISE EXCEPTION 'You do not have permission to edit roles'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.db_roles WHERE id = v_id) THEN RAISE EXCEPTION 'Role not found'; END IF;
    IF EXISTS (SELECT 1 FROM public.db_roles WHERE id = v_id AND is_super) THEN RAISE EXCEPTION 'The Super Admin role cannot be changed'; END IF;
    v_existing := ARRAY(SELECT permissions FROM public.db_permissions WHERE role_id = v_id);
  END IF;

  IF v_name = '' OR length(v_name) > 50 THEN RAISE EXCEPTION 'Role name is required (50 characters at most)'; END IF;
  IF EXISTS (SELECT 1 FROM public.db_roles WHERE lower(role_name) = lower(v_name) AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'A role named "%" already exists', v_name;
  END IF;

  v_perms := ARRAY(SELECT DISTINCT k FROM unnest(coalesce(p_permissions, '{}')) AS k);
  IF EXISTS (SELECT 1 FROM unnest(v_perms) k WHERE k !~ '^[a-z][a-z_]{1,49}$') THEN RAISE EXCEPTION 'Invalid permission name'; END IF;

  IF NOT app_private.is_super() THEN
    v_missing := ARRAY(SELECT k FROM unnest(v_perms) k WHERE NOT app_private.has_perm(k) AND NOT (k = ANY (v_existing)));
    IF cardinality(v_missing) > 0 THEN
      RAISE EXCEPTION 'You cannot grant permissions you do not have yourself: %', array_to_string(v_missing, ', ');
    END IF;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.db_roles (role_name, description, status) VALUES (v_name, nullif(btrim(coalesce(p_description, '')), ''), coalesce(p_status, 1)) RETURNING id INTO v_id;
  ELSE
    UPDATE public.db_roles SET role_name = v_name, description = nullif(btrim(coalesce(p_description, '')), ''), status = coalesce(p_status, status) WHERE id = v_id;
    DELETE FROM public.db_permissions WHERE role_id = v_id;
  END IF;
  INSERT INTO public.db_permissions (role_id, permissions) SELECT v_id, k FROM unnest(v_perms) AS k;
  RETURN v_id;
END
$$;

CREATE OR REPLACE FUNCTION public.delete_role(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app_private.has_perm('roles_delete') THEN RAISE EXCEPTION 'You do not have permission to delete roles'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_roles WHERE id = p_id) THEN RAISE EXCEPTION 'Role not found'; END IF;
  DELETE FROM public.db_roles WHERE id = p_id;           -- trigger refuses Super Admin and roles still in use
  DELETE FROM public.db_permissions WHERE role_id = p_id;
END
$$;

-- Staff list with each person's login state.
CREATE OR REPLACE FUNCTION public.list_staff()
RETURNS TABLE (id integer, username text, firstname text, lastname text, email text, mobile text,
               role_id integer, role_name text, is_super boolean, status integer, login_state text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app_private.has_any_perm(ARRAY['users_view','users_add','users_edit','users_delete']) THEN
    RAISE EXCEPTION 'You do not have permission to view users';
  END IF;
  RETURN QUERY
  SELECT u.id, u.username::text, u.firstname::text, u.lastname::text, u.email::text, u.mobile::text,
         u.role_id, r.role_name::text, coalesce(r.is_super, false), u.status,
         CASE WHEN u.auth_user_id IS NOT NULL THEN 'linked'
              WHEN coalesce(u.email, '') <> '' AND EXISTS (SELECT 1 FROM auth.users a WHERE lower(a.email) = lower(u.email)) THEN 'login_exists'
              ELSE 'no_login' END
    FROM public.db_users u LEFT JOIN public.db_roles r ON r.id = u.role_id
   ORDER BY u.id;
END
$$;

REVOKE ALL ON FUNCTION public.save_role(integer, text, text, integer, text[]), public.delete_role(integer), public.list_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_role(integer, text, text, integer, text[]), public.delete_role(integer), public.list_staff() TO authenticated;
