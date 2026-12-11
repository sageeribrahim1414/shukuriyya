-- The company logo (uploaded under Settings > Company Profile) is also shown on the sign-in page, the landing page, the
-- sidebar and the browser tab, so a visitor who is not signed in must be able to learn its address.
-- It is the same public picture address that already prints on invoices; nothing private is added.
CREATE OR REPLACE FUNCTION public.public_site_info() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'landing_enabled', coalesce((SELECT s.landing_enabled FROM public.db_sitesettings s ORDER BY s.id LIMIT 1), true),
    'company_name', c.company_name, 'phone', c.mobile, 'phone2', c.phone, 'email', c.email,
    'address', c.address, 'city', c.city, 'state', c.state, 'country', c.country,
    'logo', CASE WHEN c.company_logo ~* '^https?://' THEN c.company_logo END)
  FROM (SELECT 1) x LEFT JOIN LATERAL (SELECT * FROM public.db_company ORDER BY id LIMIT 1) c ON true
$$;
REVOKE ALL ON FUNCTION public.public_site_info() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_site_info() TO anon, authenticated;
