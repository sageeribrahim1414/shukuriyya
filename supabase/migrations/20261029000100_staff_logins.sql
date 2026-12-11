-- Staff logins from inside the app: create a person and their sign-in together, set a temporary password,
-- remove both. The login rows are written in exactly the shape Supabase's own sign-in service writes them
-- (bcrypt password, email provider, empty-string tokens), so people sign in with the normal sign-in page.
-- A person given a password by an administrator must choose their own at the first sign-in.

ALTER TABLE public.db_users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------- the profile the app loads after sign-in
CREATE OR REPLACE FUNCTION public.my_profile() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT json_build_object(
           'id', u.id, 'username', u.username, 'email', u.email,
           'firstname', u.firstname, 'lastname', u.lastname,
           'role_id', u.role_id, 'role_name', r.role_name, 'is_super', r.is_super,
           'must_change_password', u.must_change_password,
           'permissions', CASE WHEN r.is_super THEN '[]'::json
                               ELSE COALESCE((SELECT json_agg(DISTINCT p.permissions) FROM public.db_permissions p WHERE p.role_id = u.role_id), '[]'::json) END)
    FROM public.db_users u LEFT JOIN public.db_roles r ON r.id = u.role_id
   WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1 LIMIT 1
$$;

-- ---------------------------------------------------------------- staff list (adds "has a temporary password")
DROP FUNCTION IF EXISTS public.list_staff();
CREATE FUNCTION public.list_staff()
RETURNS TABLE (id integer, username text, firstname text, lastname text, email text, mobile text,
               role_id integer, role_name text, is_super boolean, status integer, login_state text, must_change boolean)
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
              ELSE 'no_login' END,
         u.must_change_password
    FROM public.db_users u LEFT JOIN public.db_roles r ON r.id = u.role_id
   ORDER BY u.id;
END
$$;

-- ---------------------------------------------------------------- helpers (not callable from the app)
CREATE OR REPLACE FUNCTION app_private.check_new_password(p_password text, p_email text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_password IS NULL OR length(p_password) < 8 THEN RAISE EXCEPTION 'The password must be at least 8 characters'; END IF;
  IF length(p_password) > 72 THEN RAISE EXCEPTION 'The password must be at most 72 characters'; END IF;
  IF lower(p_password) = lower(coalesce(p_email, '')) THEN RAISE EXCEPTION 'The password cannot be the email address'; END IF;
END
$$;

-- Writes a sign-in the way Supabase's sign-in service does. Returns the new login id.
CREATE OR REPLACE FUNCTION app_private.make_login(p_email text, p_password text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid := gen_random_uuid(); v_email text := lower(btrim(p_email));
BEGIN
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
          extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
          '', '', '', '',
          '{"provider": "email", "providers": ["email"]}'::jsonb, '{"email_verified": true}'::jsonb, now(), now());
  INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at, email)
  VALUES (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
          'email', now(), now(), now(), v_email);
  RETURN v_id;
END
$$;

-- May the caller manage this person? (Only a Super Admin may touch a Super Admin; nobody uses this on themselves.)
CREATE OR REPLACE FUNCTION app_private.assert_can_manage(p_target integer, p_key text) RETURNS public.db_users
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE u public.db_users;
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT app_private.has_perm(p_key) THEN RAISE EXCEPTION 'You do not have permission to do that'; END IF;
  SELECT * INTO u FROM public.db_users WHERE id = p_target;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person was not found'; END IF;
  IF u.id = app_private.me_id() THEN RAISE EXCEPTION 'Use My account to change your own password'; END IF;
  IF NOT app_private.is_super() AND EXISTS (SELECT 1 FROM public.db_roles WHERE id = u.role_id AND is_super) THEN
    RAISE EXCEPTION 'Only a Super Admin can change a Super Admin';
  END IF;
  RETURN u;
END
$$;

-- ---------------------------------------------------------------- create a person (and, if wanted, their sign-in)
CREATE OR REPLACE FUNCTION public.create_staff(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_username text := btrim(coalesce(p ->> 'username', ''));
  v_email    text := lower(btrim(coalesce(p ->> 'email', '')));
  v_role     integer := nullif(p ->> 'role_id', '')::integer;
  v_pw       text := nullif(p ->> 'password', '');
  v_login    boolean := coalesce((p ->> 'make_login')::boolean, true);
  v_auth     uuid; v_id integer;
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT app_private.has_perm('users_add') THEN RAISE EXCEPTION 'You do not have permission to add users'; END IF;
  IF v_username = '' OR length(v_username) > 100 THEN RAISE EXCEPTION 'Enter a username (100 characters at most)'; END IF;
  IF v_email !~ '^\S+@\S+\.\S+$' OR length(v_email) > 200 THEN RAISE EXCEPTION 'Enter a valid email address. It is what the person signs in with'; END IF;
  IF v_role IS NULL OR NOT EXISTS (SELECT 1 FROM public.db_roles WHERE id = v_role) THEN RAISE EXCEPTION 'Choose a role'; END IF;
  IF NOT app_private.is_super() AND EXISTS (SELECT 1 FROM public.db_roles WHERE id = v_role AND is_super) THEN RAISE EXCEPTION 'Only a Super Admin can assign the Super Admin role'; END IF;
  IF EXISTS (SELECT 1 FROM public.db_users WHERE lower(username) = lower(v_username)) THEN RAISE EXCEPTION 'That username is already taken'; END IF;
  IF EXISTS (SELECT 1 FROM public.db_users WHERE lower(email) = v_email) THEN RAISE EXCEPTION 'Another staff member already uses that email'; END IF;

  IF v_login THEN
    PERFORM app_private.check_new_password(v_pw, v_email);
    IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) THEN
      RAISE EXCEPTION 'A login with that email already exists. Add the person without a password; they can sign in with the login that exists';
    END IF;
    v_auth := app_private.make_login(v_email, v_pw);
  END IF;

  INSERT INTO public.db_users (username, email, firstname, lastname, mobile, role_id, status, auth_user_id, must_change_password, created_date, created_time, created_by)
  VALUES (v_username, v_email, nullif(btrim(coalesce(p ->> 'firstname', '')), ''), nullif(btrim(coalesce(p ->> 'lastname', '')), ''),
          nullif(btrim(coalesce(p ->> 'mobile', '')), ''), v_role, 1, v_auth, v_login, app_private.site_today(), app_private.site_clock_text(), app_private.me_username())
  RETURNING id INTO v_id;

  IF v_login THEN
    PERFORM app_private.audit_write('created', 'User login', 'db_users', v_id::text, v_username, 'Created a sign-in for ' || v_username, jsonb_build_object('email', v_email, 'must_change_password', true));
  END IF;
  RETURN jsonb_build_object('id', v_id, 'login_created', v_login);
END
$$;

-- ---------------------------------------------------------------- give someone a (new) temporary password
-- Works for: a person with a sign-in (password replaced, other devices signed out), a person whose sign-in was made
-- elsewhere (it is connected to them), and a person with no sign-in yet (one is created).
CREATE OR REPLACE FUNCTION public.set_staff_password(p_user_id integer, p_password text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE u public.db_users; v_auth uuid; v_created boolean := false;
BEGIN
  u := app_private.assert_can_manage(p_user_id, 'users_edit');
  IF coalesce(btrim(u.email), '') = '' THEN RAISE EXCEPTION 'Add an email address to this person first'; END IF;
  PERFORM app_private.check_new_password(p_password, u.email);

  v_auth := u.auth_user_id;
  IF v_auth IS NULL THEN
    SELECT id INTO v_auth FROM auth.users WHERE lower(email) = lower(u.email) ORDER BY created_at LIMIT 1;
  END IF;
  IF v_auth IS NULL THEN
    v_auth := app_private.make_login(u.email, p_password);
    v_created := true;
  ELSE
    UPDATE auth.users SET encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() WHERE id = v_auth;
    DELETE FROM auth.sessions WHERE user_id = v_auth;          -- signs them out everywhere
  END IF;
  UPDATE public.db_users SET auth_user_id = v_auth, must_change_password = true WHERE id = u.id;
  PERFORM app_private.audit_write('updated', 'User login', 'db_users', u.id::text, u.username,
    CASE WHEN v_created THEN 'Created a sign-in for ' ELSE 'Set a temporary password for ' END || u.username, jsonb_build_object('must_change_password', true));
  RETURN jsonb_build_object('login_created', v_created);
END
$$;

-- ---------------------------------------------------------------- the person chose their own password
CREATE OR REPLACE FUNCTION public.password_changed() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.db_users SET must_change_password = false WHERE auth_user_id = (SELECT auth.uid()) AND must_change_password;
END
$$;

-- ---------------------------------------------------------------- remove a person and their sign-in
CREATE OR REPLACE FUNCTION public.delete_staff(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE u public.db_users;
BEGIN
  u := app_private.assert_can_manage(p_id, 'users_delete');
  IF EXISTS (SELECT 1 FROM public.db_roles WHERE id = u.role_id AND is_super) THEN RAISE EXCEPTION 'A Super Admin cannot be deleted'; END IF;
  DELETE FROM public.db_users WHERE id = u.id;
  IF u.auth_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.db_users WHERE auth_user_id = u.auth_user_id) THEN
    DELETE FROM auth.users WHERE id = u.auth_user_id;          -- sessions and identities go with it
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.list_staff(), public.create_staff(jsonb), public.set_staff_password(integer, text), public.password_changed(), public.delete_staff(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_staff(), public.create_staff(jsonb), public.set_staff_password(integer, text), public.password_changed(), public.delete_staff(integer) TO authenticated;
REVOKE ALL ON FUNCTION app_private.check_new_password(text, text), app_private.make_login(text, text), app_private.assert_can_manage(integer, text) FROM PUBLIC, anon, authenticated;
