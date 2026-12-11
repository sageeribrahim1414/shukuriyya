-- Phase 6: CSV import (items, customers, suppliers) and SMS.
--   * Imports check the WHOLE file first and list every problem by row number; nothing is saved unless the file is clean.
--   * SMS is sent from the database itself (pg_net), so the gateway password never reaches a browser.

-- ================================================================== SMS transport
-- pg_net sends the web request after the current transaction commits. If it is not available the app says so.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_net is not available here; SMS sending will report that it cannot send.';
END $$;

-- Queues one web request. Returns its id, or NULL when no transport exists.
CREATE OR REPLACE FUNCTION app_private.http_get_async(p_url text, p_params jsonb) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint;
BEGIN
  IF to_regprocedure('net.http_get(text,jsonb,jsonb,integer)') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT net.http_get(url := $1, params := $2, timeout_milliseconds := 15000)' INTO v_id USING p_url, p_params;
  RETURN v_id;
END
$$;

-- What happened to a queued request (the gateway's answer arrives a moment later).
CREATE OR REPLACE FUNCTION public.sms_result(p_request bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; n integer;
BEGIN
  IF NOT app_private.has_any_perm(ARRAY['send_sms', 'sales_add', 'sales_edit', 'pos', 'sales_return_add', 'sales_return_edit']) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF to_regclass('net._http_response') IS NULL THEN RETURN jsonb_build_object('done', false); END IF;
  EXECUTE 'SELECT status_code, error_msg FROM net._http_response WHERE id = $1' INTO r USING p_request;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('done', false); END IF;
  RETURN jsonb_build_object('done', true, 'ok', r.status_code BETWEEN 200 AND 299, 'status', r.status_code, 'error', r.error_msg);
END
$$;

-- Builds the gateway address from the saved settings (same rows as the original: web link, mobile and message
-- field names, and any extra fixed fields such as user name / password / sender) and queues it.
CREATE OR REPLACE FUNCTION app_private.sms_dispatch(p_mobile text, p_message text, p_context text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_mobile text := regexp_replace(coalesce(p_mobile, ''), '[\s\-()]', '', 'g');
  v_msg    text := btrim(coalesce(p_message, ''));
  v_url    text; v_mkey text; v_gkey text; v_params jsonb := '{}'; r record; v_host text; v_id bigint;
BEGIN
  IF coalesce((SELECT sms_status FROM public.db_company ORDER BY id LIMIT 1), 0) <> 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SMS is switched off. Turn it on under SMS > SMS API.');
  END IF;
  IF v_mobile !~ '^\+?[0-9]{6,15}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'That mobile number does not look right.'); END IF;
  IF v_msg = '' OR length(v_msg) > 1000 THEN RETURN jsonb_build_object('ok', false, 'error', 'The message must be 1 to 1000 characters.'); END IF;

  FOR r IN SELECT info, "key", key_value FROM public.db_smsapi ORDER BY id LOOP
    IF coalesce(r."key", '') = '' THEN CONTINUE; END IF;
    IF r."key" = 'weblink' OR r.info = 'url' THEN v_url := btrim(coalesce(r.key_value, ''));
    ELSIF r.info = 'mobile' THEN v_mkey := r."key"; v_params := v_params || jsonb_build_object(r."key", v_mobile);
    ELSIF r.info = 'message' THEN v_gkey := r."key"; v_params := v_params || jsonb_build_object(r."key", v_msg);
    ELSE v_params := v_params || jsonb_build_object(r."key", coalesce(r.key_value, ''));
    END IF;
  END LOOP;
  IF coalesce(v_url, '') = '' OR v_mkey IS NULL OR v_gkey IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'The SMS gateway is not set up yet (web link, mobile field and message field are needed).');
  END IF;
  IF v_url !~* '^https?://[^/\s]+' THEN RETURN jsonb_build_object('ok', false, 'error', 'The SMS web link must start with http:// or https://'); END IF;
  v_host := lower(substring(v_url from '^https?://([^/:?#\s]+)'));
  IF v_host IN ('localhost', '0.0.0.0', '::1') OR v_host ~ '^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.)' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'The SMS web link must be a public address.');
  END IF;
  v_params := v_params || jsonb_build_object('unicode', '1');

  v_id := app_private.http_get_async(v_url, v_params);
  IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'This database cannot send SMS (the web-request extension is not enabled).'); END IF;

  PERFORM app_private.audit_write('created', 'SMS', NULL, v_id::text, v_mobile, 'Sent SMS to ' || v_mobile,
                                  jsonb_build_object('message', left(v_msg, 200), 'reason', coalesce(p_context, 'Typed message')));
  RETURN jsonb_build_object('ok', true, 'request', v_id);
END
$$;

-- A typed message (SMS > Send SMS).
CREATE OR REPLACE FUNCTION public.send_sms(p_mobile text, p_message text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app_private.has_perm('send_sms') THEN RAISE EXCEPTION 'You do not have permission to send SMS'; END IF;
  RETURN app_private.sms_dispatch(p_mobile, p_message, NULL);
END
$$;

-- "Thank you" message for a sale or a sales return, written from the saved template (id 1 = sale, 2 = sales return).
CREATE OR REPLACE FUNCTION public.send_document_sms(p_kind text, p_id integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tpl text; d record; co record; v_sym text; v_df text; v_msg text;
  money text; dt text;
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_kind NOT IN ('sale', 'sales_return') THEN RAISE EXCEPTION 'Unknown document type'; END IF;
  IF p_kind = 'sale' AND NOT app_private.has_any_perm(ARRAY['pos', 'sales_add', 'sales_edit']) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_kind = 'sales_return' AND NOT app_private.has_any_perm(ARRAY['sales_return_add', 'sales_return_edit']) THEN RAISE EXCEPTION 'Not allowed'; END IF;

  SELECT content INTO v_tpl FROM public.db_smstemplates WHERE id = CASE WHEN p_kind = 'sale' THEN 1 ELSE 2 END AND status = 1;
  IF coalesce(btrim(v_tpl), '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'The SMS template for this is switched off or empty.'); END IF;

  IF p_kind = 'sale' THEN
    SELECT s.created_by, s.customer_id, c.customer_name, c.mobile, c.sales_due, s.sales_code AS code, s.sales_date AS dte, s.grand_total, s.paid_amount INTO d
      FROM public.db_sales s JOIN public.db_customers c ON c.id = s.customer_id WHERE s.id = p_id;
    IF FOUND AND NOT app_private.may_touch(d.created_by, 'view_all_users_sales_invoices') THEN RAISE EXCEPTION 'You can only message about your own invoices'; END IF;
  ELSE
    SELECT s.created_by, s.customer_id, c.customer_name, c.mobile, c.sales_due, s.return_code AS code, s.return_date AS dte, s.grand_total, s.paid_amount INTO d
      FROM public.db_salesreturn s JOIN public.db_customers c ON c.id = s.customer_id WHERE s.id = p_id;
    IF FOUND AND NOT app_private.may_touch(d.created_by, 'view_all_users_sales_return_invoices') THEN RAISE EXCEPTION 'You can only message about your own returns'; END IF;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;
  IF d.customer_id = 1 OR coalesce(btrim(d.mobile), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This customer has no mobile number, so no SMS was sent.');
  END IF;

  SELECT * INTO co FROM public.db_company ORDER BY id LIMIT 1;
  SELECT cu.currency, ss.date_format INTO v_sym, v_df FROM public.db_sitesettings ss LEFT JOIN public.db_currency cu ON cu.id = ss.currency_id ORDER BY ss.id LIMIT 1;
  money := coalesce(v_sym, '');
  dt := to_char(d.dte, CASE v_df WHEN 'mm/dd/yyyy' THEN 'MM/DD/YYYY' WHEN 'dd/mm/yyyy' THEN 'DD/MM/YYYY' ELSE 'DD-MM-YYYY' END);

  v_msg := v_tpl;
  v_msg := replace(v_msg, '{{customer_name}}', coalesce(d.customer_name, ''));
  v_msg := replace(v_msg, '{{sales_id}}', coalesce(d.code, ''));
  v_msg := replace(v_msg, '{{return_id}}', coalesce(d.code, ''));
  v_msg := replace(v_msg, '{{sales_date}}', dt);
  v_msg := replace(v_msg, '{{return_date}}', dt);
  v_msg := replace(v_msg, '{{sales_amount}}', btrim(money || ' ' || to_char(coalesce(d.grand_total, 0), 'FM999,999,999,990.00')));
  v_msg := replace(v_msg, '{{return_amount}}', btrim(money || ' ' || to_char(coalesce(d.grand_total, 0), 'FM999,999,999,990.00')));
  v_msg := replace(v_msg, '{{paid_amt}}', btrim(money || ' ' || to_char(coalesce(d.paid_amount, 0), 'FM999,999,999,990.00')));
  v_msg := replace(v_msg, '{{invoice_due_amt}}', btrim(money || ' ' || to_char(coalesce(d.grand_total, 0) - coalesce(d.paid_amount, 0), 'FM999,999,999,990.00')));
  v_msg := replace(v_msg, '{{cust_tot_due_amt}}', btrim(money || ' ' || to_char(coalesce(d.sales_due, 0), 'FM999,999,999,990.00')));
  v_msg := replace(v_msg, '{{company_name}}', coalesce(co.company_name, ''));
  v_msg := replace(v_msg, '{{company_mobile}}', coalesce(co.mobile, ''));
  v_msg := replace(v_msg, '{{company_address}}', coalesce(co.address, ''));
  v_msg := replace(v_msg, '{{company_website}}', coalesce(co.company_website, ''));
  v_msg := replace(v_msg, '{{company_email}}', coalesce(co.email, ''));

  RETURN app_private.sms_dispatch(d.mobile, v_msg, CASE WHEN p_kind = 'sale' THEN 'Sale ' ELSE 'Sales return ' END || d.code);
END
$$;

-- Saves the gateway settings (the table itself is not writable from the app, as it holds the password).
CREATE OR REPLACE FUNCTION public.save_sms_api(p_enabled boolean, p_rows jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r jsonb; n integer := 0;
BEGIN
  IF NOT app_private.has_perm('sms_api_edit') THEN RAISE EXCEPTION 'You do not have permission to change the SMS settings'; END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 30 THEN RAISE EXCEPTION 'Too many settings rows'; END IF;
  DELETE FROM public.db_smsapi;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    IF coalesce(btrim(r ->> 'key'), '') = '' THEN CONTINUE; END IF;
    IF coalesce(r ->> 'info', '') NOT IN ('', 'url', 'mobile', 'message') THEN RAISE EXCEPTION 'Unknown kind of setting'; END IF;
    IF length(r ->> 'key') > 100 OR length(coalesce(r ->> 'key_value', '')) > 600 THEN RAISE EXCEPTION 'A setting is too long'; END IF;
    INSERT INTO public.db_smsapi (info, "key", key_value) VALUES (nullif(r ->> 'info', ''), btrim(r ->> 'key'), r ->> 'key_value');
    n := n + 1;
  END LOOP;
  UPDATE public.db_company SET sms_status = CASE WHEN p_enabled THEN 1 ELSE 0 END;
  PERFORM app_private.audit_write('updated', 'SMS API', 'db_smsapi', NULL, NULL, CASE WHEN p_enabled THEN 'Saved SMS settings (SMS on)' ELSE 'Saved SMS settings (SMS off)' END, jsonb_build_object('rows', n, 'enabled', p_enabled));
END
$$;

-- ================================================================== CSV import: contacts
CREATE OR REPLACE FUNCTION public.import_contacts(p_kind text, p_rows jsonb, p_check_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cust boolean := (p_kind = 'customer');
  r jsonb; v_row text; v_name text; v_mobile text; v_email text; v_ob text;
  errs jsonb := '[]'; nerr integer := 0;
  seen_mobile text[] := '{}'; seen_name text[] := '{}';
  v_imported integer := 0; v_skipped integer := 0; v_new_country integer := 0; v_new_state integer := 0;
  v_country text; v_state text; v_cid integer; v_sid integer; v_before integer;
  v_today date; v_clock text; v_by text;
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_kind NOT IN ('customer', 'supplier') THEN RAISE EXCEPTION 'Unknown kind of contact'; END IF;
  IF NOT app_private.has_perm(CASE WHEN v_cust THEN 'import_customers' ELSE 'import_suppliers' END) THEN RAISE EXCEPTION 'You do not have permission to import'; END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION 'The file has no rows'; END IF;
  IF jsonb_array_length(p_rows) > 2000 THEN RAISE EXCEPTION 'Please import at most 2000 rows at a time'; END IF;

  -- ---- 1) check everything, save nothing
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_row := coalesce(r ->> '_row', '?');
    v_name := btrim(coalesce(r ->> 'name', ''));
    IF v_name = '' THEN v_skipped := v_skipped + 1; CONTINUE; END IF;
    v_mobile := nullif(btrim(coalesce(r ->> 'mobile', '')), '');
    v_email := nullif(btrim(coalesce(r ->> 'email', '')), '');
    v_ob := nullif(btrim(coalesce(r ->> 'opening_balance', '')), '');

    IF length(v_name) > 50 THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Name is longer than 50 characters')); END IF; END IF;
    IF v_mobile IS NOT NULL THEN
      IF length(v_mobile) > 15 THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Mobile number "' || v_mobile || '" is longer than 15 characters')); END IF;
      ELSIF v_mobile = ANY (seen_mobile) THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Mobile number ' || v_mobile || ' appears more than once in the file')); END IF;
      ELSIF EXISTS (SELECT 1 FROM public.db_customers WHERE mobile = v_mobile AND v_cust) OR EXISTS (SELECT 1 FROM public.db_suppliers WHERE mobile = v_mobile AND NOT v_cust) THEN
        nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Mobile number ' || v_mobile || ' already exists')); END IF;
      END IF;
      seen_mobile := seen_mobile || v_mobile;
    END IF;
    IF NOT v_cust THEN
      IF lower(v_name) = ANY (seen_name) OR EXISTS (SELECT 1 FROM public.db_suppliers WHERE lower(supplier_name) = lower(v_name)) THEN
        nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Supplier "' || v_name || '" already exists')); END IF;
      END IF;
      seen_name := seen_name || lower(v_name);
    END IF;
    IF v_email IS NOT NULL AND (v_email !~ '^\S+@\S+\.\S+$' OR length(v_email) > 50) THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Email "' || v_email || '" does not look right')); END IF; END IF;
    IF v_ob IS NOT NULL AND v_ob !~ '^-?[0-9]+(\.[0-9]+)?$' THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Opening balance "' || v_ob || '" is not a number')); END IF; END IF;
    IF length(coalesce(r ->> 'phone', '')) > 15 OR length(coalesce(r ->> 'postcode', '')) > 10 OR length(coalesce(r ->> 'city', '')) > 50 OR length(coalesce(r ->> 'address', '')) > 250
       OR length(coalesce(r ->> 'gstin', '')) > 100 OR length(coalesce(r ->> 'tax_number', '')) > 50 THEN
      nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Phone, postcode, city, address or tax number is too long')); END IF;
    END IF;
  END LOOP;

  IF nerr > 0 THEN RETURN jsonb_build_object('ok', false, 'errors', errs, 'error_count', nerr); END IF;
  IF p_check_only THEN RETURN jsonb_build_object('ok', true, 'count', jsonb_array_length(p_rows) - v_skipped, 'skipped', v_skipped); END IF;

  -- ---- 2) save (all or nothing: any failure rolls the whole import back)
  v_today := app_private.site_today(); v_clock := app_private.site_clock_text(); v_by := app_private.me_username();
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_name := btrim(coalesce(r ->> 'name', ''));
    IF v_name = '' THEN CONTINUE; END IF;
    v_country := nullif(btrim(coalesce(r ->> 'country', '')), '');
    v_state := nullif(btrim(coalesce(r ->> 'state', '')), '');
    v_cid := NULL; v_sid := NULL;
    IF v_country IS NOT NULL THEN
      SELECT id INTO v_cid FROM public.db_country WHERE upper(country) = upper(v_country) ORDER BY id LIMIT 1;
      IF v_cid IS NULL THEN INSERT INTO public.db_country (country, status) VALUES (left(v_country, 150), 1) RETURNING id INTO v_cid; v_new_country := v_new_country + 1; END IF;
    END IF;
    IF v_state IS NOT NULL THEN
      SELECT id INTO v_sid FROM public.db_states WHERE upper(state) = upper(v_state) AND country_id IS NOT DISTINCT FROM v_cid ORDER BY id LIMIT 1;
      IF v_sid IS NULL THEN INSERT INTO public.db_states (state, country, country_id, status) VALUES (v_state, left(coalesce(v_country, ''), 15), v_cid, 1) RETURNING id INTO v_sid; v_new_state := v_new_state + 1; END IF;
    END IF;

    IF v_cust THEN
      INSERT INTO public.db_customers (customer_name, mobile, email, phone, gstin, tax_number, country_id, state_id, city, postcode, address, opening_balance, status, created_date, created_time, created_by)
      VALUES (v_name, nullif(btrim(coalesce(r ->> 'mobile', '')), ''), nullif(btrim(coalesce(r ->> 'email', '')), ''), nullif(btrim(coalesce(r ->> 'phone', '')), ''),
              nullif(btrim(coalesce(r ->> 'gstin', '')), ''), nullif(btrim(coalesce(r ->> 'tax_number', '')), ''), v_cid::text, v_sid::text,
              nullif(btrim(coalesce(r ->> 'city', '')), ''), nullif(btrim(coalesce(r ->> 'postcode', '')), ''), nullif(btrim(coalesce(r ->> 'address', '')), ''),
              coalesce(nullif(btrim(coalesce(r ->> 'opening_balance', '')), '')::numeric, 0), 1, v_today, v_clock, v_by);
    ELSE
      INSERT INTO public.db_suppliers (supplier_name, mobile, email, phone, gstin, tax_number, country_id, state_id, city, postcode, address, opening_balance, status, created_date, created_time, created_by)
      VALUES (v_name, nullif(btrim(coalesce(r ->> 'mobile', '')), ''), nullif(btrim(coalesce(r ->> 'email', '')), ''), nullif(btrim(coalesce(r ->> 'phone', '')), ''),
              nullif(btrim(coalesce(r ->> 'gstin', '')), ''), nullif(btrim(coalesce(r ->> 'tax_number', '')), ''), v_cid, v_sid,
              nullif(btrim(coalesce(r ->> 'city', '')), ''), nullif(btrim(coalesce(r ->> 'postcode', '')), ''), nullif(btrim(coalesce(r ->> 'address', '')), ''),
              coalesce(nullif(btrim(coalesce(r ->> 'opening_balance', '')), '')::numeric, 0), 1, v_today, v_clock, v_by);
    END IF;
    v_imported := v_imported + 1;
  END LOOP;

  PERFORM app_private.audit_write('created', 'Import', NULL, NULL, NULL, 'Imported ' || v_imported || CASE WHEN v_cust THEN ' customers' ELSE ' suppliers' END || ' from a CSV file',
                                  jsonb_build_object('imported', v_imported, 'skipped_empty', v_skipped, 'new_countries', v_new_country, 'new_states', v_new_state));
  RETURN jsonb_build_object('ok', true, 'imported', v_imported, 'skipped', v_skipped, 'new_countries', v_new_country, 'new_states', v_new_state);
END
$$;

-- ================================================================== CSV import: items
CREATE OR REPLACE FUNCTION public.import_items(p_rows jsonb, p_check_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r jsonb; v_row text; v_name text; errs jsonb := '[]'; nerr integer := 0;
  seen_bc text[] := '{}'; seen_tax text[] := '{}'; v_bc text; v_tax text; v_rate text; v_tt text; v_dt text; v_n text; k text;
  v_imported integer := 0; v_skipped integer := 0; v_cat integer; v_unit integer; v_brand integer; v_taxid integer;
  c_cat integer := 0; c_unit integer := 0; c_brand integer := 0; c_tax integer := 0;
  v_stock integer; v_payload jsonb; v_new_tax boolean;
BEGIN
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT app_private.has_perm('import_items') THEN RAISE EXCEPTION 'You do not have permission to import items'; END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION 'The file has no rows'; END IF;
  IF jsonb_array_length(p_rows) > 2000 THEN RAISE EXCEPTION 'Please import at most 2000 rows at a time'; END IF;

  -- ---- 1) check everything, save nothing
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_row := coalesce(r ->> '_row', '?');
    v_name := btrim(coalesce(r ->> 'name', ''));
    IF v_name = '' THEN v_skipped := v_skipped + 1; CONTINUE; END IF;
    IF length(v_name) > 100 THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Item name is longer than 100 characters')); END IF; END IF;

    FOREACH k IN ARRAY ARRAY['price', 'sales_price', 'discount', 'tax_rate'] LOOP
      v_n := nullif(btrim(coalesce(r ->> k, '')), '');
      IF v_n IS NOT NULL AND v_n !~ '^[0-9]+(\.[0-9]+)?$' THEN
        nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', CASE k WHEN 'price' THEN 'Purchase price' WHEN 'sales_price' THEN 'Sales price' WHEN 'discount' THEN 'Discount' ELSE 'Tax value' END || ' "' || v_n || '" must be a number, 0 or more')); END IF;
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['alert_qty', 'stock'] LOOP
      v_n := nullif(btrim(coalesce(r ->> k, '')), '');
      IF v_n IS NOT NULL AND v_n !~ '^[0-9]{1,9}$' THEN
        nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', CASE k WHEN 'alert_qty' THEN 'Alert quantity' ELSE 'Opening stock' END || ' "' || v_n || '" must be a whole number, 0 or more')); END IF;
      END IF;
    END LOOP;
    v_tt := nullif(btrim(coalesce(r ->> 'tax_type', '')), '');
    IF v_tt IS NOT NULL AND lower(v_tt) NOT IN ('inclusive', 'exclusive') THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Tax type "' || v_tt || '" must be Inclusive or Exclusive')); END IF; END IF;
    v_dt := nullif(btrim(coalesce(r ->> 'discount_type', '')), '');
    IF v_dt IS NOT NULL AND lower(v_dt) NOT IN ('percentage', 'fixed') THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Discount type "' || v_dt || '" must be Percentage or Fixed')); END IF; END IF;
    IF lower(coalesce(v_dt, 'percentage')) = 'percentage' AND coalesce(nullif(btrim(coalesce(r ->> 'discount', '')), ''), '0') ~ '^[0-9]+(\.[0-9]+)?$'
       AND coalesce(nullif(btrim(coalesce(r ->> 'discount', '')), ''), '0')::numeric > 100 THEN
      nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'A percentage discount cannot be more than 100')); END IF;
    END IF;
    IF nullif(btrim(coalesce(r ->> 'expire_date', '')), '') IS NOT NULL THEN
      BEGIN PERFORM (r ->> 'expire_date')::date;
      EXCEPTION WHEN OTHERS THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Expire date "' || (r ->> 'expire_date') || '" is not a date (use dd-mm-yyyy)')); END IF;
      END;
    END IF;
    IF length(coalesce(r ->> 'category', '')) > 50 OR length(coalesce(r ->> 'unit', '')) > 50 OR length(coalesce(r ->> 'brand', '')) > 100 OR length(coalesce(r ->> 'tax_name', '')) > 50 OR length(coalesce(r ->> 'sku', '')) > 50 THEN
      nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Category, unit, brand, tax name or SKU is too long')); END IF;
    END IF;
    v_tax := nullif(btrim(coalesce(r ->> 'tax_name', '')), '');
    v_rate := nullif(btrim(coalesce(r ->> 'tax_rate', '')), '');
    IF v_tax IS NOT NULL AND v_rate IS NULL AND NOT (upper(v_tax) = ANY (seen_tax)) AND NOT EXISTS (SELECT 1 FROM public.db_tax WHERE upper(tax_name) = upper(v_tax)) THEN
      nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Tax "' || v_tax || '" is new, so its Tax Value (%) is needed')); END IF;
    END IF;
    IF v_tax IS NOT NULL AND v_rate IS NOT NULL THEN seen_tax := seen_tax || upper(v_tax); END IF;
    IF v_rate IS NOT NULL AND v_rate ~ '^[0-9]+(\.[0-9]+)?$' AND v_rate::numeric > 100 THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Tax value cannot be more than 100')); END IF; END IF;

    v_bc := nullif(btrim(coalesce(r ->> 'barcode', '')), '');
    IF v_bc IS NOT NULL THEN
      IF length(v_bc) > 100 THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Barcode is longer than 100 characters')); END IF;
      ELSIF v_bc = ANY (seen_bc) THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Barcode ' || v_bc || ' appears more than once in the file')); END IF;
      ELSIF EXISTS (SELECT 1 FROM public.db_items WHERE custom_barcode = v_bc) THEN nerr := nerr + 1; IF nerr <= 50 THEN errs := errs || jsonb_build_array(jsonb_build_object('row', v_row, 'message', 'Barcode ' || v_bc || ' is already used by another item')); END IF;
      END IF;
      seen_bc := seen_bc || v_bc;
    END IF;
  END LOOP;

  IF nerr > 0 THEN RETURN jsonb_build_object('ok', false, 'errors', errs, 'error_count', nerr); END IF;
  IF p_check_only THEN RETURN jsonb_build_object('ok', true, 'count', jsonb_array_length(p_rows) - v_skipped, 'skipped', v_skipped); END IF;

  -- ---- 2) save (all or nothing)
  PERFORM set_config('app.import_items', 'on', true);   -- lets save_item accept people who may import but not add items by hand
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_name := btrim(coalesce(r ->> 'name', ''));
    IF v_name = '' THEN CONTINUE; END IF;
    v_cat := NULL; v_unit := NULL; v_brand := NULL; v_taxid := NULL;

    v_n := nullif(btrim(coalesce(r ->> 'category', '')), '');
    IF v_n IS NOT NULL THEN
      SELECT id INTO v_cat FROM public.db_category WHERE upper(category_name) = upper(v_n) ORDER BY id LIMIT 1;
      IF v_cat IS NULL THEN INSERT INTO public.db_category (category_name, description, status) VALUES (v_n, '', 1) RETURNING id INTO v_cat; c_cat := c_cat + 1; END IF;
    END IF;
    v_n := nullif(btrim(coalesce(r ->> 'unit', '')), '');
    IF v_n IS NOT NULL THEN
      SELECT id INTO v_unit FROM public.db_units WHERE upper(unit_name) = upper(v_n) ORDER BY id LIMIT 1;
      IF v_unit IS NULL THEN INSERT INTO public.db_units (unit_name, description, status) VALUES (v_n, '', 1) RETURNING id INTO v_unit; c_unit := c_unit + 1; END IF;
    END IF;
    v_n := nullif(btrim(coalesce(r ->> 'brand', '')), '');
    IF v_n IS NOT NULL THEN
      SELECT id INTO v_brand FROM public.db_brands WHERE upper(brand_name) = upper(v_n) ORDER BY id LIMIT 1;
      IF v_brand IS NULL THEN INSERT INTO public.db_brands (brand_name, description, status) VALUES (v_n, '', 1) RETURNING id INTO v_brand; c_brand := c_brand + 1; END IF;
    END IF;
    v_n := nullif(btrim(coalesce(r ->> 'tax_name', '')), '');
    IF v_n IS NOT NULL THEN
      SELECT id INTO v_taxid FROM public.db_tax WHERE upper(tax_name) = upper(v_n) ORDER BY id LIMIT 1;
      IF v_taxid IS NULL THEN INSERT INTO public.db_tax (tax_name, tax, status) VALUES (v_n, (r ->> 'tax_rate')::numeric, 1) RETURNING id INTO v_taxid; c_tax := c_tax + 1; END IF;
    END IF;

    v_payload := jsonb_strip_nulls(jsonb_build_object(
      'item_name', v_name, 'category_id', v_cat, 'unit_id', v_unit, 'brand_id', v_brand, 'tax_id', v_taxid,
      'sku', nullif(btrim(coalesce(r ->> 'sku', '')), ''), 'hsn', nullif(btrim(coalesce(r ->> 'hsn', '')), ''),
      'alert_qty', nullif(btrim(coalesce(r ->> 'alert_qty', '')), ''), 'expire_date', nullif(btrim(coalesce(r ->> 'expire_date', '')), ''),
      'price', coalesce(nullif(btrim(coalesce(r ->> 'price', '')), ''), '0'), 'sales_price', coalesce(nullif(btrim(coalesce(r ->> 'sales_price', '')), ''), nullif(btrim(coalesce(r ->> 'price', '')), ''), '0'),
      'tax_type', CASE WHEN lower(coalesce(r ->> 'tax_type', '')) = 'inclusive' THEN 'Inclusive' ELSE 'Exclusive' END,
      'discount_type', CASE WHEN lower(coalesce(r ->> 'discount_type', '')) = 'fixed' THEN 'Fixed' ELSE 'Percentage' END,
      'discount', coalesce(nullif(btrim(coalesce(r ->> 'discount', '')), ''), '0'),
      'custom_barcode', nullif(btrim(coalesce(r ->> 'barcode', '')), '')));
    v_stock := coalesce(nullif(btrim(coalesce(r ->> 'stock', '')), '')::integer, 0);
    PERFORM public.save_item(NULL, v_payload, v_stock, 'Opening stock (CSV import)');
    v_imported := v_imported + 1;
  END LOOP;
  PERFORM set_config('app.import_items', 'off', true);

  PERFORM app_private.audit_write('created', 'Import', NULL, NULL, NULL, 'Imported ' || v_imported || ' items from a CSV file',
                                  jsonb_build_object('imported', v_imported, 'skipped_empty', v_skipped, 'new_categories', c_cat, 'new_units', c_unit, 'new_brands', c_brand, 'new_taxes', c_tax));
  RETURN jsonb_build_object('ok', true, 'imported', v_imported, 'skipped', v_skipped, 'new_categories', c_cat, 'new_units', c_unit, 'new_brands', c_brand, 'new_taxes', c_tax);
END
$$;

-- ================================================================== save_item: same rules, plus the import switch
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
    IF NOT (app_private.has_perm('items_add') OR coalesce(current_setting('app.import_items', true), '') = 'on') THEN RAISE EXCEPTION 'You do not have permission to add items'; END IF;
  ELSE
    IF NOT app_private.has_perm('items_edit') THEN RAISE EXCEPTION 'You do not have permission to edit items'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.db_items WHERE id = v_id) THEN RAISE EXCEPTION 'Item not found'; END IF;
  END IF;
  IF coalesce(p_new_stock, 0) <> 0 AND NOT (app_private.has_any_perm(ARRAY['items_add', 'items_edit']) OR coalesce(current_setting('app.import_items', true), '') = 'on') THEN RAISE EXCEPTION 'Not allowed'; END IF;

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

-- ================================================================== who may call what
REVOKE ALL ON FUNCTION public.sms_result(bigint), public.send_sms(text, text), public.send_document_sms(text, integer), public.save_sms_api(boolean, jsonb),
  public.import_contacts(text, jsonb, boolean), public.import_items(jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sms_result(bigint), public.send_sms(text, text), public.send_document_sms(text, integer), public.save_sms_api(boolean, jsonb),
  public.import_contacts(text, jsonb, boolean), public.import_items(jsonb, boolean) TO authenticated;
REVOKE ALL ON FUNCTION app_private.http_get_async(text, jsonb), app_private.sms_dispatch(text, text, text) FROM PUBLIC, anon, authenticated;
