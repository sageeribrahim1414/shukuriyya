-- Phase 2: master data rules (codes, calculated fields, safe deletes, item saving, file storage).

-- ------------------------------------------------------------------ auto-generated codes
-- Same pattern as the original app: company prefix + 4-digit record number (e.g. CT0088, IT0001, CU0017).
-- Skipped while bulk-importing data (the importer sets app.bulk_import = on) so imported codes stay untouched.
CREATE OR REPLACE FUNCTION app_private.set_code() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_col  text := TG_ARGV[0];
  v_init text;
  v_cur  text;
BEGIN
  IF current_setting('app.bulk_import', true) = 'on' THEN RETURN NEW; END IF;
  EXECUTE format('SELECT ($1).%I::text', v_col) INTO v_cur USING NEW;
  IF coalesce(v_cur, '') <> '' THEN RETURN NEW; END IF;
  EXECUTE format('SELECT %I FROM public.db_company ORDER BY id LIMIT 1', TG_ARGV[1]) INTO v_init;
  NEW := jsonb_populate_record(NEW, jsonb_build_object(v_col, coalesce(v_init, '') || lpad(NEW.id::text, 4, '0')));
  RETURN NEW;
END
$$;

CREATE TRIGGER trg_code BEFORE INSERT ON public.db_category         FOR EACH ROW EXECUTE FUNCTION app_private.set_code('category_code', 'category_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_brands           FOR EACH ROW EXECUTE FUNCTION app_private.set_code('brand_code', 'category_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_expense_category FOR EACH ROW EXECUTE FUNCTION app_private.set_code('category_code', 'expense_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_expense          FOR EACH ROW EXECUTE FUNCTION app_private.set_code('expense_code', 'expense_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_items            FOR EACH ROW EXECUTE FUNCTION app_private.set_code('item_code', 'item_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_customers        FOR EACH ROW EXECUTE FUNCTION app_private.set_code('customer_code', 'customer_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_suppliers        FOR EACH ROW EXECUTE FUNCTION app_private.set_code('supplier_code', 'supplier_init');

-- ------------------------------------------------------------------ calculated fields cannot be edited from the app
CREATE OR REPLACE FUNCTION app_private.guard_computed() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE col text; o text; n text;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    FOREACH col IN ARRAY TG_ARGV LOOP
      EXECUTE format('SELECT ($1).%I::text', col) INTO n USING NEW;
      IF TG_OP = 'UPDATE' THEN
        EXECUTE format('SELECT ($1).%I::text', col) INTO o USING OLD;
        IF n IS DISTINCT FROM o THEN RAISE EXCEPTION '% is calculated automatically and cannot be edited', col; END IF;
      ELSIF n IS NOT NULL AND n::numeric <> 0 THEN
        RAISE EXCEPTION '% is calculated automatically and cannot be set', col;
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_computed BEFORE INSERT OR UPDATE ON public.db_items     FOR EACH ROW EXECUTE FUNCTION app_private.guard_computed('stock');
CREATE TRIGGER trg_computed BEFORE INSERT OR UPDATE ON public.db_customers FOR EACH ROW EXECUTE FUNCTION app_private.guard_computed('sales_due', 'sales_return_due');
CREATE TRIGGER trg_computed BEFORE INSERT OR UPDATE ON public.db_suppliers FOR EACH ROW EXECUTE FUNCTION app_private.guard_computed('purchase_due', 'purchase_return_due');

-- ------------------------------------------------------------------ stock = the original app's formula
-- stock entries + received purchases - final sales + sales returns - purchase returns
CREATE OR REPLACE FUNCTION app_private.recompute_item_stock(p_item integer) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.db_items SET stock =
      (SELECT coalesce(sum(qty), 0)          FROM public.db_stockentry         WHERE item_id = p_item)
    + (SELECT coalesce(sum(purchase_qty), 0) FROM public.db_purchaseitems      WHERE item_id = p_item AND purchase_status = 'Received')
    - (SELECT coalesce(sum(sales_qty), 0)    FROM public.db_salesitems         WHERE item_id = p_item AND sales_status = 'Final')
    + (SELECT coalesce(sum(return_qty), 0)   FROM public.db_salesitemsreturn   WHERE item_id = p_item)
    - (SELECT coalesce(sum(return_qty), 0)   FROM public.db_purchaseitemsreturn WHERE item_id = p_item)
  WHERE id = p_item
$$;

-- ------------------------------------------------------------------ deletes are refused while a record is in use
CREATE OR REPLACE FUNCTION app_private.guard_in_use() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n bigint;
BEGIN
  EXECUTE TG_ARGV[1] INTO n USING OLD.id;
  IF n > 0 THEN
    RAISE EXCEPTION 'Cannot delete: it is still used by % %. Set it to Inactive instead.', n, TG_ARGV[0];
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_category FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('item(s)', 'SELECT count(*) FROM public.db_items WHERE category_id = $1');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_brands   FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('item(s)', 'SELECT count(*) FROM public.db_items WHERE brand_id = $1');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_units    FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('item(s)', 'SELECT count(*) FROM public.db_items WHERE unit_id = $1');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_tax      FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('item(s)', 'SELECT count(*) FROM public.db_items WHERE tax_id = $1');
CREATE TRIGGER trg_inuse_b BEFORE DELETE ON public.db_tax      FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('sales line(s)', 'SELECT count(*) FROM public.db_salesitems WHERE tax_id = $1');
CREATE TRIGGER trg_inuse_c BEFORE DELETE ON public.db_tax      FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('purchase line(s)', 'SELECT count(*) FROM public.db_purchaseitems WHERE tax_id = $1');
CREATE TRIGGER trg_inuse_d BEFORE DELETE ON public.db_tax      FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('tax group(s)', $q$SELECT count(*) FROM public.db_tax WHERE group_bit = 1 AND subtax_ids ~ ('(^|,)' || $1::text || '(,|$)')$q$);
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_expense_category FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('expense(s)', 'SELECT count(*) FROM public.db_expense WHERE category_id = $1');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_paymenttypes FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('payment(s)',
  'SELECT (SELECT count(*) FROM public.db_salespayments sp JOIN public.db_paymenttypes t ON t.payment_type = sp.payment_type WHERE t.id = $1) + (SELECT count(*) FROM public.db_purchasepayments pp JOIN public.db_paymenttypes t ON t.payment_type = pp.payment_type WHERE t.id = $1)');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_currency FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('site setting(s)', 'SELECT count(*) FROM public.db_sitesettings WHERE currency_id = $1');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_country FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('state(s)', 'SELECT count(*) FROM public.db_states s JOIN public.db_country c ON c.id = $1 WHERE s.country_id = c.id OR (s.country IS NOT NULL AND s.country = c.country)');
CREATE TRIGGER trg_inuse_b BEFORE DELETE ON public.db_country FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('customer(s)/supplier(s)', 'SELECT (SELECT count(*) FROM public.db_customers WHERE country_id::text = $1::text) + (SELECT count(*) FROM public.db_suppliers WHERE country_id::text = $1::text)');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_states  FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('customer(s)/supplier(s)', 'SELECT (SELECT count(*) FROM public.db_customers WHERE state_id::text = $1::text) + (SELECT count(*) FROM public.db_suppliers WHERE state_id::text = $1::text)');

-- Items: never delete an item that appears on any sale/purchase/return (the original silently removed those lines!)
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_items FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('sales line(s)', 'SELECT count(*) FROM public.db_salesitems WHERE item_id = $1');
CREATE TRIGGER trg_inuse_b BEFORE DELETE ON public.db_items FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('purchase line(s)', 'SELECT count(*) FROM public.db_purchaseitems WHERE item_id = $1');
CREATE TRIGGER trg_inuse_c BEFORE DELETE ON public.db_items FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('sales return line(s)', 'SELECT count(*) FROM public.db_salesitemsreturn WHERE item_id = $1');
CREATE TRIGGER trg_inuse_d BEFORE DELETE ON public.db_items FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('purchase return line(s)', 'SELECT count(*) FROM public.db_purchaseitemsreturn WHERE item_id = $1');

-- Customers / suppliers: the first customer (walk-in) is permanent; others are kept while they have invoices.
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_customers FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('sales invoice(s)', 'SELECT count(*) FROM public.db_sales WHERE customer_id = $1');
CREATE TRIGGER trg_inuse_b BEFORE DELETE ON public.db_customers FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('sales return(s)', 'SELECT count(*) FROM public.db_salesreturn WHERE customer_id = $1');
CREATE TRIGGER trg_inuse_a BEFORE DELETE ON public.db_suppliers FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('purchase invoice(s)', 'SELECT count(*) FROM public.db_purchase WHERE supplier_id = $1');
CREATE TRIGGER trg_inuse_b BEFORE DELETE ON public.db_suppliers FOR EACH ROW EXECUTE FUNCTION app_private.guard_in_use('purchase return(s)', 'SELECT count(*) FROM public.db_purchasereturn WHERE supplier_id = $1');

CREATE OR REPLACE FUNCTION app_private.guard_protected_rows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'db_customers' THEN
    IF OLD.id = 1 THEN RAISE EXCEPTION 'The walk-in customer cannot be deleted'; END IF;
  ELSIF TG_TABLE_NAME = 'db_tax' THEN
    IF coalesce(OLD.undelete_bit, 0) = 1 THEN RAISE EXCEPTION 'This tax is built in and cannot be deleted'; END IF;
  END IF;
  RETURN OLD;
END
$$;
CREATE TRIGGER trg_0protected BEFORE DELETE ON public.db_customers FOR EACH ROW EXECUTE FUNCTION app_private.guard_protected_rows();
CREATE TRIGGER trg_0protected BEFORE DELETE ON public.db_tax       FOR EACH ROW EXECUTE FUNCTION app_private.guard_protected_rows();

-- Clean up child rows that belong to a record that IS deleted.
CREATE OR REPLACE FUNCTION app_private.cleanup_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'db_items' THEN DELETE FROM public.db_stockentry WHERE item_id = OLD.id;
  ELSIF TG_TABLE_NAME = 'db_customers' THEN DELETE FROM public.db_cobpayments WHERE customer_id = OLD.id;
  ELSIF TG_TABLE_NAME = 'db_suppliers' THEN DELETE FROM public.db_sobpayments WHERE supplier_id = OLD.id;
  END IF;
  RETURN OLD;
END
$$;
CREATE TRIGGER trg_cleanup AFTER DELETE ON public.db_items     FOR EACH ROW EXECUTE FUNCTION app_private.cleanup_deleted();
CREATE TRIGGER trg_cleanup AFTER DELETE ON public.db_customers FOR EACH ROW EXECUTE FUNCTION app_private.cleanup_deleted();
CREATE TRIGGER trg_cleanup AFTER DELETE ON public.db_suppliers FOR EACH ROW EXECUTE FUNCTION app_private.cleanup_deleted();

-- ------------------------------------------------------------------ save an item (prices recalculated here, never trusted from the browser)
--   purchase price = price (+ tax unless tax-inclusive);  final price = sales price (+ tax unless tax-inclusive)
CREATE OR REPLACE FUNCTION public.save_item(p_id integer, p jsonb, p_new_stock integer DEFAULT 0, p_note text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id       integer := p_id;
  v_name     text := btrim(coalesce(p ->> 'item_name', ''));
  v_price    numeric := coalesce(nullif(p ->> 'price', '')::numeric, 0);
  v_sales    numeric := coalesce(nullif(p ->> 'sales_price', '')::numeric, v_price);
  v_margin   numeric := nullif(p ->> 'profit_margin', '')::numeric;
  v_taxid    integer := nullif(p ->> 'tax_id', '')::integer;
  v_taxrate  numeric := 0;
  v_taxtype  text := coalesce(nullif(p ->> 'tax_type', ''), 'Exclusive');
  v_disctype text := coalesce(nullif(p ->> 'discount_type', ''), 'Percentage');
  v_disc     numeric := coalesce(nullif(p ->> 'discount', '')::numeric, 0);
  v_catid    integer := nullif(p ->> 'category_id', '')::integer;
  v_brandid  integer := nullif(p ->> 'brand_id', '')::integer;
  v_unitid   integer := nullif(p ->> 'unit_id', '')::integer;
  v_alert    integer := coalesce(nullif(p ->> 'alert_qty', '')::integer, 0);
  v_expire   date := nullif(p ->> 'expire_date', '')::date;
  v_purchase numeric;
  v_final    numeric;
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF v_id IS NULL THEN
    IF NOT app_private.has_perm('items_add') THEN RAISE EXCEPTION 'You do not have permission to add items'; END IF;
  ELSE
    IF NOT app_private.has_perm('items_edit') THEN RAISE EXCEPTION 'You do not have permission to edit items'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.db_items WHERE id = v_id) THEN RAISE EXCEPTION 'Item not found'; END IF;
  END IF;
  IF coalesce(p_new_stock, 0) <> 0 AND NOT app_private.has_any_perm(ARRAY['items_add', 'items_edit']) THEN RAISE EXCEPTION 'Not allowed'; END IF;

  IF v_name = '' OR length(v_name) > 100 THEN RAISE EXCEPTION 'Item name is required (100 characters at most)'; END IF;
  IF v_price < 0 OR v_sales < 0 THEN RAISE EXCEPTION 'Prices cannot be negative'; END IF;
  IF v_taxtype NOT IN ('Inclusive', 'Exclusive') THEN RAISE EXCEPTION 'Tax type must be Inclusive or Exclusive'; END IF;
  IF v_disctype NOT IN ('Percentage', 'Fixed') THEN RAISE EXCEPTION 'Discount type must be Percentage or Fixed'; END IF;
  IF v_disc < 0 THEN RAISE EXCEPTION 'Discount cannot be negative'; END IF;
  IF v_alert < 0 THEN RAISE EXCEPTION 'Alert quantity cannot be negative'; END IF;
  IF v_catid IS NOT NULL AND v_catid > 0 AND NOT EXISTS (SELECT 1 FROM public.db_category WHERE id = v_catid) THEN RAISE EXCEPTION 'Category not found'; END IF;
  IF v_brandid IS NOT NULL AND v_brandid > 0 AND NOT EXISTS (SELECT 1 FROM public.db_brands WHERE id = v_brandid) THEN RAISE EXCEPTION 'Brand not found'; END IF;
  IF v_unitid IS NOT NULL AND v_unitid > 0 AND NOT EXISTS (SELECT 1 FROM public.db_units WHERE id = v_unitid) THEN RAISE EXCEPTION 'Unit not found'; END IF;
  IF v_taxid IS NOT NULL THEN
    SELECT tax INTO v_taxrate FROM public.db_tax WHERE id = v_taxid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tax not found'; END IF;
  END IF;

  v_purchase := CASE WHEN v_taxtype = 'Inclusive' THEN v_price ELSE round(v_price * (1 + coalesce(v_taxrate, 0) / 100), 2) END;
  v_final    := CASE WHEN v_taxtype = 'Inclusive' THEN v_sales ELSE round(v_sales * (1 + coalesce(v_taxrate, 0) / 100), 2) END;
  IF v_margin IS NULL AND v_price > 0 THEN v_margin := round((v_sales - v_price) / v_price * 100, 0); END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.db_items (item_name, description, category_id, brand_id, unit_id, sku, hsn, custom_barcode, alert_qty, lot_number, expire_date,
                                 price, tax_id, tax_type, purchase_price, profit_margin, sales_price, final_price, discount_type, discount,
                                 item_image, created_date, created_by, status)
    VALUES (v_name, nullif(p ->> 'description', ''), v_catid, coalesce(v_brandid, 0), v_unitid, nullif(p ->> 'sku', ''), nullif(p ->> 'hsn', ''),
            nullif(p ->> 'custom_barcode', ''), v_alert, nullif(p ->> 'lot_number', ''), v_expire,
            v_price, v_taxid, v_taxtype, v_purchase, v_margin, v_sales, v_final, v_disctype, v_disc,
            nullif(p ->> 'item_image', ''), current_date, app_private.me_username(), 1)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.db_items SET
      item_name = v_name, description = nullif(p ->> 'description', ''), category_id = v_catid, brand_id = coalesce(v_brandid, 0), unit_id = v_unitid,
      sku = nullif(p ->> 'sku', ''), hsn = nullif(p ->> 'hsn', ''), custom_barcode = nullif(p ->> 'custom_barcode', ''), alert_qty = v_alert,
      lot_number = nullif(p ->> 'lot_number', ''), expire_date = v_expire, price = v_price, tax_id = v_taxid, tax_type = v_taxtype,
      purchase_price = v_purchase, profit_margin = v_margin, sales_price = v_sales, final_price = v_final, discount_type = v_disctype, discount = v_disc,
      item_image = CASE WHEN p ? 'item_image' THEN nullif(p ->> 'item_image', '') ELSE item_image END,
      status = coalesce(nullif(p ->> 'status', '')::integer, status)
    WHERE id = v_id;
  END IF;

  IF coalesce(p_new_stock, 0) <> 0 THEN
    INSERT INTO public.db_stockentry (entry_date, item_id, qty, note, status) VALUES (current_date, v_id, p_new_stock, nullif(btrim(coalesce(p_note, '')), ''), 1);
  END IF;
  PERFORM app_private.recompute_item_stock(v_id);
  RETURN v_id;
END
$$;

CREATE OR REPLACE FUNCTION public.delete_stock_entry(p_entry_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_item integer;
BEGIN
  IF NOT app_private.has_perm('items_edit') THEN RAISE EXCEPTION 'You do not have permission to edit items'; END IF;
  DELETE FROM public.db_stockentry WHERE id = p_entry_id RETURNING item_id INTO v_item;
  IF v_item IS NULL THEN RAISE EXCEPTION 'Stock entry not found'; END IF;
  PERFORM app_private.recompute_item_stock(v_item);
END
$$;

REVOKE ALL ON FUNCTION public.save_item(integer, jsonb, integer, text), public.delete_stock_entry(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_item(integer, jsonb, integer, text), public.delete_stock_entry(integer) TO authenticated;
REVOKE ALL ON FUNCTION app_private.recompute_item_stock(integer) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ file storage for item photos, company logo, signatures
-- (Supabase only: the storage schema does not exist on a plain Postgres.)
DO $storage$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('app-files', 'app-files', true, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp'])
    ON CONFLICT (id) DO UPDATE SET file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

    -- Who may add / replace / remove files, by folder. Files are served by their (unguessable) public address.
    EXECUTE $p$CREATE POLICY app_files_write ON storage.objects FOR INSERT TO authenticated WITH CHECK (
      bucket_id = 'app-files' AND (
        (name LIKE 'items/%'   AND (SELECT app_private.has_any_perm(ARRAY['items_add','items_edit'])))
     OR (name LIKE 'company/%' AND (SELECT app_private.has_any_perm(ARRAY['company_edit','site_edit'])))
     OR (name LIKE 'users/%'   AND (SELECT app_private.has_any_perm(ARRAY['users_add','users_edit'])))))$p$;
    EXECUTE $p$CREATE POLICY app_files_update ON storage.objects FOR UPDATE TO authenticated USING (
      bucket_id = 'app-files' AND (
        (name LIKE 'items/%'   AND (SELECT app_private.has_any_perm(ARRAY['items_add','items_edit'])))
     OR (name LIKE 'company/%' AND (SELECT app_private.has_any_perm(ARRAY['company_edit','site_edit'])))
     OR (name LIKE 'users/%'   AND (SELECT app_private.has_any_perm(ARRAY['users_add','users_edit'])))))$p$;
    EXECUTE $p$CREATE POLICY app_files_delete ON storage.objects FOR DELETE TO authenticated USING (
      bucket_id = 'app-files' AND (
        (name LIKE 'items/%'   AND (SELECT app_private.has_any_perm(ARRAY['items_edit','items_delete'])))
     OR (name LIKE 'company/%' AND (SELECT app_private.has_any_perm(ARRAY['company_edit','site_edit'])))
     OR (name LIKE 'users/%'   AND (SELECT app_private.has_any_perm(ARRAY['users_edit','users_delete'])))))$p$;
  END IF;
END
$storage$;

-- ------------------------------------------------------------------ rows the new app owns
-- Reloading the original data (migrate.js --reset) empties db_roles, so the Super Admin role is recreated here.
CREATE OR REPLACE FUNCTION app_private.seed_app_rows() RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.db_roles (role_name, description, status, is_super)
  SELECT 'Super Admin', 'Full access to everything. Only a Super Admin can assign or change this role.', 1, true
  WHERE NOT EXISTS (SELECT 1 FROM public.db_roles WHERE is_super)
$$;
REVOKE ALL ON FUNCTION app_private.seed_app_rows() FROM PUBLIC, anon, authenticated;
