-- The sign-out recorded in the audit trail can say it was caused by inactivity.
DROP FUNCTION IF EXISTS public.audit_event(text);
CREATE FUNCTION public.audit_event(p_action text, p_note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app_private.is_active() THEN RETURN; END IF;
  IF p_action NOT IN ('login', 'logout') THEN RAISE EXCEPTION 'Unknown event'; END IF;
  IF p_note IS NOT NULL AND (p_action <> 'logout' OR p_note <> 'inactive') THEN RAISE EXCEPTION 'Unknown event'; END IF;
  PERFORM app_private.audit_write(p_action, 'User', 'db_users', app_private.me_id()::text, app_private.me_username(),
                                  CASE WHEN p_action = 'login' THEN 'Signed in'
                                       WHEN p_note = 'inactive' THEN 'Signed out automatically after 3 minutes of inactivity'
                                       ELSE 'Signed out' END, NULL);
END
$$;
REVOKE ALL ON FUNCTION public.audit_event(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_event(text, text) TO authenticated;
