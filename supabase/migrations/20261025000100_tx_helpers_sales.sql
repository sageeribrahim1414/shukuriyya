-- Phase 3, part 1: shared money calculations, sales, sale payments, POS hold lists.
-- Every total is calculated HERE from what was sold; the browser never supplies totals.

-- ------------------------------------------------------------------ site clock and settings
CREATE OR REPLACE FUNCTION app_private.site_tz() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT n.name FROM pg_catalog.pg_timezone_names n
                    WHERE n.name = btrim((SELECT s.timezone FROM public.db_sitesettings s ORDER BY s.id LIMIT 1)) LIMIT 1), 'UTC')
$$;
CREATE OR REPLACE FUNCTION app_private.site_today() RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT (now() AT TIME ZONE app_private.site_tz())::date $$;
CREATE OR REPLACE FUNCTION app_private.site_clock() RETURNS time
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT (now() AT TIME ZONE app_private.site_tz())::time(0) $$;
CREATE OR REPLACE FUNCTION app_private.site_clock_text() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT lower(to_char(now() AT TIME ZONE app_private.site_tz(), 'HH12:MI:SS am')) $$;
CREATE OR REPLACE FUNCTION app_private.round_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT coalesce((SELECT s.round_off = 1 FROM public.db_sitesettings s ORDER BY s.id LIMIT 1), false) $$;
CREATE OR REPLACE FUNCTION app_private.tax_disabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT coalesce((SELECT s.disable_tax = 1 FROM public.db_sitesettings s ORDER BY s.id LIMIT 1), false) $$;

-- Document numbers (SL0042, PU0007...) use the same trigger as items and customers.
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_sales          FOR EACH ROW EXECUTE FUNCTION app_private.set_code('sales_code', 'sales_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_salesreturn    FOR EACH ROW EXECUTE FUNCTION app_private.set_code('return_code', 'sales_return_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_purchase       FOR EACH ROW EXECUTE FUNCTION app_private.set_code('purchase_code', 'purchase_init');
CREATE TRIGGER trg_code BEFORE INSERT ON public.db_purchasereturn FOR EACH ROW EXECUTE FUNCTION app_private.set_code('return_code', 'purchase_return_init');

-- ------------------------------------------------------------------ line and order calculations (the original's formulas)
-- Per line:  amount = qty x price;  discount = % of amount, or fixed PER UNIT x qty;
--            tax = rate on (amount - discount) [inclusive: extracted from it];  total = amount - discount (+ tax unless inclusive)
CREATE TYPE app_private.calc_line AS (
  item_id integer, qty numeric, price numeric, tax_id integer, tax_type text, tax_rate numeric, disc_type text, disc_input numeric,
  disc_amt numeric, tax_amt numeric, total_cost numeric, unit_total_cost numeric, description text, purchase_price numeric);

CREATE OR REPLACE FUNCTION app_private.calc_lines(p_items jsonb, p_prev jsonb DEFAULT '{}'::jsonb)
RETURNS SETOF app_private.calc_line
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e jsonb; n integer := 0; it record; r app_private.calc_line;
  v_item integer; v_qty numeric; v_price numeric; v_tid integer; v_rate numeric; v_ttype text; v_dtype text; v_din numeric;
  v_amt numeric; v_disc numeric; v_taxable numeric; v_tax numeric; v_total numeric; v_noTax boolean := app_private.tax_disabled();
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one item'; END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    n := n + 1;
    v_item := nullif(e ->> 'item_id', '')::integer;
    v_qty := nullif(e ->> 'qty', '')::numeric;
    v_price := coalesce(nullif(e ->> 'price', '')::numeric, 0);
    SELECT i.id, i.item_name, i.tax_type, i.purchase_price INTO it FROM public.db_items i WHERE i.id = v_item;
    IF it.id IS NULL THEN RAISE EXCEPTION 'Line %: item not found', n; END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Line % (%): quantity must be more than zero', n, it.item_name; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'Line % (%): price cannot be negative', n, it.item_name; END IF;
    v_ttype := coalesce(nullif(e ->> 'tax_type', ''), it.tax_type, 'Exclusive');
    IF v_ttype NOT IN ('Inclusive', 'Exclusive') THEN RAISE EXCEPTION 'Line %: tax type must be Inclusive or Exclusive', n; END IF;
    v_dtype := coalesce(nullif(e ->> 'discount_type', ''), 'Percentage');
    IF v_dtype NOT IN ('Percentage', 'Fixed') THEN RAISE EXCEPTION 'Line %: discount type must be Percentage or Fixed', n; END IF;
    v_din := coalesce(nullif(e ->> 'discount_input', '')::numeric, 0);
    IF v_din < 0 OR (v_dtype = 'Percentage' AND v_din > 100) THEN RAISE EXCEPTION 'Line % (%): the discount is not valid', n, it.item_name; END IF;

    v_tid := CASE WHEN v_noTax THEN NULL ELSE nullif(e ->> 'tax_id', '')::integer END;
    v_rate := 0;
    IF v_tid IS NOT NULL AND v_tid > 0 THEN
      SELECT t.tax INTO v_rate FROM public.db_tax t WHERE t.id = v_tid;
      IF NOT FOUND THEN RAISE EXCEPTION 'Line %: tax not found', n; END IF;
    ELSE v_tid := NULL; END IF;

    v_amt := v_qty * v_price;
    v_disc := round(CASE WHEN v_dtype = 'Percentage' THEN v_amt * v_din / 100 ELSE v_din * v_qty END, 2);
    IF v_disc > v_amt THEN RAISE EXCEPTION 'Line % (%): the discount is more than the line total', n, it.item_name; END IF;
    v_taxable := v_amt - v_disc;
    v_tax := round(CASE WHEN v_ttype = 'Inclusive' THEN v_taxable * v_rate / (100 + v_rate) ELSE v_taxable * v_rate / 100 END, 2);
    v_total := round(v_taxable + CASE WHEN v_ttype = 'Inclusive' THEN 0 ELSE v_tax END, 2);

    r.item_id := v_item; r.qty := v_qty; r.price := v_price; r.tax_id := v_tid; r.tax_type := v_ttype; r.tax_rate := v_rate;
    r.disc_type := v_dtype; r.disc_input := v_din; r.disc_amt := v_disc; r.tax_amt := v_tax; r.total_cost := v_total;
    r.unit_total_cost := round(CASE WHEN v_ttype = 'Exclusive' THEN v_price + v_price * v_rate / 100 ELSE v_price END - v_disc / v_qty, 2);
    r.description := nullif(btrim(coalesce(e ->> 'description', '')), '');
    r.purchase_price := coalesce(nullif(p_prev ->> v_item::text, '')::numeric, it.purchase_price);
    RETURN NEXT r;
  END LOOP;
END
$$;

-- Order level: other charges (+ their tax), order discount, rounding.
CREATE OR REPLACE FUNCTION app_private.calc_totals(p_subtotal numeric, p_oc_input numeric, p_oc_tax_id integer, p_disc_input numeric, p_disc_type text)
RETURNS TABLE (other_charges_amt numeric, discount_amt numeric, grand_total numeric, round_off numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_oc numeric := coalesce(p_oc_input, 0); v_rate numeric := 0; v_oc_total numeric; v_taxable numeric; v_disc numeric := 0; v_after numeric;
BEGIN
  IF v_oc < 0 THEN RAISE EXCEPTION 'Other charges cannot be negative'; END IF;
  IF coalesce(p_disc_input, 0) < 0 THEN RAISE EXCEPTION 'The discount cannot be negative'; END IF;
  IF p_oc_tax_id IS NOT NULL AND NOT app_private.tax_disabled() THEN
    SELECT t.tax INTO v_rate FROM public.db_tax t WHERE t.id = p_oc_tax_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tax for other charges not found'; END IF;
  END IF;
  v_oc_total := round(v_oc + v_oc * v_rate / 100, 2);
  v_taxable := p_subtotal + v_oc_total;
  IF coalesce(p_disc_input, 0) > 0 THEN
    IF p_disc_type = 'in_percentage' THEN
      IF p_disc_input > 100 THEN RAISE EXCEPTION 'The discount cannot be more than 100%%'; END IF;
      v_disc := round(v_taxable * p_disc_input / 100, 2);
    ELSIF p_disc_type = 'in_fixed' THEN v_disc := round(p_disc_input, 2);
    ELSE RAISE EXCEPTION 'Discount type must be a percentage or a fixed amount'; END IF;
    IF v_disc > v_taxable THEN RAISE EXCEPTION 'The discount is more than the total'; END IF;
  END IF;
  v_after := v_taxable - v_disc;
  other_charges_amt := v_oc_total; discount_amt := v_disc;
  grand_total := CASE WHEN app_private.round_enabled() THEN round(v_after, 0) ELSE round(v_after, 2) END;
  round_off := round(grand_total - v_after, 2);
  RETURN NEXT;
END
$$;

-- ------------------------------------------------------------------ keep payment status, dues and statements in step
CREATE OR REPLACE FUNCTION app_private.pay_status(p_total numeric, p_paid numeric) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_paid >= p_total THEN 'Paid' WHEN p_paid = 0 THEN 'Unpaid' ELSE 'Partial' END
$$;

-- db_customer_payments is the customer statement: one row per payment batch, rebuilt from the sale payments (as the original did).
CREATE OR REPLACE FUNCTION app_private.rebuild_customer_payments(p_cust integer) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.db_customer_payments WHERE customer_id = p_cust;
  INSERT INTO public.db_customer_payments (salespayment_id, customer_id, payment_date, payment_type, payment, payment_note, created_date, created_time, created_by, status)
  SELECT min(a.id), b.customer_id, a.payment_date, a.payment_type, coalesce(sum(a.payment), 0), min(a.payment_note), a.created_date, a.created_time, min(a.created_by), 1
    FROM public.db_salespayments a JOIN public.db_sales b ON b.id = a.sales_id
   WHERE b.customer_id = p_cust
   GROUP BY b.customer_id, a.payment_type, a.payment_date, a.created_time, a.created_date
$$;

CREATE OR REPLACE FUNCTION app_private.recompute_customer(p_cust integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.db_customers c SET
    sales_due = (SELECT coalesce(sum(grand_total), 0) - coalesce(sum(paid_amount), 0) FROM public.db_sales WHERE customer_id = p_cust AND sales_status = 'Final'),
    sales_return_due = (SELECT coalesce(sum(grand_total), 0) - coalesce(sum(paid_amount), 0) FROM public.db_salesreturn WHERE customer_id = p_cust)
  WHERE c.id = p_cust;
  PERFORM app_private.rebuild_customer_payments(p_cust);
END
$$;

CREATE OR REPLACE FUNCTION app_private.recompute_sale(p_sale integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total numeric; v_paid numeric; v_cust integer;
BEGIN
  SELECT grand_total, customer_id INTO v_total, v_cust FROM public.db_sales WHERE id = p_sale;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(sum(payment), 0) INTO v_paid FROM public.db_salespayments WHERE sales_id = p_sale;
  UPDATE public.db_sales SET paid_amount = v_paid, payment_status = app_private.pay_status(coalesce(v_total, 0), v_paid) WHERE id = p_sale;
  PERFORM app_private.recompute_customer(v_cust);
END
$$;

-- Who may touch an existing document: anyone allowed to see all users' invoices, otherwise only their own.
CREATE OR REPLACE FUNCTION app_private.may_touch(p_created_by text, p_all_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT app_private.has_perm(p_all_key) OR upper(coalesce(p_created_by, '')) = upper(coalesce(app_private.me_username(), '#'))
$$;

-- Adds payments to a sale. The part above what is owed becomes "change" (POS), never over-payment.
CREATE OR REPLACE FUNCTION app_private.apply_sale_payments(p_sale integer, p_total numeric, p_pay_date date, p_payments jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE e jsonb; v_amt numeric; v_type text; v_left numeric := p_total; v_apply numeric;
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
    INSERT INTO public.db_salespayments (sales_id, payment_date, payment_type, payment, payment_note, change_return, created_date, created_time, created_by, status)
    VALUES (p_sale, p_pay_date, v_type, v_apply, nullif(btrim(coalesce(e ->> 'note', '')), ''), round(v_amt - v_apply, 2),
            app_private.site_today(), app_private.site_clock(), app_private.me_username(), 1);
    v_left := v_left - v_apply;
  END LOOP;
END
$$;

-- ------------------------------------------------------------------ SAVE A SALE (new or edited; POS or Sales form)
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

-- ------------------------------------------------------------------ delete sales, add/remove sale payments
CREATE OR REPLACE FUNCTION public.delete_sales(p_ids integer[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s record; v_items integer[]; v_n integer := 0;
BEGIN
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
  IF NOT app_private.has_perm('sales_payment_delete') THEN RAISE EXCEPTION 'You do not have permission to delete payments'; END IF;
  SELECT sp.sales_id, s.created_by INTO v_sale, v_by FROM public.db_salespayments sp JOIN public.db_sales s ON s.id = sp.sales_id WHERE sp.id = p_id;
  IF v_sale IS NULL THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF NOT app_private.may_touch(v_by, 'view_all_users_sales_invoices') THEN RAISE EXCEPTION 'You can only change your own invoices'; END IF;
  DELETE FROM public.db_salespayments WHERE id = p_id;
  PERFORM app_private.recompute_sale(v_sale);
END
$$;

-- ------------------------------------------------------------------ POS hold lists
CREATE OR REPLACE FUNCTION public.save_hold(p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id integer := nullif(p ->> 'id', '')::integer; v_cust integer := nullif(p ->> 'customer_id', '')::integer;
  v_oc numeric := nullif(p ->> 'other_charges_input', '')::numeric; v_octax integer := nullif(p ->> 'other_charges_tax_id', '')::integer;
  v_din numeric := nullif(p ->> 'discount_to_all_input', '')::numeric; v_dtype text := coalesce(nullif(p ->> 'discount_to_all_type', ''), 'in_percentage');
  v_sub numeric; v_tot record; v_lines jsonb;
BEGIN
  IF NOT app_private.has_any_perm(ARRAY['pos', 'sales_add', 'sales_edit']) THEN RAISE EXCEPTION 'You do not have permission to hold invoices'; END IF;
  IF v_cust IS NULL OR NOT EXISTS (SELECT 1 FROM public.db_customers WHERE id = v_cust) THEN RAISE EXCEPTION 'Choose a customer'; END IF;
  v_lines := (SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM app_private.calc_lines(p -> 'items') c);
  SELECT coalesce(sum(l.total_cost), 0) INTO v_sub FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;
  SELECT * INTO v_tot FROM app_private.calc_totals(v_sub, v_oc, v_octax, v_din, v_dtype);
  IF v_id IS NULL THEN
    INSERT INTO public.db_hold (reference_no, sales_date, sales_status, customer_id, other_charges_input, other_charges_tax_id, other_charges_amt, discount_to_all_input, discount_to_all_type,
                                tot_discount_to_all_amt, subtotal, round_off, grand_total, sales_note, pos)
    VALUES (nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), coalesce(nullif(p ->> 'sales_date', '')::date, app_private.site_today()), 'Final', v_cust, nullif(v_oc, 0), v_octax, nullif(v_tot.other_charges_amt, 0),
            nullif(v_din, 0), v_dtype, nullif(v_tot.discount_amt, 0), v_sub, nullif(v_tot.round_off, 0), v_tot.grand_total, nullif(btrim(coalesce(p ->> 'sales_note', '')), ''), 1)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.db_hold SET reference_no = nullif(btrim(coalesce(p ->> 'reference_no', '')), ''), customer_id = v_cust, other_charges_input = nullif(v_oc, 0), other_charges_tax_id = v_octax,
           other_charges_amt = nullif(v_tot.other_charges_amt, 0), discount_to_all_input = nullif(v_din, 0), discount_to_all_type = v_dtype, tot_discount_to_all_amt = nullif(v_tot.discount_amt, 0),
           subtotal = v_sub, round_off = nullif(v_tot.round_off, 0), grand_total = v_tot.grand_total, sales_note = nullif(btrim(coalesce(p ->> 'sales_note', '')), '')
     WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Held invoice not found'; END IF;
    DELETE FROM public.db_holditems WHERE hold_id = v_id;
  END IF;
  INSERT INTO public.db_holditems (hold_id, item_id, description, sales_qty, price_per_unit, tax_type, tax_id, tax_amt, discount_type, discount_input, discount_amt, unit_total_cost, total_cost)
  SELECT v_id, l.item_id, l.description, l.qty, l.price, l.tax_type, l.tax_id, nullif(l.tax_amt, 0), l.disc_type, nullif(l.disc_input, 0), nullif(l.disc_amt, 0), l.unit_total_cost, l.total_cost FROM jsonb_populate_recordset(NULL::app_private.calc_line, v_lines) l;
  RETURN v_id;
END
$$;

REVOKE ALL ON FUNCTION public.save_sale(jsonb), public.delete_sales(integer[]), public.add_sale_payment(integer, numeric, text, text, date), public.delete_sale_payment(integer), public.save_hold(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_sale(jsonb), public.delete_sales(integer[]), public.add_sale_payment(integer, numeric, text, text, date), public.delete_sale_payment(integer), public.save_hold(jsonb) TO authenticated;
-- internal helpers are not callable from the app
REVOKE ALL ON FUNCTION app_private.calc_lines(jsonb, jsonb), app_private.calc_totals(numeric, numeric, integer, numeric, text), app_private.apply_sale_payments(integer, numeric, date, jsonb),
  app_private.recompute_sale(integer), app_private.recompute_customer(integer), app_private.rebuild_customer_payments(integer) FROM PUBLIC, anon, authenticated;
