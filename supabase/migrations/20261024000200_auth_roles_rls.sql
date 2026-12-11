-- Authentication link, Super Admin role, permission helpers and Row Level Security policies.
--
-- Model (mirrors the original app):
--   * A login (Supabase Auth user) is linked to one row in db_users (auth_user_id).
--   * db_users.role_id -> db_roles; db_permissions lists the permission keys each role has.
--   * A role with is_super = true can do everything (the original hard-coded user id 1 for this).
--   * Reads/writes are allowed only for linked, active users who hold the matching permission key.
--   * Money-changing operations (sales, purchases, payments, returns) are NOT writable directly; they
--     will go through checked database functions added in Phase 3.

CREATE SCHEMA IF NOT EXISTS app_private;

-- ---------------------------------------------------------------- roles / link
ALTER TABLE public.db_roles ADD COLUMN IF NOT EXISTS is_super boolean NOT NULL DEFAULT false;

INSERT INTO public.db_roles (role_name, description, status, is_super)
SELECT 'Super Admin', 'Full access to everything. Only a Super Admin can assign or change this role.', 1, true
WHERE NOT EXISTS (SELECT 1 FROM public.db_roles WHERE is_super);

ALTER TABLE public.db_users
  ADD CONSTRAINT db_users_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users (id) ON DELETE SET NULL;

-- ---------------------------------------------------------------- helper functions
-- SECURITY DEFINER + empty search_path: they read db_users/db_roles/db_permissions regardless of the
-- caller's own access and only ever answer questions about the CALLER (auth.uid()).
CREATE OR REPLACE FUNCTION app_private.me_id() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id FROM public.db_users u WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1 LIMIT 1
$$;

CREATE OR REPLACE FUNCTION app_private.me_username() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.username FROM public.db_users u WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1 LIMIT 1
$$;

CREATE OR REPLACE FUNCTION app_private.me_role_id() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.role_id FROM public.db_users u WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1 LIMIT 1
$$;

CREATE OR REPLACE FUNCTION app_private.is_active() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.db_users u WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1)
$$;

CREATE OR REPLACE FUNCTION app_private.is_super() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT r.is_super FROM public.db_users u JOIN public.db_roles r ON r.id = u.role_id
     WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1 LIMIT 1), false)
$$;

CREATE OR REPLACE FUNCTION app_private.has_any_perm(keys text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT r.is_super OR EXISTS (SELECT 1 FROM public.db_permissions p WHERE p.role_id = u.role_id AND p.permissions = ANY (keys))
      FROM public.db_users u JOIN public.db_roles r ON r.id = u.role_id
     WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1 LIMIT 1), false)
$$;

CREATE OR REPLACE FUNCTION app_private.has_perm(key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.has_any_perm(ARRAY[key])
$$;

-- ---------------------------------------------------------------- RPC for the app (after login)
CREATE OR REPLACE FUNCTION public.my_profile() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT json_build_object(
           'id', u.id, 'username', u.username, 'email', u.email,
           'firstname', u.firstname, 'lastname', u.lastname,
           'role_id', u.role_id, 'role_name', r.role_name, 'is_super', r.is_super,
           'permissions', CASE WHEN r.is_super THEN '[]'::json
                               ELSE COALESCE((SELECT json_agg(DISTINCT p.permissions) FROM public.db_permissions p WHERE p.role_id = u.role_id), '[]'::json) END)
    FROM public.db_users u LEFT JOIN public.db_roles r ON r.id = u.role_id
   WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 1 LIMIT 1
$$;

-- Links the signed-in login to the staff profile that has the same (verified) email, once.
CREATE OR REPLACE FUNCTION public.claim_profile() RETURNS json
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid   uuid := (SELECT auth.uid());
  v_email text;
BEGIN
  IF v_uid IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_users WHERE auth_user_id = v_uid) THEN
    SELECT lower(a.email) INTO v_email FROM auth.users a WHERE a.id = v_uid AND a.email_confirmed_at IS NOT NULL;
    IF v_email IS NOT NULL THEN
      UPDATE public.db_users SET auth_user_id = v_uid
       WHERE auth_user_id IS NULL AND status = 1 AND lower(email) = v_email
         AND id = (SELECT min(id) FROM public.db_users WHERE auth_user_id IS NULL AND status = 1 AND lower(email) = v_email);
    END IF;
  END IF;
  RETURN public.my_profile();
END
$$;

-- ---------------------------------------------------------------- guards against privilege escalation
-- Run as the caller (SECURITY INVOKER), so they only restrict API users; migrations and my admin scripts
-- (which run as the database owner) are unaffected.
CREATE OR REPLACE FUNCTION app_private.guard_users() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF (TG_OP = 'INSERT' AND NEW.auth_user_id IS NOT NULL)
       OR (TG_OP = 'UPDATE' AND NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id) THEN
      RAISE EXCEPTION 'The login link of a staff profile cannot be changed from the app';
    END IF;
    IF NOT app_private.is_super() THEN
      IF EXISTS (SELECT 1 FROM public.db_roles WHERE id = NEW.role_id AND is_super) THEN
        RAISE EXCEPTION 'Only a Super Admin can assign the Super Admin role';
      END IF;
      IF TG_OP = 'UPDATE' THEN
        IF EXISTS (SELECT 1 FROM public.db_roles WHERE id = OLD.role_id AND is_super) THEN
          RAISE EXCEPTION 'Only a Super Admin can change a Super Admin';
        END IF;
        IF OLD.id = app_private.me_id() AND (NEW.role_id IS DISTINCT FROM OLD.role_id OR NEW.status IS DISTINCT FROM OLD.status) THEN
          RAISE EXCEPTION 'You cannot change your own role or status';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_guard_users BEFORE INSERT OR UPDATE ON public.db_users
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_users();

CREATE OR REPLACE FUNCTION app_private.guard_roles() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT app_private.is_super() THEN
    IF NEW.is_super OR (TG_OP = 'UPDATE' AND OLD.is_super) THEN
      RAISE EXCEPTION 'Only a Super Admin can create or change a Super Admin role';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_guard_roles BEFORE INSERT OR UPDATE ON public.db_roles
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_roles();

-- ---------------------------------------------------------------- policies
DO $policies$
DECLARE
  r record;
  t text;
  -- who may see sales-side / purchase-side data (any of these keys)
  sales_keys text[] := ARRAY['sales_view','sales_add','sales_edit','sales_payment_view','sales_payment_add',
    'sales_return_view','sales_return_add','sales_return_payment_view','pos','customers_view','dashboard_view',
    'sales_report','item_sales_report','sales_payments_report','sales_return_report','profit_report','stock_report'];
  -- holders of these keys see ALL users' invoices; everyone else only their own (created_by)
  sales_all text[] := ARRAY['view_all_users_sales_invoices','view_all_users_sales_return_invoices','customers_view','dashboard_view',
    'sales_report','item_sales_report','sales_payments_report','sales_return_report','profit_report','stock_report'];
  purchase_keys text[] := ARRAY['purchase_view','purchase_add','purchase_edit','purchase_payment_view','purchase_payment_add',
    'purchase_return_view','purchase_return_add','purchase_return_payment_view','suppliers_view','dashboard_view',
    'purchase_report','item_purchase_report','purchase_payments_report','purchase_return_report','profit_report',
    'stock_report','expired_items_report'];
  purchase_all text[] := ARRAY['view_all_users_purchase_invoices','view_all_users_purchase_return_invoices','suppliers_view','dashboard_view',
    'purchase_report','item_purchase_report','purchase_payments_report','purchase_return_report','profit_report','stock_report','expired_items_report'];
  contact_keys text[];
BEGIN
  contact_keys := sales_keys || purchase_keys;

  -- 1) Reference data: readable by any active staff member
  FOREACH t IN ARRAY ARRAY['db_items','db_stockentry','db_category','db_brands','db_units','db_tax','db_paymenttypes',
      'db_currency','db_country','db_states','db_timezone','db_languages','db_company','db_sitesettings','db_warehouse',
      'db_expense_category','db_roles','db_smstemplates']
  LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.is_active()))', t || '_read', t);
  END LOOP;

  -- 2) Master data with add / edit / delete permission keys (empty array = that action is not allowed)
  FOR r IN SELECT * FROM (VALUES
      ('db_items',          ARRAY['items_add','import_items'],         ARRAY['items_edit'],          ARRAY['items_delete']),
      ('db_stockentry',     ARRAY['items_add','items_edit'],           ARRAY['items_edit'],          ARRAY['items_edit','items_delete']),
      ('db_category',       ARRAY['items_category_add'],               ARRAY['items_category_edit'], ARRAY['items_category_delete']),
      ('db_brands',         ARRAY['brand_add'],                        ARRAY['brand_edit'],          ARRAY['brand_delete']),
      ('db_units',          ARRAY['units_add'],                        ARRAY['units_edit'],          ARRAY['units_delete']),
      ('db_tax',            ARRAY['tax_add'],                          ARRAY['tax_edit'],            ARRAY['tax_delete']),
      ('db_paymenttypes',   ARRAY['payment_types_add'],                ARRAY['payment_types_edit'],  ARRAY['payment_types_delete']),
      ('db_currency',       ARRAY['currency_add'],                     ARRAY['currency_edit'],       ARRAY['currency_delete']),
      ('db_country',        ARRAY['places_add'],                       ARRAY['places_edit'],         ARRAY['places_delete']),
      ('db_states',         ARRAY['places_add'],                       ARRAY['places_edit'],         ARRAY['places_delete']),
      ('db_expense_category', ARRAY['expense_category_add'],           ARRAY['expense_category_edit'], ARRAY['expense_category_delete']),
      ('db_smstemplates',   ARRAY['sms_template_add'],                 ARRAY['sms_template_edit'],   ARRAY['sms_template_delete']),
      ('db_company',        ARRAY[]::text[],                           ARRAY['company_edit'],        ARRAY[]::text[]),
      ('db_sitesettings',   ARRAY[]::text[],                           ARRAY['site_edit'],           ARRAY[]::text[]),
      ('db_warehouse',      ARRAY['site_edit'],                        ARRAY['site_edit'],           ARRAY['site_edit'])
    ) AS t(tbl, ins, upd, del)
  LOOP
    IF cardinality(r.ins) > 0 THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT app_private.has_any_perm(%L::text[])))', r.tbl || '_ins', r.tbl, r.ins);
    END IF;
    IF cardinality(r.upd) > 0 THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING ((SELECT app_private.has_any_perm(%L::text[]))) WITH CHECK ((SELECT app_private.has_any_perm(%L::text[])))', r.tbl || '_upd', r.tbl, r.upd, r.upd);
    END IF;
    IF cardinality(r.del) > 0 THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING ((SELECT app_private.has_any_perm(%L::text[])))', r.tbl || '_del', r.tbl, r.del);
    END IF;
  END LOOP;

  -- 3) Contacts: customers / suppliers
  EXECUTE format('CREATE POLICY db_customers_read ON public.db_customers FOR SELECT TO authenticated USING ((SELECT app_private.has_any_perm(%L::text[])))', contact_keys || ARRAY['customers_add','customers_edit','import_customers']);
  EXECUTE format('CREATE POLICY db_suppliers_read ON public.db_suppliers FOR SELECT TO authenticated USING ((SELECT app_private.has_any_perm(%L::text[])))', contact_keys || ARRAY['suppliers_add','suppliers_edit','import_suppliers']);
  CREATE POLICY db_customers_ins ON public.db_customers FOR INSERT TO authenticated WITH CHECK ((SELECT app_private.has_any_perm(ARRAY['customers_add','import_customers'])));
  CREATE POLICY db_customers_upd ON public.db_customers FOR UPDATE TO authenticated USING ((SELECT app_private.has_perm('customers_edit'))) WITH CHECK ((SELECT app_private.has_perm('customers_edit')));
  CREATE POLICY db_customers_del ON public.db_customers FOR DELETE TO authenticated USING ((SELECT app_private.has_perm('customers_delete')));
  CREATE POLICY db_suppliers_ins ON public.db_suppliers FOR INSERT TO authenticated WITH CHECK ((SELECT app_private.has_any_perm(ARRAY['suppliers_add','import_suppliers'])));
  CREATE POLICY db_suppliers_upd ON public.db_suppliers FOR UPDATE TO authenticated USING ((SELECT app_private.has_perm('suppliers_edit'))) WITH CHECK ((SELECT app_private.has_perm('suppliers_edit')));
  CREATE POLICY db_suppliers_del ON public.db_suppliers FOR DELETE TO authenticated USING ((SELECT app_private.has_perm('suppliers_delete')));

  -- 4) Expenses
  CREATE POLICY db_expense_read ON public.db_expense FOR SELECT TO authenticated USING ((SELECT app_private.has_any_perm(ARRAY['expense_view','expense_add','expense_edit','expense_report','profit_report','dashboard_view'])));
  CREATE POLICY db_expense_ins ON public.db_expense FOR INSERT TO authenticated WITH CHECK ((SELECT app_private.has_perm('expense_add')));
  CREATE POLICY db_expense_upd ON public.db_expense FOR UPDATE TO authenticated USING ((SELECT app_private.has_perm('expense_edit'))) WITH CHECK ((SELECT app_private.has_perm('expense_edit')));
  CREATE POLICY db_expense_del ON public.db_expense FOR DELETE TO authenticated USING ((SELECT app_private.has_perm('expense_delete')));

  -- 5) Sales side (read only; writes happen through checked functions in Phase 3)
  EXECUTE format($f$CREATE POLICY db_sales_read ON public.db_sales FOR SELECT TO authenticated USING (
      (SELECT app_private.has_any_perm(%L::text[]))
      AND ((SELECT app_private.has_any_perm(%L::text[])) OR upper(created_by) = upper((SELECT app_private.me_username()))))$f$, sales_keys, sales_all);
  EXECUTE format($f$CREATE POLICY db_salesreturn_read ON public.db_salesreturn FOR SELECT TO authenticated USING (
      (SELECT app_private.has_any_perm(%L::text[]))
      AND ((SELECT app_private.has_any_perm(%L::text[])) OR upper(created_by) = upper((SELECT app_private.me_username()))))$f$, sales_keys, sales_all);
  EXECUTE format('CREATE POLICY db_cobpayments_read ON public.db_cobpayments FOR SELECT TO authenticated USING ((SELECT app_private.has_any_perm(%L::text[])))', sales_all);

  -- 6) Purchase side
  EXECUTE format($f$CREATE POLICY db_purchase_read ON public.db_purchase FOR SELECT TO authenticated USING (
      (SELECT app_private.has_any_perm(%L::text[]))
      AND ((SELECT app_private.has_any_perm(%L::text[])) OR upper(created_by) = upper((SELECT app_private.me_username()))))$f$, purchase_keys, purchase_all);
  EXECUTE format($f$CREATE POLICY db_purchasereturn_read ON public.db_purchasereturn FOR SELECT TO authenticated USING (
      (SELECT app_private.has_any_perm(%L::text[]))
      AND ((SELECT app_private.has_any_perm(%L::text[])) OR upper(created_by) = upper((SELECT app_private.me_username()))))$f$, purchase_keys, purchase_all);
  EXECUTE format('CREATE POLICY db_sobpayments_read ON public.db_sobpayments FOR SELECT TO authenticated USING ((SELECT app_private.has_any_perm(%L::text[])))', purchase_all);

  -- 7) Child rows are visible exactly when their parent row is visible (or, if they have no parent, by key)
  FOR r IN SELECT * FROM (VALUES
      ('db_salesitems',            'sales_id',           'db_sales',          'S'),
      ('db_salespayments',         'sales_id',           'db_sales',          'S'),
      ('db_customer_payments',     'salespayment_id',    'db_salespayments',  'S'),
      ('db_salesitemsreturn',      'return_id',          'db_salesreturn',    'S'),
      ('db_salespaymentsreturn',   'return_id',          'db_salesreturn',    'S'),
      ('db_purchaseitems',         'purchase_id',        'db_purchase',       'P'),
      ('db_purchasepayments',      'purchase_id',        'db_purchase',       'P'),
      ('db_supplier_payments',     'purchasepayment_id', 'db_purchasepayments','P'),
      ('db_purchaseitemsreturn',   'return_id',          'db_purchasereturn', 'P'),
      ('db_purchasepaymentsreturn','return_id',          'db_purchasereturn', 'P')
    ) AS t(tbl, fk, parent, side)
  LOOP
    EXECUTE format($f$CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (
        (public.%I.%I IS NULL AND (SELECT app_private.has_any_perm(%L::text[])))
        OR EXISTS (SELECT 1 FROM public.%I p WHERE p.id = public.%I.%I))$f$,
      r.tbl || '_read', r.tbl, r.tbl, r.fk,
      CASE r.side WHEN 'S' THEN sales_all ELSE purchase_all END,
      r.parent, r.tbl, r.fk);
  END LOOP;

  -- 8) POS hold lists
  FOREACH t IN ARRAY ARRAY['db_hold','db_holditems','temp_holdinvoice']
  LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING ((SELECT app_private.has_any_perm(ARRAY[''pos'',''sales_add'',''sales_edit''])))
                    WITH CHECK ((SELECT app_private.has_any_perm(ARRAY[''pos'',''sales_add'',''sales_edit''])))', t || '_all', t);
  END LOOP;

  -- 9) SMS gateway settings (contain API credentials)
  CREATE POLICY db_smsapi_read ON public.db_smsapi FOR SELECT TO authenticated USING ((SELECT app_private.has_any_perm(ARRAY['sms_api_view','sms_api_edit'])));
  CREATE POLICY db_smsapi_upd  ON public.db_smsapi FOR UPDATE TO authenticated USING ((SELECT app_private.has_perm('sms_api_edit'))) WITH CHECK ((SELECT app_private.has_perm('sms_api_edit')));

  -- 10) Staff, roles and permissions
  CREATE POLICY db_users_read ON public.db_users FOR SELECT TO authenticated
    USING (id = (SELECT app_private.me_id()) OR (SELECT app_private.has_any_perm(ARRAY['users_view','users_add','users_edit','users_delete','roles_view'])));
  CREATE POLICY db_users_ins ON public.db_users FOR INSERT TO authenticated WITH CHECK ((SELECT app_private.has_perm('users_add')));
  CREATE POLICY db_users_upd ON public.db_users FOR UPDATE TO authenticated
    USING ((SELECT app_private.has_perm('users_edit'))) WITH CHECK ((SELECT app_private.has_perm('users_edit')));
  CREATE POLICY db_users_del ON public.db_users FOR DELETE TO authenticated
    USING ((SELECT app_private.has_perm('users_delete')) AND id <> (SELECT app_private.me_id())
           AND ((SELECT app_private.is_super()) OR NOT EXISTS (SELECT 1 FROM public.db_roles ro WHERE ro.id = public.db_users.role_id AND ro.is_super)));

  CREATE POLICY db_roles_ins ON public.db_roles FOR INSERT TO authenticated WITH CHECK ((SELECT app_private.has_perm('roles_add')));
  CREATE POLICY db_roles_upd ON public.db_roles FOR UPDATE TO authenticated USING ((SELECT app_private.has_perm('roles_edit'))) WITH CHECK ((SELECT app_private.has_perm('roles_edit')));
  CREATE POLICY db_roles_del ON public.db_roles FOR DELETE TO authenticated USING ((SELECT app_private.has_perm('roles_delete')) AND NOT is_super);

  CREATE POLICY db_permissions_read ON public.db_permissions FOR SELECT TO authenticated
    USING (role_id = (SELECT app_private.me_role_id()) OR (SELECT app_private.has_any_perm(ARRAY['roles_view','roles_add','roles_edit','roles_delete','users_add','users_edit'])));
  CREATE POLICY db_permissions_ins ON public.db_permissions FOR INSERT TO authenticated WITH CHECK ((SELECT app_private.has_any_perm(ARRAY['roles_add','roles_edit'])));
  CREATE POLICY db_permissions_del ON public.db_permissions FOR DELETE TO authenticated USING ((SELECT app_private.has_any_perm(ARRAY['roles_edit','roles_delete'])));
END
$policies$;

-- ---------------------------------------------------------------- privileges
GRANT USAGE ON SCHEMA app_private TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private TO authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private FROM anon, PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private TO authenticated;

REVOKE ALL ON FUNCTION public.my_profile(), public.claim_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_profile(), public.claim_profile() TO authenticated;

-- The public (anon) key must never touch business tables, even if a policy were added by mistake.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, PUBLIC;
