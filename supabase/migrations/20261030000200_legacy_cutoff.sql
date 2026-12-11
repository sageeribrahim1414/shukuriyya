-- "Old system" audit lines are rebuilt only from records stamped on or before the old system's last day.
-- Anything stamped later was made in this system and has its own live audit lines.
CREATE TABLE IF NOT EXISTS app_private.app_settings (key text PRIMARY KEY, value text NOT NULL);
-- The export the data was loaded from was taken on 22 October 2026 (the shop recorded nothing in the old system after it).
INSERT INTO app_private.app_settings (key, value) VALUES ('legacy_cutoff', '2026-10-22') ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app_private.legacy_cutoff() RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT value FROM app_private.app_settings WHERE key = 'legacy_cutoff'), '2099-01-01')::date
$$;
REVOKE ALL ON FUNCTION app_private.legacy_cutoff() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.rebuild_legacy_audit() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tz text := app_private.site_tz(); v_n integer; v_cut date := app_private.legacy_cutoff();
BEGIN
  PERFORM set_config('app.audit_maint', 'on', true);
  DELETE FROM public.audit_log WHERE source = 'legacy';

  INSERT INTO public.audit_log (at, source, user_id, username, action, entity, table_name, record_id, record_label, summary, details, ip, device)
  SELECT i.ts, 'legacy', u.id, coalesce(nullif(btrim(s.who), ''), 'Unknown'), 'created', s.entity, s.tbl, s.rid, nullif(s.label, ''),
         'Created ' || lower(s.entity) || CASE WHEN coalesce(s.label, '') <> '' THEN ' ' || s.label ELSE '' END,
         CASE WHEN i.estimated THEN s.details || '{"time_estimated": true}'::jsonb ELSE s.details END,
         nullif(s.ip, ''), nullif(s.dev, '')
    FROM (
      -- table, what it is, record id, name shown, who, date, time, ip, computer, time of the parent invoice (if any), key figures
      SELECT 'db_sales' AS tbl, 'Sale' AS entity, id::text AS rid, sales_code AS label, created_by AS who, created_date::text AS d, created_time::text AS t,
             system_ip AS ip, system_name AS dev, NULL::text AS hint,
             jsonb_build_object('grand_total', grand_total, 'sales_date', sales_date, 'pos', pos) AS details FROM public.db_sales
      UNION ALL SELECT 'db_salesreturn', 'Sales return', id::text, return_code, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('grand_total', grand_total, 'return_date', return_date) FROM public.db_salesreturn
      UNION ALL SELECT 'db_purchase', 'Purchase', id::text, purchase_code, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('grand_total', grand_total, 'purchase_date', purchase_date) FROM public.db_purchase
      UNION ALL SELECT 'db_purchasereturn', 'Purchase return', id::text, return_code, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('grand_total', grand_total, 'return_date', return_date) FROM public.db_purchasereturn
      UNION ALL SELECT 'db_salespayments', 'Sales payment', p.id::text, p.payment::text || coalesce(' on ' || s.sales_code, ''), p.created_by, p.created_date::text, p.created_time::text, p.system_ip, p.system_name,
             CASE WHEN s.created_date IS NOT DISTINCT FROM p.created_date THEN s.created_time::text END,
             jsonb_build_object('payment', p.payment, 'payment_type', p.payment_type, 'sales_code', s.sales_code) FROM public.db_salespayments p LEFT JOIN public.db_sales s ON s.id = p.sales_id
      UNION ALL SELECT 'db_salespaymentsreturn', 'Sales return payment', p.id::text, p.payment::text || coalesce(' on ' || s.sales_code, ''), p.created_by, p.created_date::text, p.created_time::text, p.system_ip, p.system_name,
             CASE WHEN s.created_date IS NOT DISTINCT FROM p.created_date THEN s.created_time::text END,
             jsonb_build_object('payment', p.payment, 'payment_type', p.payment_type, 'sales_code', s.sales_code) FROM public.db_salespaymentsreturn p LEFT JOIN public.db_sales s ON s.id = p.sales_id
      UNION ALL SELECT 'db_purchasepayments', 'Purchase payment', p.id::text, p.payment::text || coalesce(' on ' || s.purchase_code, ''), p.created_by, p.created_date::text, p.created_time::text, p.system_ip, p.system_name,
             CASE WHEN s.created_date IS NOT DISTINCT FROM p.created_date THEN s.created_time::text END,
             jsonb_build_object('payment', p.payment, 'payment_type', p.payment_type, 'purchase_code', s.purchase_code) FROM public.db_purchasepayments p LEFT JOIN public.db_purchase s ON s.id = p.purchase_id
      UNION ALL SELECT 'db_purchasepaymentsreturn', 'Purchase return payment', p.id::text, p.payment::text || coalesce(' on ' || s.purchase_code, ''), p.created_by, p.created_date::text, p.created_time::text, p.system_ip, p.system_name,
             CASE WHEN s.created_date IS NOT DISTINCT FROM p.created_date THEN s.created_time::text END,
             jsonb_build_object('payment', p.payment, 'payment_type', p.payment_type, 'purchase_code', s.purchase_code) FROM public.db_purchasepaymentsreturn p LEFT JOIN public.db_purchase s ON s.id = p.purchase_id
      UNION ALL SELECT 'db_cobpayments', 'Customer opening-balance payment', p.id::text, p.payment::text, p.created_by, p.created_date::text, p.created_time::text, p.system_ip, p.system_name, NULL,
             jsonb_build_object('payment', p.payment, 'payment_type', p.payment_type, 'customer', c.customer_name) FROM public.db_cobpayments p LEFT JOIN public.db_customers c ON c.id = p.customer_id
      UNION ALL SELECT 'db_sobpayments', 'Supplier opening-balance payment', p.id::text, p.payment::text, p.created_by, p.created_date::text, p.created_time::text, p.system_ip, p.system_name, NULL,
             jsonb_build_object('payment', p.payment, 'payment_type', p.payment_type, 'supplier', c.supplier_name) FROM public.db_sobpayments p LEFT JOIN public.db_suppliers c ON c.id = p.supplier_id
      UNION ALL SELECT 'db_expense', 'Expense', id::text, expense_code, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('expense_amt', expense_amt, 'expense_date', expense_date, 'expense_for', expense_for) FROM public.db_expense
      UNION ALL SELECT 'db_items', 'Item', id::text, item_name, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('item_code', item_code, 'sales_price', sales_price) FROM public.db_items
      UNION ALL SELECT 'db_customers', 'Customer', id::text, customer_name, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('customer_code', customer_code, 'mobile', mobile) FROM public.db_customers
      UNION ALL SELECT 'db_suppliers', 'Supplier', id::text, supplier_name, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('supplier_code', supplier_code, 'mobile', mobile) FROM public.db_suppliers
      UNION ALL SELECT 'db_users', 'User', id::text, username, created_by, created_date::text, created_time::text, system_ip, system_name, NULL,
             jsonb_build_object('role_name', role_name) FROM public.db_users
    ) s
    CROSS JOIN LATERAL app_private.stamp_info(s.d, s.t, v_tz, s.hint) i
    LEFT JOIN LATERAL (SELECT x.id FROM public.db_users x WHERE upper(x.username) = upper(s.who) ORDER BY x.id LIMIT 1) u ON true
   WHERE (CASE WHEN s.d ~ '^\d{4}-\d{2}-\d{2}' THEN left(s.d, 10)::date END) <= v_cut;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('app.audit_maint', 'off', true);   -- the guard closes again straight away
  RETURN v_n;
END
$$;

-- rebuild now, so the lines already written drop the records made in this system
SELECT app_private.rebuild_legacy_audit();
