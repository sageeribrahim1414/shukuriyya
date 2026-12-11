-- Busy shop: every action that changes stock or balances now takes one shared turn (a transaction-scoped lock).
-- Before, two people saving sales of the same item at the same instant could overwrite each other's stock figure or
-- deadlock. Now they queue for a few milliseconds and every figure stays exact.

CREATE OR REPLACE FUNCTION public.save_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id integer := nullif(p ->> 'id', '')::integer;
  v_pos boolean := coalesce(p ->> 'mode', 'sale') = 'pos';
  v_status text := coalesce(nullif(p ->> 'sales_status', ''), 'Final');
  v_date date := coalesce(nullif(p ->> 'sales_date', '')::date, app_private.site_today());
  v_cust integer := nullif(p ->> 'customer_id', '')::integer;
  v_oc numeric := nullif(p ->> 'other_charges_input', '')::numeric;
  v_octax integer := nullif(p ->> 'other_charges_tax_id', '')::integer;
  v_din numeric := nullif(p ->> 'discount_to_all_input', '')::numeric;
  v_dtype text := coalesce(nullif(p ->> 'discount_to_all_type', ''), 'in_percentage');
  v_sub numeric; v_tot record; v_prev jsonb := '{}'::jsonb; v_old record; v_oldcust integer; v_items integer[]; v_hold integer := nullif(p ->> 'hold_id', '')::integer;
  v_paid numeric; v_change numeric; v_code text; v_lines jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF v_id IS NULL THEN
    IF NOT app_private.has_perm(CASE WHEN v_pos THEN 'pos' ELSE 'sales_add' END) THEN RAISE EXCEPTION 'You do not have permission to create sales'; END IF;
  ELSE
    IF NOT app_private.has_perm('sales_edit') THEN RAISE EXCEPTION 'You do not have permission to edit sales'; END IF;
    SELECT * INTO v_old FROM public.db_sales WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Sale not found'; END IF;
    IF NOT app_private.may_touch(v_old.created_by, 'view_all_users_sales_invoices') THEN RAISE EXCEPTION 'You can only change your own invoices'; END IF;
    v_oldcust := v_old.customer_id; v_pos := coalesce(v_old.pos, 0) = 1;
  END IF;
  IF v_status NOT IN ('Final', 'Quotation') THEN RAISE EXCEPTION 'Sale status must be Final or Quotation'; END IF;
  IF v_cust IS NULL OR NOT EXISTS (SELECT 1 FROM public.db_customers WHERE id = v_cust) THEN RAISE EXCEPTION 'Choose a customer'; END IF;
  IF v_id IS NULL AND EXISTS (SELECT 1 FROM public.db_customers WHERE id = v_cust AND status = 0) THEN RAISE EXCEPTION 'That customer is inactive'; END IF;
  IF v_status = 'Quotation' AND jsonb_typeof(p -> 'payments') = 'array' AND jsonb_array_length(p -> 'payments') > 0 AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'payments') x WHERE coalesce(nullif(x ->> 'amount', '')::numeric, 0) > 0) THEN
    RAISE EXCEPTION 'A quotation cannot take payments';
  END IF;

  IF v_id IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(item_id::text, purchase_price), '{}'::jsonb) INTO v_prev FROM public.db_salesitems WHERE sales_id = v_id;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_salesitems WHERE sales_id = v_id);
  END IF;

  -- calculate everything from the lines
  v_lines := (SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM app_private.calc_lines(p -> 'items', v_prev) c);
  SELECT coalesce(sum(l.total_cost), 0) INTO v_sub FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;
  SELECT * INTO v_tot FROM app_private.calc_totals(v_sub, v_oc, v_octax, v_din, v_dtype);
  v_items := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(v_items, '{}') || ARRAY(SELECT l.item_id FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l)) x);

  IF v_id IS NULL THEN
    INSERT INTO public.db_sales (reference_no, sales_date, sales_status, customer_id, other_charges_input, other_charges_tax_id, other_charges_amt,
                                 discount_to_all_input, discount_to_all_type, tot_discount_to_all_amt, subtotal, round_off, grand_total, sales_note,
                                 created_date, created_time, created_by, pos, status)
    VALUES (nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), v_date, v_status, v_cust, nullif(v_oc, 0), CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, nullif(v_tot.other_charges_amt, 0),
            nullif(v_din, 0), v_dtype, nullif(v_tot.discount_amt, 0), v_sub, nullif(v_tot.round_off, 0), v_tot.grand_total, nullif(btrim(coalesce(p ->> 'sales_note', '')), ''),
            app_private.site_today(), app_private.site_clock_text(), app_private.me_username(), CASE WHEN v_pos THEN 1 ELSE 0 END, 1)
    RETURNING id, sales_code INTO v_id, v_code;
  ELSE
    UPDATE public.db_sales SET reference_no = nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), sales_date = v_date, sales_status = v_status, customer_id = v_cust,
           other_charges_input = nullif(v_oc, 0), other_charges_tax_id = CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, other_charges_amt = nullif(v_tot.other_charges_amt, 0),
           discount_to_all_input = nullif(v_din, 0), discount_to_all_type = v_dtype, tot_discount_to_all_amt = nullif(v_tot.discount_amt, 0),
           subtotal = v_sub, round_off = nullif(v_tot.round_off, 0), grand_total = v_tot.grand_total, sales_note = nullif(btrim(coalesce(p ->> 'sales_note', '')), '')
     WHERE id = v_id RETURNING sales_code INTO v_code;
    DELETE FROM public.db_salesitems WHERE sales_id = v_id;
    IF p ? 'payments' THEN DELETE FROM public.db_salespayments WHERE sales_id = v_id; END IF;   -- POS edit replaces payments
  END IF;

  INSERT INTO public.db_salesitems (sales_id, sales_status, item_id, description, sales_qty, price_per_unit, tax_type, tax_id, tax_amt, discount_type, discount_input,
                                    discount_amt, unit_total_cost, total_cost, purchase_price, status)
  SELECT v_id, v_status, l.item_id, l.description, l.qty, l.price, l.tax_type, l.tax_id, nullif(l.tax_amt, 0), l.disc_type, nullif(l.disc_input, 0),
         nullif(l.disc_amt, 0), l.unit_total_cost, l.total_cost, l.purchase_price, 1 FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;

  IF p ? 'payments' OR (p ->> 'id') IS NULL THEN PERFORM app_private.apply_sale_payments(v_id, v_tot.grand_total, v_date, p -> 'payments'); END IF;

  PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
  PERFORM app_private.recompute_sale(v_id);
  IF v_oldcust IS NOT NULL AND v_oldcust <> v_cust THEN PERFORM app_private.recompute_customer(v_oldcust); END IF;
  IF v_hold IS NOT NULL THEN DELETE FROM public.db_hold WHERE id = v_hold; END IF;

  SELECT paid_amount INTO v_paid FROM public.db_sales WHERE id = v_id;
  SELECT coalesce(sum(change_return), 0) INTO v_change FROM public.db_salespayments WHERE sales_id = v_id;
  RETURN jsonb_build_object('id', v_id, 'code', v_code, 'grand_total', v_tot.grand_total, 'paid_amount', v_paid, 'change_return', v_change);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_sales(p_ids integer[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_items integer[]; v_n integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_delete') THEN RAISE EXCEPTION 'You do not have permission to delete sales'; END IF;
  FOR s IN SELECT * FROM public.db_sales WHERE id = ANY (p_ids) ORDER BY id LOOP
    IF NOT app_private.may_touch(s.created_by, 'view_all_users_sales_invoices') THEN RAISE EXCEPTION 'You can only delete your own invoices (%)', s.sales_code; END IF;
    IF EXISTS (SELECT 1 FROM public.db_salesreturn WHERE sales_id = s.id) THEN
      RAISE EXCEPTION 'Invoice % has returns. Delete the returns first.', s.sales_code;
    END IF;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_salesitems WHERE sales_id = s.id);
    DELETE FROM public.db_salespayments WHERE sales_id = s.id;
    DELETE FROM public.db_salesitems WHERE sales_id = s.id;
    DELETE FROM public.db_sales WHERE id = s.id;
    PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
    PERFORM app_private.recompute_customer(s.customer_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;

CREATE OR REPLACE FUNCTION public.add_sale_payment(p_sale integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_due numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add payments'; END IF;
  SELECT * INTO s FROM public.db_sales WHERE id = p_sale FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sale not found'; END IF;
  IF NOT app_private.may_touch(s.created_by, 'view_all_users_sales_invoices') THEN RAISE EXCEPTION 'You can only add payments to your own invoices'; END IF;
  IF s.sales_status <> 'Final' THEN RAISE EXCEPTION 'Only a final sale can take payments'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = btrim(coalesce(p_type, '')) AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  v_due := coalesce(s.grand_total, 0) - coalesce(s.paid_amount, 0);
  IF p_amount > v_due THEN RAISE EXCEPTION 'The payment (%) is more than the amount due (%)', p_amount, v_due; END IF;
  INSERT INTO public.db_salespayments (sales_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
  VALUES (p_sale, coalesce(p_date, app_private.site_today()), btrim(p_type), p_amount, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
  PERFORM app_private.recompute_sale(p_sale);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_sale_payment(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sale integer; v_by text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
  SELECT sp.sales_id, s.created_by INTO v_sale, v_by FROM public.db_salespayments sp JOIN public.db_sales s ON s.id = sp.sales_id WHERE sp.id = p_id;
  IF v_sale IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_sales_invoices') THEN RAISE EXCEPTION 'You can only change your own invoices'; END IF;
  DELETE FROM public.db_salespayments WHERE id = p_id;
  PERFORM app_private.recompute_sale(v_sale);
END
$$;

CREATE OR REPLACE FUNCTION public.save_sales_return(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id integer := nullif(p ->> 'id', '')::integer;
  v_sale integer := nullif(p ->> 'sales_id', '')::integer;
  v_date date := coalesce(nullif(p ->> 'return_date', '')::date, app_private.site_today());
  v_status text := coalesce(nullif(p ->> 'return_status', ''), 'Return');
  v_cust integer := nullif(p ->> 'customer_id', '')::integer;
  v_oc numeric := nullif(p ->> 'other_charges_input', '')::numeric; v_octax integer := nullif(p ->> 'other_charges_tax_id', '')::integer;
  v_din numeric := nullif(p ->> 'discount_to_all_input', '')::numeric; v_dtype text := coalesce(nullif(p ->> 'discount_to_all_type', ''), 'in_percentage');
  v_sub numeric; v_tot record; v_lines jsonb; v_old record; v_oldcust integer; v_oldsale integer; v_items integer[]; v_code text; r record; v_sold numeric; v_back numeric; v_sc integer; v_paid numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF v_id IS NULL THEN
    IF NOT app_private.has_perm('sales_return_add') THEN RAISE EXCEPTION 'You do not have permission to add sales returns'; END IF;
  ELSE
    IF NOT app_private.has_perm('sales_return_edit') THEN RAISE EXCEPTION 'You do not have permission to edit sales returns'; END IF;
    SELECT * INTO v_old FROM public.db_salesreturn WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Return not found'; END IF;
    IF NOT app_private.may_touch(v_old.created_by, 'view_all_users_sales_return_invoices') THEN RAISE EXCEPTION 'You can only change your own returns'; END IF;
    v_oldcust := v_old.customer_id; v_oldsale := v_old.sales_id;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_salesitemsreturn WHERE return_id = v_id);
  END IF;

  IF v_sale IS NOT NULL THEN
    SELECT customer_id INTO v_sc FROM public.db_sales WHERE id = v_sale AND sales_status = 'Final';
    IF NOT FOUND THEN RAISE EXCEPTION 'The invoice being returned was not found (or is not a final sale)'; END IF;
    v_cust := v_sc;    -- a return belongs to the invoice's customer
  END IF;
  IF v_cust IS NULL OR NOT EXISTS (SELECT 1 FROM public.db_customers WHERE id = v_cust) THEN RAISE EXCEPTION 'Choose a customer'; END IF;

  v_lines := (SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM app_private.calc_lines(p -> 'items') c);
  SELECT coalesce(sum(l.total_cost), 0) INTO v_sub FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;
  SELECT * INTO v_tot FROM app_private.calc_totals(v_sub, v_oc, v_octax, v_din, v_dtype);

  -- cannot return more than was sold (less what other returns already took back)
  IF v_sale IS NOT NULL THEN
    FOR r IN SELECT l.item_id, sum(l.qty) q FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l GROUP BY l.item_id LOOP
      SELECT coalesce(sum(sales_qty), 0) INTO v_sold FROM public.db_salesitems WHERE sales_id = v_sale AND item_id = r.item_id;
      SELECT coalesce(sum(return_qty), 0) INTO v_back FROM public.db_salesitemsreturn WHERE sales_id = v_sale AND item_id = r.item_id AND return_id IS DISTINCT FROM v_id;
      IF r.q > v_sold - v_back THEN
        RAISE EXCEPTION 'You can return at most % of "%" (sold %, already returned %)', v_sold - v_back, (SELECT item_name FROM public.db_items WHERE id = r.item_id), v_sold, v_back;
      END IF;
    END LOOP;
  END IF;
  v_items := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(v_items, '{}') || ARRAY(SELECT l.item_id FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l)) x);

  IF v_id IS NULL THEN
    INSERT INTO public.db_salesreturn (sales_id, reference_no, return_date, return_status, customer_id, other_charges_input, other_charges_tax_id, other_charges_amt, discount_to_all_input,
                                       discount_to_all_type, tot_discount_to_all_amt, subtotal, round_off, grand_total, return_note, created_date, created_time, created_by, status)
    VALUES (v_sale, nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), v_date, v_status, v_cust, nullif(v_oc, 0), CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, nullif(v_tot.other_charges_amt, 0),
            nullif(v_din, 0), v_dtype, nullif(v_tot.discount_amt, 0), v_sub, nullif(v_tot.round_off, 0), v_tot.grand_total, nullif(btrim(coalesce(p ->> 'return_note', '')), ''),
            app_private.site_today(), app_private.site_clock_text(), app_private.me_username(), 1)
    RETURNING id, return_code INTO v_id, v_code;
  ELSE
    UPDATE public.db_salesreturn SET sales_id = v_sale, reference_no = nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), return_date = v_date, return_status = v_status, customer_id = v_cust,
           other_charges_input = nullif(v_oc, 0), other_charges_tax_id = CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, other_charges_amt = nullif(v_tot.other_charges_amt, 0),
           discount_to_all_input = nullif(v_din, 0), discount_to_all_type = v_dtype, tot_discount_to_all_amt = nullif(v_tot.discount_amt, 0), subtotal = v_sub,
           round_off = nullif(v_tot.round_off, 0), grand_total = v_tot.grand_total, return_note = nullif(btrim(coalesce(p ->> 'return_note', '')), '')
     WHERE id = v_id RETURNING return_code INTO v_code;
    DELETE FROM public.db_salesitemsreturn WHERE return_id = v_id;
    IF p ? 'payments' THEN DELETE FROM public.db_salespaymentsreturn WHERE return_id = v_id; END IF;
  END IF;

  INSERT INTO public.db_salesitemsreturn (sales_id, return_id, return_status, item_id, description, return_qty, price_per_unit, tax_id, tax_amt, tax_type, discount_input, discount_amt, discount_type,
                                          unit_total_cost, total_cost, purchase_price, status)
  SELECT v_sale, v_id, v_status, l.item_id, l.description, l.qty, l.price, l.tax_id, nullif(l.tax_amt, 0), l.tax_type, nullif(l.disc_input, 0), nullif(l.disc_amt, 0), l.disc_type,
         l.unit_total_cost, l.total_cost, l.purchase_price, 1 FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;

  IF p ? 'payments' OR (p ->> 'id') IS NULL THEN PERFORM app_private.apply_doc_payments('sales_return', v_id, v_sale, v_tot.grand_total, v_date, p -> 'payments'); END IF;

  PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
  PERFORM app_private.recompute_sales_return(v_id);
  PERFORM app_private.refresh_return_flags(v_sale, NULL);
  IF v_oldsale IS NOT NULL AND v_oldsale IS DISTINCT FROM v_sale THEN PERFORM app_private.refresh_return_flags(v_oldsale, NULL); END IF;
  IF v_oldcust IS NOT NULL AND v_oldcust <> v_cust THEN PERFORM app_private.recompute_customer(v_oldcust); END IF;

  SELECT paid_amount INTO v_paid FROM public.db_salesreturn WHERE id = v_id;
  RETURN jsonb_build_object('id', v_id, 'code', v_code, 'grand_total', v_tot.grand_total, 'paid_amount', v_paid);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_sales_returns(p_ids integer[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_items integer[]; v_n integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_return_delete') THEN RAISE EXCEPTION 'You do not have permission to delete sales returns'; END IF;
  FOR s IN SELECT * FROM public.db_salesreturn WHERE id = ANY (p_ids) ORDER BY id LOOP
    IF NOT app_private.may_touch(s.created_by, 'view_all_users_sales_return_invoices') THEN RAISE EXCEPTION 'You can only delete your own returns (%)', s.return_code; END IF;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_salesitemsreturn WHERE return_id = s.id);
    DELETE FROM public.db_salespaymentsreturn WHERE return_id = s.id;
    DELETE FROM public.db_salesitemsreturn WHERE return_id = s.id;
    DELETE FROM public.db_salesreturn WHERE id = s.id;
    PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
    PERFORM app_private.recompute_customer(s.customer_id);
    PERFORM app_private.refresh_return_flags(s.sales_id, NULL);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;

CREATE OR REPLACE FUNCTION public.add_sales_return_payment(p_return integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_due numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_return_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add refund payments'; END IF;
  SELECT * INTO s FROM public.db_salesreturn WHERE id = p_return FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Return not found'; END IF;
  IF NOT app_private.may_touch(s.created_by, 'view_all_users_sales_return_invoices') THEN RAISE EXCEPTION 'You can only add payments to your own returns'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = btrim(coalesce(p_type, '')) AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  v_due := coalesce(s.grand_total, 0) - coalesce(s.paid_amount, 0);
  IF p_amount > v_due THEN RAISE EXCEPTION 'The payment (%) is more than the amount due (%)', p_amount, v_due; END IF;
  INSERT INTO public.db_salespaymentsreturn (sales_id, return_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
  VALUES (s.sales_id, p_return, coalesce(p_date, app_private.site_today()), btrim(p_type), p_amount, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
  PERFORM app_private.recompute_sales_return(p_return);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_sales_return_payment(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ret integer; v_by text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_return_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete refund payments'; END IF;
  SELECT sp.return_id, r.created_by INTO v_ret, v_by FROM public.db_salespaymentsreturn sp JOIN public.db_salesreturn r ON r.id = sp.return_id WHERE sp.id = p_id;
  IF v_ret IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_sales_return_invoices') THEN RAISE EXCEPTION 'You can only change your own returns'; END IF;
  DELETE FROM public.db_salespaymentsreturn WHERE id = p_id;
  PERFORM app_private.recompute_sales_return(v_ret);
END
$$;

CREATE OR REPLACE FUNCTION public.save_purchase(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id integer := nullif(p ->> 'id', '')::integer;
  v_status text := coalesce(nullif(p ->> 'purchase_status', ''), 'Received');
  v_date date := coalesce(nullif(p ->> 'purchase_date', '')::date, app_private.site_today());
  v_sup integer := nullif(p ->> 'supplier_id', '')::integer;
  v_oc numeric := nullif(p ->> 'other_charges_input', '')::numeric; v_octax integer := nullif(p ->> 'other_charges_tax_id', '')::integer;
  v_din numeric := nullif(p ->> 'discount_to_all_input', '')::numeric; v_dtype text := coalesce(nullif(p ->> 'discount_to_all_type', ''), 'in_percentage');
  v_sub numeric; v_tot record; v_lines jsonb; v_old record; v_oldsup integer; v_items integer[]; v_code text; v_paid numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF v_id IS NULL THEN
    IF NOT app_private.has_perm('purchase_add') THEN RAISE EXCEPTION 'You do not have permission to add purchases'; END IF;
  ELSE
    IF NOT app_private.has_perm('purchase_edit') THEN RAISE EXCEPTION 'You do not have permission to edit purchases'; END IF;
    SELECT * INTO v_old FROM public.db_purchase WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found'; END IF;
    IF NOT app_private.may_touch(v_old.created_by, 'view_all_users_purchase_invoices') THEN RAISE EXCEPTION 'You can only change your own purchases'; END IF;
    v_oldsup := v_old.supplier_id;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_purchaseitems WHERE purchase_id = v_id);
  END IF;
  IF v_status NOT IN ('Received', 'Pending', 'Ordered') THEN RAISE EXCEPTION 'Purchase status must be Received, Pending or Ordered'; END IF;
  IF v_sup IS NULL OR NOT EXISTS (SELECT 1 FROM public.db_suppliers WHERE id = v_sup) THEN RAISE EXCEPTION 'Choose a supplier'; END IF;
  IF v_id IS NULL AND EXISTS (SELECT 1 FROM public.db_suppliers WHERE id = v_sup AND status = 0) THEN RAISE EXCEPTION 'That supplier is inactive'; END IF;

  v_lines := (SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM app_private.calc_lines(p -> 'items') c);
  SELECT coalesce(sum(l.total_cost), 0) INTO v_sub FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;
  SELECT * INTO v_tot FROM app_private.calc_totals(v_sub, v_oc, v_octax, v_din, v_dtype);
  v_items := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(v_items, '{}') || ARRAY(SELECT l.item_id FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l)) x);

  IF v_id IS NULL THEN
    INSERT INTO public.db_purchase (reference_no, purchase_date, purchase_status, supplier_id, other_charges_input, other_charges_tax_id, other_charges_amt, discount_to_all_input, discount_to_all_type,
                                    tot_discount_to_all_amt, subtotal, round_off, grand_total, purchase_note, created_date, created_time, created_by, status)
    VALUES (nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), v_date, v_status, v_sup, nullif(v_oc, 0), CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, nullif(v_tot.other_charges_amt, 0),
            nullif(v_din, 0), v_dtype, nullif(v_tot.discount_amt, 0), v_sub, nullif(v_tot.round_off, 0), v_tot.grand_total, nullif(btrim(coalesce(p ->> 'purchase_note', '')), ''),
            app_private.site_today(), app_private.site_clock_text(), app_private.me_username(), 1)
    RETURNING id, purchase_code INTO v_id, v_code;
  ELSE
    UPDATE public.db_purchase SET reference_no = nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), purchase_date = v_date, purchase_status = v_status, supplier_id = v_sup,
           other_charges_input = nullif(v_oc, 0), other_charges_tax_id = CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, other_charges_amt = nullif(v_tot.other_charges_amt, 0),
           discount_to_all_input = nullif(v_din, 0), discount_to_all_type = v_dtype, tot_discount_to_all_amt = nullif(v_tot.discount_amt, 0), subtotal = v_sub,
           round_off = nullif(v_tot.round_off, 0), grand_total = v_tot.grand_total, purchase_note = nullif(btrim(coalesce(p ->> 'purchase_note', '')), '')
     WHERE id = v_id RETURNING purchase_code INTO v_code;
    DELETE FROM public.db_purchaseitems WHERE purchase_id = v_id;
    IF p ? 'payments' THEN DELETE FROM public.db_purchasepayments WHERE purchase_id = v_id; END IF;
  END IF;

  INSERT INTO public.db_purchaseitems (purchase_id, purchase_status, item_id, description, purchase_qty, price_per_unit, tax_id, tax_amt, tax_type, discount_type, discount_input, discount_amt,
                                       unit_total_cost, total_cost, status)
  SELECT v_id, v_status, l.item_id, l.description, l.qty, l.price, l.tax_id, nullif(l.tax_amt, 0), l.tax_type, l.disc_type, nullif(l.disc_input, 0), nullif(l.disc_amt, 0), l.unit_total_cost, l.total_cost, 1
    FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;

  IF p ? 'payments' OR (p ->> 'id') IS NULL THEN PERFORM app_private.apply_doc_payments('purchase', v_id, NULL, v_tot.grand_total, v_date, p -> 'payments'); END IF;

  PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
  PERFORM app_private.recompute_purchase(v_id);
  IF v_oldsup IS NOT NULL AND v_oldsup <> v_sup THEN PERFORM app_private.recompute_supplier(v_oldsup); END IF;

  SELECT paid_amount INTO v_paid FROM public.db_purchase WHERE id = v_id;
  RETURN jsonb_build_object('id', v_id, 'code', v_code, 'grand_total', v_tot.grand_total, 'paid_amount', v_paid);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_purchases(p_ids integer[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_items integer[]; v_n integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_delete') THEN RAISE EXCEPTION 'You do not have permission to delete purchases'; END IF;
  FOR s IN SELECT * FROM public.db_purchase WHERE id = ANY (p_ids) ORDER BY id LOOP
    IF NOT app_private.may_touch(s.created_by, 'view_all_users_purchase_invoices') THEN RAISE EXCEPTION 'You can only delete your own purchases (%)', s.purchase_code; END IF;
    IF EXISTS (SELECT 1 FROM public.db_purchasereturn WHERE purchase_id = s.id) THEN RAISE EXCEPTION 'Purchase % has returns. Delete the returns first.', s.purchase_code; END IF;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_purchaseitems WHERE purchase_id = s.id);
    DELETE FROM public.db_purchasepayments WHERE purchase_id = s.id;
    DELETE FROM public.db_purchaseitems WHERE purchase_id = s.id;
    DELETE FROM public.db_purchase WHERE id = s.id;
    PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
    PERFORM app_private.recompute_supplier(s.supplier_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;

CREATE OR REPLACE FUNCTION public.add_purchase_payment(p_purchase integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_due numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add payments'; END IF;
  SELECT * INTO s FROM public.db_purchase WHERE id = p_purchase FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found'; END IF;
  IF NOT app_private.may_touch(s.created_by, 'view_all_users_purchase_invoices') THEN RAISE EXCEPTION 'You can only add payments to your own purchases'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = btrim(coalesce(p_type, '')) AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  v_due := coalesce(s.grand_total, 0) - coalesce(s.paid_amount, 0);
  IF p_amount > v_due THEN RAISE EXCEPTION 'The payment (%) is more than the amount due (%)', p_amount, v_due; END IF;
  INSERT INTO public.db_purchasepayments (purchase_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
  VALUES (p_purchase, coalesce(p_date, app_private.site_today()), btrim(p_type), p_amount, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
  PERFORM app_private.recompute_purchase(p_purchase);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_purchase_payment(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_pur integer; v_by text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
  SELECT pp.purchase_id, s.created_by INTO v_pur, v_by FROM public.db_purchasepayments pp JOIN public.db_purchase s ON s.id = pp.purchase_id WHERE pp.id = p_id;
  IF v_pur IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_purchase_invoices') THEN RAISE EXCEPTION 'You can only change your own purchases'; END IF;
  DELETE FROM public.db_purchasepayments WHERE id = p_id;
  PERFORM app_private.recompute_purchase(v_pur);
END
$$;

CREATE OR REPLACE FUNCTION public.save_purchase_return(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id integer := nullif(p ->> 'id', '')::integer; v_pur integer := nullif(p ->> 'purchase_id', '')::integer;
  v_date date := coalesce(nullif(p ->> 'return_date', '')::date, app_private.site_today());
  v_status text := coalesce(nullif(p ->> 'return_status', ''), 'Return'); v_sup integer := nullif(p ->> 'supplier_id', '')::integer;
  v_oc numeric := nullif(p ->> 'other_charges_input', '')::numeric; v_octax integer := nullif(p ->> 'other_charges_tax_id', '')::integer;
  v_din numeric := nullif(p ->> 'discount_to_all_input', '')::numeric; v_dtype text := coalesce(nullif(p ->> 'discount_to_all_type', ''), 'in_percentage');
  v_sub numeric; v_tot record; v_lines jsonb; v_old record; v_oldsup integer; v_oldpur integer; v_items integer[]; v_code text; r record; v_bought numeric; v_back numeric; v_ps integer; v_paid numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.is_active() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF v_id IS NULL THEN
    IF NOT app_private.has_perm('purchase_return_add') THEN RAISE EXCEPTION 'You do not have permission to add purchase returns'; END IF;
  ELSE
    IF NOT app_private.has_perm('purchase_return_edit') THEN RAISE EXCEPTION 'You do not have permission to edit purchase returns'; END IF;
    SELECT * INTO v_old FROM public.db_purchasereturn WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Return not found'; END IF;
    IF NOT app_private.may_touch(v_old.created_by, 'view_all_users_purchase_return_invoices') THEN RAISE EXCEPTION 'You can only change your own returns'; END IF;
    v_oldsup := v_old.supplier_id; v_oldpur := v_old.purchase_id;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_purchaseitemsreturn WHERE return_id = v_id);
  END IF;
  IF v_pur IS NOT NULL THEN
    SELECT supplier_id INTO v_ps FROM public.db_purchase WHERE id = v_pur AND purchase_status = 'Received';
    IF NOT FOUND THEN RAISE EXCEPTION 'The purchase being returned was not found (or was not received)'; END IF;
    v_sup := v_ps;
  END IF;
  IF v_sup IS NULL OR NOT EXISTS (SELECT 1 FROM public.db_suppliers WHERE id = v_sup) THEN RAISE EXCEPTION 'Choose a supplier'; END IF;

  v_lines := (SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM app_private.calc_lines(p -> 'items') c);
  SELECT coalesce(sum(l.total_cost), 0) INTO v_sub FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;
  SELECT * INTO v_tot FROM app_private.calc_totals(v_sub, v_oc, v_octax, v_din, v_dtype);
  IF v_pur IS NOT NULL THEN
    FOR r IN SELECT l.item_id, sum(l.qty) q FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l GROUP BY l.item_id LOOP
      SELECT coalesce(sum(purchase_qty), 0) INTO v_bought FROM public.db_purchaseitems WHERE purchase_id = v_pur AND item_id = r.item_id;
      SELECT coalesce(sum(return_qty), 0) INTO v_back FROM public.db_purchaseitemsreturn WHERE purchase_id = v_pur AND item_id = r.item_id AND return_id IS DISTINCT FROM v_id;
      IF r.q > v_bought - v_back THEN
        RAISE EXCEPTION 'You can return at most % of "%" (bought %, already returned %)', v_bought - v_back, (SELECT item_name FROM public.db_items WHERE id = r.item_id), v_bought, v_back;
      END IF;
    END LOOP;
  END IF;
  v_items := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(v_items, '{}') || ARRAY(SELECT l.item_id FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l)) x);

  IF v_id IS NULL THEN
    INSERT INTO public.db_purchasereturn (purchase_id, reference_no, return_date, return_status, supplier_id, other_charges_input, other_charges_tax_id, other_charges_amt, discount_to_all_input,
                                          discount_to_all_type, tot_discount_to_all_amt, subtotal, round_off, grand_total, return_note, created_date, created_time, created_by, status)
    VALUES (v_pur, nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), v_date, v_status, v_sup, nullif(v_oc, 0), CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, nullif(v_tot.other_charges_amt, 0),
            nullif(v_din, 0), v_dtype, nullif(v_tot.discount_amt, 0), v_sub, nullif(v_tot.round_off, 0), v_tot.grand_total, nullif(btrim(coalesce(p ->> 'return_note', '')), ''),
            app_private.site_today(), app_private.site_clock_text(), app_private.me_username(), 1)
    RETURNING id, return_code INTO v_id, v_code;
  ELSE
    UPDATE public.db_purchasereturn SET purchase_id = v_pur, reference_no = nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), return_date = v_date, return_status = v_status, supplier_id = v_sup,
           other_charges_input = nullif(v_oc, 0), other_charges_tax_id = CASE WHEN nullif(v_oc, 0) IS NULL THEN NULL ELSE v_octax END, other_charges_amt = nullif(v_tot.other_charges_amt, 0),
           discount_to_all_input = nullif(v_din, 0), discount_to_all_type = v_dtype, tot_discount_to_all_amt = nullif(v_tot.discount_amt, 0), subtotal = v_sub,
           round_off = nullif(v_tot.round_off, 0), grand_total = v_tot.grand_total, return_note = nullif(btrim(coalesce(p ->> 'return_note', '')), '')
     WHERE id = v_id RETURNING return_code INTO v_code;
    DELETE FROM public.db_purchaseitemsreturn WHERE return_id = v_id;
    IF p ? 'payments' THEN DELETE FROM public.db_purchasepaymentsreturn WHERE return_id = v_id; END IF;
  END IF;

  INSERT INTO public.db_purchaseitemsreturn (purchase_id, return_id, return_status, item_id, description, return_qty, price_per_unit, tax_id, tax_amt, tax_type, discount_type, discount_input,
                                             discount_amt, unit_total_cost, total_cost, status)
  SELECT v_pur, v_id, v_status, l.item_id, l.description, l.qty, l.price, l.tax_id, nullif(l.tax_amt, 0), l.tax_type, l.disc_type, nullif(l.disc_input, 0), nullif(l.disc_amt, 0), l.unit_total_cost, l.total_cost, 1
    FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;

  IF p ? 'payments' OR (p ->> 'id') IS NULL THEN PERFORM app_private.apply_doc_payments('purchase_return', v_id, v_pur, v_tot.grand_total, v_date, p -> 'payments'); END IF;

  PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
  PERFORM app_private.recompute_purchase_return(v_id);
  PERFORM app_private.refresh_return_flags(NULL, v_pur);
  IF v_oldpur IS NOT NULL AND v_oldpur IS DISTINCT FROM v_pur THEN PERFORM app_private.refresh_return_flags(NULL, v_oldpur); END IF;
  IF v_oldsup IS NOT NULL AND v_oldsup <> v_sup THEN PERFORM app_private.recompute_supplier(v_oldsup); END IF;

  SELECT paid_amount INTO v_paid FROM public.db_purchasereturn WHERE id = v_id;
  RETURN jsonb_build_object('id', v_id, 'code', v_code, 'grand_total', v_tot.grand_total, 'paid_amount', v_paid);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_purchase_returns(p_ids integer[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_items integer[]; v_n integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_return_delete') THEN RAISE EXCEPTION 'You do not have permission to delete purchase returns'; END IF;
  FOR s IN SELECT * FROM public.db_purchasereturn WHERE id = ANY (p_ids) ORDER BY id LOOP
    IF NOT app_private.may_touch(s.created_by, 'view_all_users_purchase_return_invoices') THEN RAISE EXCEPTION 'You can only delete your own returns (%)', s.return_code; END IF;
    v_items := ARRAY(SELECT DISTINCT item_id FROM public.db_purchaseitemsreturn WHERE return_id = s.id);
    DELETE FROM public.db_purchasepaymentsreturn WHERE return_id = s.id;
    DELETE FROM public.db_purchaseitemsreturn WHERE return_id = s.id;
    DELETE FROM public.db_purchasereturn WHERE id = s.id;
    PERFORM app_private.recompute_item_stock(i) FROM unnest(v_items) i;
    PERFORM app_private.recompute_supplier(s.supplier_id);
    PERFORM app_private.refresh_return_flags(NULL, s.purchase_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;

CREATE OR REPLACE FUNCTION public.add_purchase_return_payment(p_return integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_due numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_return_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add payments'; END IF;
  SELECT * INTO s FROM public.db_purchasereturn WHERE id = p_return FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Return not found'; END IF;
  IF NOT app_private.may_touch(s.created_by, 'view_all_users_purchase_return_invoices') THEN RAISE EXCEPTION 'You can only add payments to your own returns'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = btrim(coalesce(p_type, '')) AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  v_due := coalesce(s.grand_total, 0) - coalesce(s.paid_amount, 0);
  IF p_amount > v_due THEN RAISE EXCEPTION 'The payment (%) is more than the amount due (%)', p_amount, v_due; END IF;
  INSERT INTO public.db_purchasepaymentsreturn (purchase_id, return_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
  VALUES (s.purchase_id, p_return, coalesce(p_date, app_private.site_today()), btrim(p_type), p_amount, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
  PERFORM app_private.recompute_purchase_return(p_return);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_purchase_return_payment(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ret integer; v_by text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_return_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
  SELECT pp.return_id, r.created_by INTO v_ret, v_by FROM public.db_purchasepaymentsreturn pp JOIN public.db_purchasereturn r ON r.id = pp.return_id WHERE pp.id = p_id;
  IF v_ret IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_purchase_return_invoices') THEN RAISE EXCEPTION 'You can only change your own returns'; END IF;
  DELETE FROM public.db_purchasepaymentsreturn WHERE id = p_id;
  PERFORM app_private.recompute_purchase_return(v_ret);
END
$$;

CREATE OR REPLACE FUNCTION public.add_customer_payment(p_customer integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c record; v_ob_due numeric; v_sales_due numeric; v_left numeric := p_amount; v_pay numeric; s record; v_type text := btrim(coalesce(p_type, '')); v_d date := coalesce(p_date, app_private.site_today());
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add payments'; END IF;
  SELECT * INTO c FROM public.db_customers WHERE id = p_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = v_type AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  v_ob_due := greatest(coalesce(c.opening_balance, 0) - (SELECT coalesce(sum(payment), 0) FROM public.db_cobpayments WHERE customer_id = p_customer), 0);
  SELECT coalesce(sum(grand_total - coalesce(paid_amount, 0)), 0) INTO v_sales_due FROM public.db_sales WHERE customer_id = p_customer AND sales_status = 'Final' AND grand_total > coalesce(paid_amount, 0);
  IF p_amount > v_ob_due + v_sales_due THEN RAISE EXCEPTION 'The payment (%) is more than the total owed (%)', p_amount, v_ob_due + v_sales_due; END IF;

  IF v_ob_due > 0 THEN
    v_pay := least(v_left, v_ob_due);
    INSERT INTO public.db_cobpayments (customer_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
    VALUES (p_customer, v_d, v_type, v_pay, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    v_left := v_left - v_pay;
  END IF;
  FOR s IN SELECT id, grand_total - coalesce(paid_amount, 0) AS due FROM public.db_sales
            WHERE customer_id = p_customer AND sales_status = 'Final' AND grand_total > coalesce(paid_amount, 0) ORDER BY sales_date, id LOOP
    EXIT WHEN v_left <= 0;
    v_pay := least(v_left, s.due);
    INSERT INTO public.db_salespayments (sales_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
    VALUES (s.id, v_d, v_type, v_pay, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    PERFORM app_private.recompute_sale(s.id);
    v_left := v_left - v_pay;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.add_supplier_payment(p_supplier integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c record; v_ob_due numeric; v_due numeric; v_left numeric := p_amount; v_pay numeric; s record; v_type text := btrim(coalesce(p_type, '')); v_d date := coalesce(p_date, app_private.site_today());
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add payments'; END IF;
  SELECT * INTO c FROM public.db_suppliers WHERE id = p_supplier FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Supplier not found'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = v_type AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  v_ob_due := greatest(coalesce(c.opening_balance, 0) - (SELECT coalesce(sum(payment), 0) FROM public.db_sobpayments WHERE supplier_id = p_supplier), 0);
  SELECT coalesce(sum(grand_total - coalesce(paid_amount, 0)), 0) INTO v_due FROM public.db_purchase WHERE supplier_id = p_supplier AND purchase_status = 'Received' AND grand_total > coalesce(paid_amount, 0);
  IF p_amount > v_ob_due + v_due THEN RAISE EXCEPTION 'The payment (%) is more than the total owed (%)', p_amount, v_ob_due + v_due; END IF;
  IF v_ob_due > 0 THEN
    v_pay := least(v_left, v_ob_due);
    INSERT INTO public.db_sobpayments (supplier_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
    VALUES (p_supplier, v_d, v_type, v_pay, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    v_left := v_left - v_pay;
  END IF;
  FOR s IN SELECT id, grand_total - coalesce(paid_amount, 0) AS due FROM public.db_purchase
            WHERE supplier_id = p_supplier AND purchase_status = 'Received' AND grand_total > coalesce(paid_amount, 0) ORDER BY purchase_date, id LOOP
    EXIT WHEN v_left <= 0;
    v_pay := least(v_left, s.due);
    INSERT INTO public.db_purchasepayments (purchase_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
    VALUES (s.id, v_d, v_type, v_pay, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    PERFORM app_private.recompute_purchase(s.id);
    v_left := v_left - v_pay;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.add_customer_return_payment(p_customer integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_due numeric; v_left numeric := p_amount; v_pay numeric; s record; v_type text := btrim(coalesce(p_type, '')); v_d date := coalesce(p_date, app_private.site_today());
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('sales_return_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add refund payments'; END IF;
  PERFORM 1 FROM public.db_customers WHERE id = p_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = v_type AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  SELECT coalesce(sum(grand_total - coalesce(paid_amount, 0)), 0) INTO v_due FROM public.db_salesreturn WHERE customer_id = p_customer AND grand_total > coalesce(paid_amount, 0);
  IF p_amount > v_due THEN RAISE EXCEPTION 'The payment (%) is more than the refund owed (%)', p_amount, v_due; END IF;
  FOR s IN SELECT id, sales_id, grand_total - coalesce(paid_amount, 0) AS due FROM public.db_salesreturn WHERE customer_id = p_customer AND grand_total > coalesce(paid_amount, 0) ORDER BY return_date, id LOOP
    EXIT WHEN v_left <= 0;
    v_pay := least(v_left, s.due);
    INSERT INTO public.db_salespaymentsreturn (sales_id, return_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
    VALUES (s.sales_id, s.id, v_d, v_type, v_pay, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    PERFORM app_private.recompute_sales_return(s.id);
    v_left := v_left - v_pay;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.add_supplier_return_payment(p_supplier integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_due numeric; v_left numeric := p_amount; v_pay numeric; s record; v_type text := btrim(coalesce(p_type, '')); v_d date := coalesce(p_date, app_private.site_today());
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('purchase_return_payment_add') THEN RAISE EXCEPTION 'You do not have permission to add payments'; END IF;
  PERFORM 1 FROM public.db_suppliers WHERE id = p_supplier FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Supplier not found'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a payment amount more than zero'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = v_type AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
  SELECT coalesce(sum(grand_total - coalesce(paid_amount, 0)), 0) INTO v_due FROM public.db_purchasereturn WHERE supplier_id = p_supplier AND grand_total > coalesce(paid_amount, 0);
  IF p_amount > v_due THEN RAISE EXCEPTION 'The payment (%) is more than the amount owed back (%)', p_amount, v_due; END IF;
  FOR s IN SELECT id, purchase_id, grand_total - coalesce(paid_amount, 0) AS due FROM public.db_purchasereturn WHERE supplier_id = p_supplier AND grand_total > coalesce(paid_amount, 0) ORDER BY return_date, id LOOP
    EXIT WHEN v_left <= 0;
    v_pay := least(v_left, s.due);
    INSERT INTO public.db_purchasepaymentsreturn (purchase_id, return_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
    VALUES (s.purchase_id, s.id, v_d, v_type, v_pay, nullif(btrim(coalesce(p_note, '')), ''), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    PERFORM app_private.recompute_purchase_return(s.id);
    v_left := v_left - v_pay;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.delete_opening_balance_payment(p_kind text, p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF p_kind = 'customer' THEN
    IF NOT app_private.has_perm('sales_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
    DELETE FROM public.db_cobpayments WHERE id = p_id;
  ELSIF p_kind = 'supplier' THEN
    IF NOT app_private.has_perm('purchase_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
    DELETE FROM public.db_sobpayments WHERE id = p_id;
  ELSE RAISE EXCEPTION 'Unknown kind'; END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;
END
$$;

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
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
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

CREATE OR REPLACE FUNCTION public.delete_stock_entry(p_entry_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_item integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('shukuriyya.money'));   -- one at a time: stock and balances are recalculated from committed data
  IF NOT app_private.has_perm('items_edit') THEN RAISE EXCEPTION 'You do not have permission to edit items'; END IF;
  DELETE FROM public.db_stockentry WHERE id = p_entry_id RETURNING item_id INTO v_item;
  IF v_item IS NULL THEN RAISE EXCEPTION 'Stock entry not found'; END IF;
  PERFORM app_private.recompute_item_stock(v_item);
END
$$;

