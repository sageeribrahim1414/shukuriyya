-- Speed: the database answers in a few milliseconds, but every trip from the shop to the server costs ~175 ms,
-- so the screens are rebuilt around FEWER TRIPS: one call at start-up, one call per list, one call per printout.
-- Also: indexes for the lookups that had none, and the on/off switch for the public landing page.

-- ================================================================== indexes (lookups that scanned whole tables)
CREATE INDEX IF NOT EXISTS ix_salespayments_sales     ON public.db_salespayments (sales_id);
CREATE INDEX IF NOT EXISTS ix_purchasepayments_purch  ON public.db_purchasepayments (purchase_id);
CREATE INDEX IF NOT EXISTS ix_salespayret_sales       ON public.db_salespaymentsreturn (sales_id);
CREATE INDEX IF NOT EXISTS ix_salespayret_return      ON public.db_salespaymentsreturn (return_id);
CREATE INDEX IF NOT EXISTS ix_purchasepayret_purch    ON public.db_purchasepaymentsreturn (purchase_id);
CREATE INDEX IF NOT EXISTS ix_purchasepayret_return   ON public.db_purchasepaymentsreturn (return_id);
CREATE INDEX IF NOT EXISTS ix_cobpayments_customer    ON public.db_cobpayments (customer_id);
CREATE INDEX IF NOT EXISTS ix_sobpayments_supplier    ON public.db_sobpayments (supplier_id);
CREATE INDEX IF NOT EXISTS ix_stockentry_item         ON public.db_stockentry (item_id);

CREATE INDEX IF NOT EXISTS ix_sales_customer          ON public.db_sales (customer_id);
CREATE INDEX IF NOT EXISTS ix_sales_date              ON public.db_sales (sales_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_sales_status_date       ON public.db_sales (sales_status, sales_date);
CREATE INDEX IF NOT EXISTS ix_sales_payment_status    ON public.db_sales (payment_status);
CREATE INDEX IF NOT EXISTS ix_sales_creator           ON public.db_sales (upper(created_by));
CREATE INDEX IF NOT EXISTS ix_purchase_supplier       ON public.db_purchase (supplier_id);
CREATE INDEX IF NOT EXISTS ix_purchase_date           ON public.db_purchase (purchase_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_purchase_creator        ON public.db_purchase (upper(created_by));
CREATE INDEX IF NOT EXISTS ix_salesreturn_customer    ON public.db_salesreturn (customer_id);
CREATE INDEX IF NOT EXISTS ix_salesreturn_sales       ON public.db_salesreturn (sales_id);
CREATE INDEX IF NOT EXISTS ix_salesreturn_creator     ON public.db_salesreturn (upper(created_by));
CREATE INDEX IF NOT EXISTS ix_purchasereturn_supplier ON public.db_purchasereturn (supplier_id);
CREATE INDEX IF NOT EXISTS ix_purchasereturn_purch    ON public.db_purchasereturn (purchase_id);
CREATE INDEX IF NOT EXISTS ix_purchasereturn_creator  ON public.db_purchasereturn (upper(created_by));
CREATE INDEX IF NOT EXISTS ix_expense_date            ON public.db_expense (expense_date DESC);
CREATE INDEX IF NOT EXISTS ix_expense_category        ON public.db_expense (category_id);
CREATE INDEX IF NOT EXISTS ix_items_name              ON public.db_items (item_name);
CREATE INDEX IF NOT EXISTS ix_items_category          ON public.db_items (category_id);
CREATE INDEX IF NOT EXISTS ix_items_brand             ON public.db_items (brand_id);
CREATE INDEX IF NOT EXISTS ix_items_barcode           ON public.db_items (custom_barcode) WHERE custom_barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_customers_name          ON public.db_customers (customer_name);
CREATE INDEX IF NOT EXISTS ix_customers_mobile        ON public.db_customers (mobile);
CREATE INDEX IF NOT EXISTS ix_suppliers_name          ON public.db_suppliers (supplier_name);
CREATE INDEX IF NOT EXISTS ix_permissions_role        ON public.db_permissions (role_id);

-- ================================================================== lists in one trip (the party's name comes with each row)
CREATE OR REPLACE VIEW public.v_sales_list WITH (security_invoker = true) AS
  SELECT s.*, c.customer_name AS party_name FROM public.db_sales s LEFT JOIN public.db_customers c ON c.id = s.customer_id;
CREATE OR REPLACE VIEW public.v_salesreturn_list WITH (security_invoker = true) AS
  SELECT s.*, c.customer_name AS party_name FROM public.db_salesreturn s LEFT JOIN public.db_customers c ON c.id = s.customer_id;
CREATE OR REPLACE VIEW public.v_purchase_list WITH (security_invoker = true) AS
  SELECT s.*, c.supplier_name AS party_name FROM public.db_purchase s LEFT JOIN public.db_suppliers c ON c.id = s.supplier_id;
CREATE OR REPLACE VIEW public.v_purchasereturn_list WITH (security_invoker = true) AS
  SELECT s.*, c.supplier_name AS party_name FROM public.db_purchasereturn s LEFT JOIN public.db_suppliers c ON c.id = s.supplier_id;
REVOKE ALL ON public.v_sales_list, public.v_salesreturn_list, public.v_purchase_list, public.v_purchasereturn_list FROM PUBLIC, anon;
GRANT SELECT ON public.v_sales_list, public.v_salesreturn_list, public.v_purchase_list, public.v_purchasereturn_list TO authenticated;

-- ================================================================== landing page switch + public details
ALTER TABLE public.db_sitesettings ADD COLUMN IF NOT EXISTS landing_enabled boolean NOT NULL DEFAULT true;

-- The only thing a signed-out visitor can ask the database for: whether the landing page is on, and the shop's public contact details.
CREATE OR REPLACE FUNCTION public.public_site_info() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'landing_enabled', coalesce((SELECT s.landing_enabled FROM public.db_sitesettings s ORDER BY s.id LIMIT 1), true),
    'company_name', c.company_name, 'phone', c.mobile, 'phone2', c.phone, 'email', c.email,
    'address', c.address, 'city', c.city, 'state', c.state, 'country', c.country)
  FROM (SELECT 1) x LEFT JOIN LATERAL (SELECT * FROM public.db_company ORDER BY id LIMIT 1) c ON true
$$;
REVOKE ALL ON FUNCTION public.public_site_info() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_site_info() TO anon, authenticated;

-- ================================================================== start-up in one trip
CREATE OR REPLACE FUNCTION public.app_start() RETURNS json
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_profile json := public.claim_profile();
BEGIN
  RETURN json_build_object(
    'profile', v_profile,
    'site', CASE WHEN v_profile IS NULL THEN NULL ELSE (
      SELECT json_build_object('site_name', s.site_name, 'currency', cu.currency, 'placement', s.currency_placement,
                               'round_off', s.round_off, 'disable_tax', s.disable_tax, 'change_return', s.change_return,
                               'sms_enabled', coalesce((SELECT co.sms_status FROM public.db_company co ORDER BY co.id LIMIT 1), 0))
        FROM public.db_sitesettings s LEFT JOIN public.db_currency cu ON cu.id = s.currency_id ORDER BY s.id LIMIT 1) END);
END
$$;
REVOKE ALL ON FUNCTION public.app_start() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_start() TO authenticated;

-- ================================================================== a whole printout in one trip
-- Runs as the caller, so the same row-level rules apply as for the screens: nobody gets a document they may not see.
CREATE OR REPLACE FUNCTION public.get_print_doc(p_kind text, p_id integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  hdr text; lines text; pays text; party text; partycol text; qty text; fk text; linkcol text; linktbl text; linkcode text;
  h jsonb; l jsonb; p jsonb; pr jsonb; link text := ''; ch numeric := 0;
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_kind = 'sale' THEN hdr := 'db_sales'; lines := 'db_salesitems'; pays := 'db_salespayments'; party := 'db_customers'; partycol := 'customer_id'; qty := 'sales_qty'; fk := 'sales_id';
  ELSIF p_kind = 'sales_return' THEN hdr := 'db_salesreturn'; lines := 'db_salesitemsreturn'; pays := 'db_salespaymentsreturn'; party := 'db_customers'; partycol := 'customer_id'; qty := 'return_qty'; fk := 'return_id'; linkcol := 'sales_id'; linktbl := 'db_sales'; linkcode := 'sales_code';
  ELSIF p_kind = 'purchase' THEN hdr := 'db_purchase'; lines := 'db_purchaseitems'; pays := 'db_purchasepayments'; party := 'db_suppliers'; partycol := 'supplier_id'; qty := 'purchase_qty'; fk := 'purchase_id';
  ELSIF p_kind = 'purchase_return' THEN hdr := 'db_purchasereturn'; lines := 'db_purchaseitemsreturn'; pays := 'db_purchasepaymentsreturn'; party := 'db_suppliers'; partycol := 'supplier_id'; qty := 'return_qty'; fk := 'return_id'; linkcol := 'purchase_id'; linktbl := 'db_purchase'; linkcode := 'purchase_code';
  ELSE RAISE EXCEPTION 'Unknown document type'; END IF;

  EXECUTE format('SELECT to_jsonb(h) FROM public.%I h WHERE h.id = $1', hdr) INTO h USING p_id;
  IF h IS NULL THEN RAISE EXCEPTION 'That document was not found, or you may not open it'; END IF;

  EXECUTE format($q$SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id), '[]'::jsonb) FROM (
      SELECT li.*, li.%I AS qty, it.item_name, it.hsn, tx.tax AS tax_rate, tx.tax_name
        FROM public.%I li LEFT JOIN public.db_items it ON it.id = li.item_id LEFT JOIN public.db_tax tx ON tx.id = li.tax_id
       WHERE li.%I = $1) x$q$, qty, lines, fk) INTO l USING p_id;

  IF p_kind IN ('sale', 'sales_return') THEN   -- only sales payments carry change handed back
    EXECUTE format('SELECT coalesce(sum(change_return), 0) FROM public.%I WHERE %I = $1', pays, fk) INTO ch USING p_id;
  END IF;
  EXECUTE format($q$SELECT to_jsonb(c) || jsonb_build_object('country_name', (SELECT country FROM public.db_country WHERE id::text = c.country_id::text),
                                                              'state_name', (SELECT state FROM public.db_states WHERE id::text = c.state_id::text))
                      FROM public.%I c WHERE c.id = ($1 ->> %L)::integer$q$, party, partycol) INTO pr USING h;
  IF linkcol IS NOT NULL AND h ->> linkcol IS NOT NULL THEN
    EXECUTE format('SELECT %I::text FROM public.%I WHERE id = ($1 ->> %L)::integer', linkcode, linktbl, linkcol) INTO link USING h;
  END IF;

  RETURN jsonb_build_object('header', h, 'lines', l, 'party', coalesce(pr, '{}'::jsonb), 'change_return', ch, 'linked_code', coalesce(link, ''),
    'company', coalesce((SELECT to_jsonb(c) FROM public.db_company c ORDER BY c.id LIMIT 1), '{}'::jsonb),
    'site', coalesce((SELECT to_jsonb(s) FROM public.db_sitesettings s ORDER BY s.id LIMIT 1), '{}'::jsonb));
END
$$;
REVOKE ALL ON FUNCTION public.get_print_doc(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_print_doc(text, integer) TO authenticated;

ANALYZE;
