-- Phase 3, part 2: sales returns, purchases, purchase returns, supplier dues, pay-now for customers/suppliers, expenses.

-- ------------------------------------------------------------------ shared payment writer for the other document kinds
-- Amounts above what is still owed are cut back (sales-return refunds record the excess as "change").
CREATE OR REPLACE FUNCTION app_private.apply_doc_payments(p_kind text, p_doc integer, p_parent integer, p_total numeric, p_date date, p_payments jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE e jsonb; v_amt numeric; v_type text; v_left numeric := p_total; v_apply numeric; v_note text;
BEGIN
  IF p_payments IS NULL OR jsonb_typeof(p_payments) <> 'array' THEN RETURN; END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    v_amt := coalesce(nullif(e ->> 'amount', '')::numeric, 0);
    CONTINUE WHEN v_amt = 0;
    IF v_amt < 0 THEN RAISE EXCEPTION 'A payment cannot be negative'; END IF;
    v_type := btrim(coalesce(e ->> 'payment_type', ''));
    IF NOT EXISTS (SELECT 1 FROM public.db_paymenttypes WHERE payment_type = v_type AND coalesce(status, 1) <> 0) THEN RAISE EXCEPTION 'Choose a valid payment type'; END IF;
    CONTINUE WHEN v_left <= 0;
    v_apply := least(v_amt, v_left);
    v_note := nullif(btrim(coalesce(e ->> 'note', '')), '');
    IF p_kind = 'sales_return' THEN
      INSERT INTO public.db_salespaymentsreturn (sales_id, return_id, payment_date, payment_type, payment, payment_note, change_return, created_date, created_time, created_by, status)
      VALUES (p_parent, p_doc, p_date, v_type, v_apply, v_note, round(v_amt - v_apply, 2), app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    ELSIF p_kind = 'purchase' THEN
      INSERT INTO public.db_purchasepayments (purchase_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
      VALUES (p_doc, p_date, v_type, v_apply, v_note, app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    ELSIF p_kind = 'purchase_return' THEN
      INSERT INTO public.db_purchasepaymentsreturn (purchase_id, return_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
      VALUES (p_parent, p_doc, p_date, v_type, v_apply, v_note, app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    ELSE RAISE EXCEPTION 'Unknown document kind'; END IF;
    v_left := v_left - v_apply;
  END LOOP;
END
$$;

-- ------------------------------------------------------------------ supplier statement + dues
CREATE OR REPLACE FUNCTION app_private.rebuild_supplier_payments(p_sup integer) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.db_supplier_payments WHERE supplier_id = p_sup;
  INSERT INTO public.db_supplier_payments (purchasepayment_id, supplier_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
  SELECT min(a.id), b.supplier_id, a.payment_date, a.payment_type, coalesce(sum(a.payment), 0), min(a.payment_note), a.created_date, a.created_time, min(a.created_by), 1
    FROM public.db_purchasepayments a JOIN public.db_purchase b ON b.id = a.purchase_id
   WHERE b.supplier_id = p_sup
   GROUP BY b.supplier_id, a.payment_type, a.payment_date, a.created_time, a.created_date
$$;

CREATE OR REPLACE FUNCTION app_private.recompute_supplier(p_sup integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.db_suppliers s SET
    purchase_due = (SELECT coalesce(sum(grand_total), 0) - coalesce(sum(paid_amount), 0) FROM public.db_purchase WHERE supplier_id = p_sup AND purchase_status = 'Received'),
    purchase_return_due = (SELECT coalesce(sum(grand_total), 0) - coalesce(sum(paid_amount), 0) FROM public.db_purchasereturn WHERE supplier_id = p_sup)
  WHERE s.id = p_sup;
  PERFORM app_private.rebuild_supplier_payments(p_sup);
END
$$;

CREATE OR REPLACE FUNCTION app_private.recompute_purchase(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total numeric; v_paid numeric; v_sup integer;
BEGIN
  SELECT grand_total, supplier_id INTO v_total, v_sup FROM public.db_purchase WHERE id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(sum(payment), 0) INTO v_paid FROM public.db_purchasepayments WHERE purchase_id = p_id;
  UPDATE public.db_purchase SET paid_amount = v_paid, payment_status = app_private.pay_status(coalesce(v_total, 0), v_paid) WHERE id = p_id;
  PERFORM app_private.recompute_supplier(v_sup);
END
$$;

CREATE OR REPLACE FUNCTION app_private.recompute_sales_return(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total numeric; v_paid numeric; v_cust integer; v_sale integer;
BEGIN
  SELECT grand_total, customer_id, sales_id INTO v_total, v_cust, v_sale FROM public.db_salesreturn WHERE id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(sum(payment), 0) INTO v_paid FROM public.db_salespaymentsreturn WHERE return_id = p_id;
  UPDATE public.db_salesreturn SET paid_amount = v_paid, payment_status = app_private.pay_status(coalesce(v_total, 0), v_paid) WHERE id = p_id;
  PERFORM app_private.recompute_customer(v_cust);
END
$$;

CREATE OR REPLACE FUNCTION app_private.recompute_purchase_return(p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total numeric; v_paid numeric; v_sup integer;
BEGIN
  SELECT grand_total, supplier_id INTO v_total, v_sup FROM public.db_purchasereturn WHERE id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(sum(payment), 0) INTO v_paid FROM public.db_purchasepaymentsreturn WHERE return_id = p_id;
  UPDATE public.db_purchasereturn SET paid_amount = v_paid, payment_status = app_private.pay_status(coalesce(v_total, 0), v_paid) WHERE id = p_id;
  PERFORM app_private.recompute_supplier(v_sup);
END
$$;

-- "has this invoice got returns?" flag shown on the sales and purchase lists
CREATE OR REPLACE FUNCTION app_private.refresh_return_flags(p_sale integer, p_purchase integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_sale IS NOT NULL THEN UPDATE public.db_sales SET return_bit = CASE WHEN EXISTS (SELECT 1 FROM public.db_salesreturn WHERE sales_id = p_sale) THEN 1 ELSE NULL END WHERE id = p_sale; END IF;
  IF p_purchase IS NOT NULL THEN UPDATE public.db_purchase SET return_bit = CASE WHEN EXISTS (SELECT 1 FROM public.db_purchasereturn WHERE purchase_id = p_purchase) THEN 1 ELSE NULL END WHERE id = p_purchase; END IF;
END
$$;

-- ================================================================== SALES RETURN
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
  IF NOT app_private.has_perm('sales_return_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete refund payments'; END IF;
  SELECT sp.return_id, r.created_by INTO v_ret, v_by FROM public.db_salespaymentsreturn sp JOIN public.db_salesreturn r ON r.id = sp.return_id WHERE sp.id = p_id;
  IF v_ret IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_sales_return_invoices') THEN RAISE EXCEPTION 'You can only change your own returns'; END IF;
  DELETE FROM public.db_salespaymentsreturn WHERE id = p_id;
  PERFORM app_private.recompute_sales_return(v_ret);
END
$$;

-- ================================================================== PURCHASE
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
  IF NOT app_private.has_perm('purchase_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
  SELECT pp.purchase_id, s.created_by INTO v_pur, v_by FROM public.db_purchasepayments pp JOIN public.db_purchase s ON s.id = pp.purchase_id WHERE pp.id = p_id;
  IF v_pur IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_purchase_invoices') THEN RAISE EXCEPTION 'You can only change your own purchases'; END IF;
  DELETE FROM public.db_purchasepayments WHERE id = p_id;
  PERFORM app_private.recompute_purchase(v_pur);
END
$$;

-- ================================================================== PURCHASE RETURN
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
  IF NOT app_private.has_perm('purchase_return_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
  SELECT pp.return_id, r.created_by INTO v_ret, v_by FROM public.db_purchasepaymentsreturn pp JOIN public.db_purchasereturn r ON r.id = pp.return_id WHERE pp.id = p_id;
  IF v_ret IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_purchase_return_invoices') THEN RAISE EXCEPTION 'You can only change your own returns'; END IF;
  DELETE FROM public.db_purchasepaymentsreturn WHERE id = p_id;
  PERFORM app_private.recompute_purchase_return(v_ret);
END
$$;

-- ================================================================== PAY NOW (customer / supplier level)
-- A customer's payment clears the opening balance first, then their oldest unpaid invoices.
CREATE OR REPLACE FUNCTION public.add_customer_payment(p_customer integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c record; v_ob_due numeric; v_sales_due numeric; v_left numeric := p_amount; v_pay numeric; s record; v_type text := btrim(coalesce(p_type, '')); v_d date := coalesce(p_date, app_private.site_today());
BEGIN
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

-- Refunds to a customer / money back from a supplier across their open returns, oldest first.
CREATE OR REPLACE FUNCTION public.add_customer_return_payment(p_customer integer, p_amount numeric, p_type text, p_note text DEFAULT NULL, p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_due numeric; v_left numeric := p_amount; v_pay numeric; s record; v_type text := btrim(coalesce(p_type, '')); v_d date := coalesce(p_date, app_private.site_today());
BEGIN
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

-- Opening-balance payments can be undone.
CREATE OR REPLACE FUNCTION public.delete_opening_balance_payment(p_kind text, p_id integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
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

-- ================================================================== EXPENSES: who/when stamped by the database, amounts sane
ALTER TABLE public.db_expense ADD CONSTRAINT db_expense_amount_nonneg CHECK (expense_amt IS NULL OR expense_amt >= 0);
CREATE OR REPLACE FUNCTION app_private.stamp_expense() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF current_setting('app.bulk_import', true) = 'on' THEN RETURN NEW; END IF;
  NEW.created_by := coalesce(NEW.created_by, app_private.me_username());
  NEW.created_date := coalesce(NEW.created_date, app_private.site_today());
  NEW.created_time := coalesce(NEW.created_time, app_private.site_clock_text());
  NEW.status := coalesce(NEW.status, 1);
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_stamp BEFORE INSERT ON public.db_expense FOR EACH ROW EXECUTE FUNCTION app_private.stamp_expense();

-- ------------------------------------------------------------------ privileges
REVOKE ALL ON FUNCTION
  public.save_sales_return(jsonb), public.delete_sales_returns(integer[]), public.add_sales_return_payment(integer, numeric, text, text, date), public.delete_sales_return_payment(integer),
  public.save_purchase(jsonb), public.delete_purchases(integer[]), public.add_purchase_payment(integer, numeric, text, text, date), public.delete_purchase_payment(integer),
  public.save_purchase_return(jsonb), public.delete_purchase_returns(integer[]), public.add_purchase_return_payment(integer, numeric, text, text, date), public.delete_purchase_return_payment(integer),
  public.add_customer_payment(integer, numeric, text, text, date), public.add_supplier_payment(integer, numeric, text, text, date),
  public.add_customer_return_payment(integer, numeric, text, text, date), public.add_supplier_return_payment(integer, numeric, text, text, date),
  public.delete_opening_balance_payment(text, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.save_sales_return(jsonb), public.delete_sales_returns(integer[]), public.add_sales_return_payment(integer, numeric, text, text, date), public.delete_sales_return_payment(integer),
  public.save_purchase(jsonb), public.delete_purchases(integer[]), public.add_purchase_payment(integer, numeric, text, text, date), public.delete_purchase_payment(integer),
  public.save_purchase_return(jsonb), public.delete_purchase_returns(integer[]), public.add_purchase_return_payment(integer, numeric, text, text, date), public.delete_purchase_return_payment(integer),
  public.add_customer_payment(integer, numeric, text, text, date), public.add_supplier_payment(integer, numeric, text, text, date),
  public.add_customer_return_payment(integer, numeric, text, text, date), public.add_supplier_return_payment(integer, numeric, text, text, date),
  public.delete_opening_balance_payment(text, integer)
  TO authenticated;
REVOKE ALL ON FUNCTION app_private.apply_doc_payments(text, integer, integer, numeric, date, jsonb), app_private.rebuild_supplier_payments(integer), app_private.recompute_supplier(integer),
  app_private.recompute_purchase(integer), app_private.recompute_sales_return(integer), app_private.recompute_purchase_return(integer), app_private.refresh_return_flags(integer, integer),
  app_private.pay_status(numeric, numeric), app_private.may_touch(text, text) FROM PUBLIC, anon, authenticated;
