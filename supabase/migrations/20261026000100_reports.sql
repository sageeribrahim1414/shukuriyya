-- Phase 4: reports and dashboard.
-- Each report is a function returning ONE json value: { count, totals, rows }. The database does the summing,
-- so totals are exact however many records there are (the browser connection returns at most 1000 rows at a time).
-- Rows are paged with p_limit / p_offset; ask for a large p_limit to export everything.
-- Definitions follow the original application (Final sales only, Received purchases only, etc.).

-- The site clock: validate the configured time zone cheaply (the previous version scanned the system list of
-- every zone on each call, which made per-row use very slow).
CREATE OR REPLACE FUNCTION app_private.site_tz() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v text := btrim(coalesce((SELECT s.timezone FROM public.db_sitesettings s ORDER BY s.id LIMIT 1), ''));
BEGIN
  IF v = '' THEN RETURN 'UTC'; END IF;
  PERFORM now() AT TIME ZONE v;      -- raises if the name is not a real time zone
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RETURN 'UTC';
END
$$;

CREATE OR REPLACE FUNCTION app_private.require_perm(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app_private.has_perm(p_key) THEN RAISE EXCEPTION 'You do not have permission to view this report'; END IF;
END
$$;

-- a payment-status filter shared by the sales and purchase reports (same rules as the original)
CREATE OR REPLACE FUNCTION app_private.pay_filter(p_status text, p_total numeric, p_paid numeric) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p_status, '') = ''
      OR (p_status = 'Paid'    AND p_total = coalesce(p_paid, 0))
      OR (p_status = 'Unpaid'  AND coalesce(p_paid, 0) = 0)
      OR (p_status = 'Partial' AND p_total <> coalesce(p_paid, 0) AND coalesce(p_paid, 0) > 0)
$$;

-- ================================================================== SALES
CREATE OR REPLACE FUNCTION public.report_sales(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_customer integer DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb; v_today date := app_private.site_today();
BEGIN
  PERFORM app_private.require_perm('sales_report');
  WITH f AS (
    SELECT s.id, s.sales_code AS code, s.sales_date AS date, c.customer_code AS party_code, c.customer_name AS party, s.grand_total AS total, coalesce(s.paid_amount, 0) AS paid,
           s.grand_total - coalesce(s.paid_amount, 0) AS due,
           CASE WHEN coalesce(s.paid_amount, 0) = 0 OR (s.grand_total <> s.paid_amount AND s.paid_amount > 0) THEN v_today - s.sales_date ELSE 0 END AS days_open
      FROM public.db_sales s JOIN public.db_customers c ON c.id = s.customer_id
     WHERE s.sales_status = 'Final' AND (p_from IS NULL OR s.sales_date >= p_from) AND (p_to IS NULL OR s.sales_date <= p_to)
       AND (p_customer IS NULL OR s.customer_id = p_customer) AND app_private.pay_filter(p_status, s.grand_total, s.paid_amount))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('total', coalesce(sum(total), 0), 'paid', coalesce(sum(paid), 0), 'due', coalesce(sum(due), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.report_sales_returns(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_customer integer DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('sales_return_report');
  WITH f AS (
    SELECT r.id, r.return_code AS code, r.return_date AS date, coalesce(s.sales_code, '') AS invoice, c.customer_code AS party_code, c.customer_name AS party,
           r.grand_total AS total, coalesce(r.paid_amount, 0) AS paid, r.grand_total - coalesce(r.paid_amount, 0) AS due
      FROM public.db_salesreturn r JOIN public.db_customers c ON c.id = r.customer_id LEFT JOIN public.db_sales s ON s.id = r.sales_id
     WHERE (p_from IS NULL OR r.return_date >= p_from) AND (p_to IS NULL OR r.return_date <= p_to) AND (p_customer IS NULL OR r.customer_id = p_customer))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('total', coalesce(sum(total), 0), 'paid', coalesce(sum(paid), 0), 'due', coalesce(sum(due), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.report_item_sales(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_item integer DEFAULT NULL, p_category integer DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('item_sales_report');
  WITH f AS (
    SELECT l.id, s.id AS doc_id, s.sales_code AS code, s.sales_date AS date, c.customer_code AS party_code, c.customer_name AS party, i.item_name AS item, l.sales_qty AS qty, coalesce(l.total_cost, 0) AS total
      FROM public.db_salesitems l JOIN public.db_sales s ON s.id = l.sales_id JOIN public.db_items i ON i.id = l.item_id JOIN public.db_customers c ON c.id = s.customer_id
     WHERE s.sales_status = 'Final' AND (p_from IS NULL OR s.sales_date >= p_from) AND (p_to IS NULL OR s.sales_date <= p_to)
       AND (p_item IS NULL OR l.item_id = p_item) AND (p_category IS NULL OR i.category_id = p_category))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('qty', coalesce(sum(qty), 0), 'total', coalesce(sum(total), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.code, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, code, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.report_sales_payments(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_customer integer DEFAULT NULL, p_type text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('sales_payments_report');
  WITH f AS (
    SELECT a.id, s.id AS doc_id, s.sales_code AS code, a.payment_date AS date, c.customer_code AS party_code, c.customer_name AS party, a.payment_type AS type,
           a.payment_note AS note, a.payment AS amount, a.created_by AS by
      FROM public.db_salespayments a JOIN public.db_sales s ON s.id = a.sales_id JOIN public.db_customers c ON c.id = s.customer_id
     WHERE s.sales_status = 'Final' AND a.payment > 0 AND (p_from IS NULL OR a.payment_date >= p_from) AND (p_to IS NULL OR a.payment_date <= p_to)
       AND (p_customer IS NULL OR s.customer_id = p_customer) AND (coalesce(p_type, '') = '' OR a.payment_type = p_type))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('amount', coalesce(sum(amount), 0)) FROM f),
    'by_type', (SELECT coalesce(jsonb_object_agg(type, t), '{}'::jsonb) FROM (SELECT type, sum(amount) t FROM f GROUP BY type) z),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

-- ================================================================== PURCHASES
CREATE OR REPLACE FUNCTION public.report_purchases(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_supplier integer DEFAULT NULL, p_status text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb; v_today date := app_private.site_today();
BEGIN
  PERFORM app_private.require_perm('purchase_report');
  WITH f AS (
    SELECT s.id, s.purchase_code AS code, s.purchase_date AS date, c.supplier_code AS party_code, c.supplier_name AS party, s.grand_total AS total, coalesce(s.paid_amount, 0) AS paid,
           s.grand_total - coalesce(s.paid_amount, 0) AS due,
           CASE WHEN coalesce(s.paid_amount, 0) = 0 OR (s.grand_total <> s.paid_amount AND s.paid_amount > 0) THEN v_today - s.purchase_date ELSE 0 END AS days_open
      FROM public.db_purchase s JOIN public.db_suppliers c ON c.id = s.supplier_id
     WHERE s.purchase_status = 'Received' AND (p_from IS NULL OR s.purchase_date >= p_from) AND (p_to IS NULL OR s.purchase_date <= p_to)
       AND (p_supplier IS NULL OR s.supplier_id = p_supplier) AND app_private.pay_filter(p_status, s.grand_total, s.paid_amount))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('total', coalesce(sum(total), 0), 'paid', coalesce(sum(paid), 0), 'due', coalesce(sum(due), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.report_purchase_returns(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_supplier integer DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('purchase_return_report');
  WITH f AS (
    SELECT r.id, r.return_code AS code, r.return_date AS date, coalesce(s.purchase_code, '') AS invoice, c.supplier_code AS party_code, c.supplier_name AS party,
           r.grand_total AS total, coalesce(r.paid_amount, 0) AS paid, r.grand_total - coalesce(r.paid_amount, 0) AS due
      FROM public.db_purchasereturn r JOIN public.db_suppliers c ON c.id = r.supplier_id LEFT JOIN public.db_purchase s ON s.id = r.purchase_id
     WHERE (p_from IS NULL OR r.return_date >= p_from) AND (p_to IS NULL OR r.return_date <= p_to) AND (p_supplier IS NULL OR r.supplier_id = p_supplier))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('total', coalesce(sum(total), 0), 'paid', coalesce(sum(paid), 0), 'due', coalesce(sum(due), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.report_item_purchases(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_item integer DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('item_purchase_report');
  WITH f AS (
    SELECT l.id, s.id AS doc_id, s.purchase_code AS code, s.purchase_date AS date, c.supplier_code AS party_code, c.supplier_name AS party, i.item_name AS item, l.purchase_qty AS qty, coalesce(l.total_cost, 0) AS total
      FROM public.db_purchaseitems l JOIN public.db_purchase s ON s.id = l.purchase_id JOIN public.db_items i ON i.id = l.item_id JOIN public.db_suppliers c ON c.id = s.supplier_id
     WHERE s.purchase_status = 'Received' AND (p_from IS NULL OR s.purchase_date >= p_from) AND (p_to IS NULL OR s.purchase_date <= p_to) AND (p_item IS NULL OR l.item_id = p_item))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('qty', coalesce(sum(qty), 0), 'total', coalesce(sum(total), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.code, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, code, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.report_purchase_payments(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_supplier integer DEFAULT NULL, p_type text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('purchase_payments_report');
  WITH f AS (
    SELECT a.id, s.id AS doc_id, s.purchase_code AS code, a.payment_date AS date, c.supplier_code AS party_code, c.supplier_name AS party, a.payment_type AS type,
           a.payment_note AS note, a.payment AS amount, a.created_by AS by
      FROM public.db_purchasepayments a JOIN public.db_purchase s ON s.id = a.purchase_id JOIN public.db_suppliers c ON c.id = s.supplier_id
     WHERE s.purchase_status = 'Received' AND (p_from IS NULL OR a.payment_date >= p_from) AND (p_to IS NULL OR a.payment_date <= p_to)
       AND (p_supplier IS NULL OR s.supplier_id = p_supplier) AND (coalesce(p_type, '') = '' OR a.payment_type = p_type))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('amount', coalesce(sum(amount), 0)) FROM f),
    'by_type', (SELECT coalesce(jsonb_object_agg(type, t), '{}'::jsonb) FROM (SELECT type, sum(amount) t FROM f GROUP BY type) z),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

-- ================================================================== EXPENSES, STOCK, EXPIRY
CREATE OR REPLACE FUNCTION public.report_expenses(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_category integer DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('expense_report');
  WITH f AS (
    SELECT e.id, e.expense_code AS code, e.expense_date AS date, c.category_name AS category, e.expense_for AS for_what, e.reference_no AS reference, e.note, e.expense_amt AS amount, e.created_by AS by
      FROM public.db_expense e JOIN public.db_expense_category c ON c.id = e.category_id
     WHERE (p_from IS NULL OR e.expense_date >= p_from) AND (p_to IS NULL OR e.expense_date <= p_to) AND (p_category IS NULL OR e.category_id = p_category))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('amount', coalesce(sum(amount), 0)) FROM f),
    'by_category', (SELECT coalesce(jsonb_object_agg(category, t), '{}'::jsonb) FROM (SELECT category, sum(amount) t FROM f GROUP BY category) z),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

-- stock value = purchase price x stock (as the original). p_group: 'item' (default) | 'brand' | 'category'
CREATE OR REPLACE FUNCTION public.report_stock(p_brand integer DEFAULT NULL, p_category integer DEFAULT NULL, p_item integer DEFAULT NULL, p_low boolean DEFAULT false, p_group text DEFAULT 'item', p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('stock_report');
  WITH f AS (
    SELECT i.id, i.item_code AS code, i.item_name AS item, coalesce(b.brand_name, '') AS brand, coalesce(c.category_name, '') AS category, coalesce(i.purchase_price, 0) AS purchase_price,
           coalesce(t.tax_name, '') AS tax, i.tax_type, coalesce(i.sales_price, 0) AS sales_price, coalesce(i.stock, 0) AS stock, coalesce(i.alert_qty, 0) AS alert_qty,
           coalesce(i.purchase_price, 0) * coalesce(i.stock, 0) AS stock_value, i.brand_id, i.category_id
      FROM public.db_items i LEFT JOIN public.db_tax t ON t.id = i.tax_id LEFT JOIN public.db_brands b ON b.id = i.brand_id LEFT JOIN public.db_category c ON c.id = i.category_id
     WHERE (p_brand IS NULL OR i.brand_id = p_brand) AND (p_category IS NULL OR i.category_id = p_category) AND (p_item IS NULL OR i.id = p_item)
       AND (NOT coalesce(p_low, false) OR (coalesce(i.alert_qty, 0) > 0 AND coalesce(i.stock, 0) <= i.alert_qty))),
  g AS (
    SELECT CASE p_group WHEN 'brand' THEN coalesce(nullif(brand, ''), '(No brand)') WHEN 'category' THEN coalesce(nullif(category, ''), '(No category)') END AS name,
           count(*) AS items, sum(stock) AS stock, sum(stock_value) AS stock_value
      FROM f WHERE p_group IN ('brand', 'category') GROUP BY 1)
  SELECT jsonb_build_object(
    'count', CASE WHEN p_group IN ('brand', 'category') THEN (SELECT count(*) FROM g) ELSE (SELECT count(*) FROM f) END,
    'totals', (SELECT jsonb_build_object('stock', coalesce(sum(stock), 0), 'stock_value', coalesce(sum(stock_value), 0), 'items', count(*)) FROM f),
    'rows', CASE WHEN p_group IN ('brand', 'category')
      THEN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name), '[]'::jsonb) FROM (SELECT * FROM g ORDER BY name LIMIT p_limit OFFSET p_offset) x)
      ELSE (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY id LIMIT p_limit OFFSET p_offset) x) END) INTO v;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.report_expired_items(p_to date DEFAULT NULL, p_item integer DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb; v_to date := coalesce(p_to, app_private.site_today());
BEGIN
  PERFORM app_private.require_perm('expired_items_report');
  WITH f AS (
    SELECT i.id, i.item_code AS code, i.item_name AS item, i.expire_date, coalesce(i.stock, 0) AS stock, i.lot_number AS lot, v_to - i.expire_date AS days_past
      FROM public.db_items i WHERE i.expire_date IS NOT NULL AND i.expire_date <= v_to AND (p_item IS NULL OR i.id = p_item))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('stock', coalesce(sum(stock), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.expire_date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY expire_date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

-- ================================================================== PROFIT AND LOSS
-- Same arithmetic as the original report:
--   gross profit = (sales line totals - cost of the goods sold) - (returned line totals - cost of the goods returned)
--   net profit   = gross profit - (sales tax - returned tax) - expenses
CREATE OR REPLACE FUNCTION public.report_profit_loss(p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('profit_report');
  WITH
  sa AS (SELECT id, grand_total, paid_amount, other_charges_amt, tot_discount_to_all_amt FROM public.db_sales WHERE sales_status = 'Final' AND (p_from IS NULL OR sales_date >= p_from) AND (p_to IS NULL OR sales_date <= p_to)),
  sl AS (SELECT sales_qty, purchase_price, total_cost, tax_amt FROM public.db_salesitems WHERE sales_id IN (SELECT id FROM sa)),
  rt AS (SELECT id, grand_total, paid_amount, other_charges_amt, tot_discount_to_all_amt FROM public.db_salesreturn WHERE (p_from IS NULL OR return_date >= p_from) AND (p_to IS NULL OR return_date <= p_to)),
  rl AS (SELECT return_qty, purchase_price, total_cost, tax_amt FROM public.db_salesitemsreturn WHERE return_id IN (SELECT id FROM rt)),
  pu AS (SELECT id, grand_total, paid_amount, other_charges_amt, tot_discount_to_all_amt FROM public.db_purchase WHERE purchase_status = 'Received' AND (p_from IS NULL OR purchase_date >= p_from) AND (p_to IS NULL OR purchase_date <= p_to)),
  pl AS (SELECT tax_amt FROM public.db_purchaseitems WHERE purchase_id IN (SELECT id FROM pu)),
  pr AS (SELECT id, grand_total, paid_amount, other_charges_amt, tot_discount_to_all_amt FROM public.db_purchasereturn WHERE (p_from IS NULL OR return_date >= p_from) AND (p_to IS NULL OR return_date <= p_to)),
  prl AS (SELECT tax_amt FROM public.db_purchaseitemsreturn WHERE return_id IN (SELECT id FROM pr)),
  ex AS (SELECT coalesce(sum(expense_amt), 0) AS t FROM public.db_expense WHERE (p_from IS NULL OR expense_date >= p_from) AND (p_to IS NULL OR expense_date <= p_to)),
  m AS (SELECT
      (SELECT coalesce(sum(se.qty * i.purchase_price), 0) FROM public.db_stockentry se JOIN public.db_items i ON i.id = se.item_id) AS opening_stock_price,
      (SELECT coalesce(sum(total_cost), 0) FROM sl) AS sales_lines, (SELECT coalesce(sum(sales_qty * purchase_price), 0) FROM sl) AS sales_cost, (SELECT coalesce(sum(tax_amt), 0) FROM sl) AS sales_tax,
      (SELECT coalesce(sum(total_cost), 0) FROM rl) AS ret_lines, (SELECT coalesce(sum(return_qty * purchase_price), 0) FROM rl) AS ret_cost, (SELECT coalesce(sum(tax_amt), 0) FROM rl) AS ret_tax,
      (SELECT coalesce(sum(grand_total), 0) FROM sa) AS sal_grand, (SELECT coalesce(sum(paid_amount), 0) FROM sa) AS sal_paid, (SELECT coalesce(sum(other_charges_amt), 0) FROM sa) AS sal_other, (SELECT coalesce(sum(tot_discount_to_all_amt), 0) FROM sa) AS sal_disc,
      (SELECT coalesce(sum(grand_total), 0) FROM rt) AS sr_grand, (SELECT coalesce(sum(paid_amount), 0) FROM rt) AS sr_paid, (SELECT coalesce(sum(other_charges_amt), 0) FROM rt) AS sr_other, (SELECT coalesce(sum(tot_discount_to_all_amt), 0) FROM rt) AS sr_disc,
      (SELECT coalesce(sum(grand_total), 0) FROM pu) AS pur_grand, (SELECT coalesce(sum(paid_amount), 0) FROM pu) AS pur_paid, (SELECT coalesce(sum(other_charges_amt), 0) FROM pu) AS pur_other, (SELECT coalesce(sum(tot_discount_to_all_amt), 0) FROM pu) AS pur_disc,
      (SELECT coalesce(sum(tax_amt), 0) FROM pl) AS pur_tax,
      (SELECT coalesce(sum(grand_total), 0) FROM pr) AS pr_grand, (SELECT coalesce(sum(paid_amount), 0) FROM pr) AS pr_paid, (SELECT coalesce(sum(other_charges_amt), 0) FROM pr) AS pr_other, (SELECT coalesce(sum(tot_discount_to_all_amt), 0) FROM pr) AS pr_disc,
      (SELECT coalesce(sum(tax_amt), 0) FROM prl) AS pr_tax,
      (SELECT count(*) FROM sa) AS sales_count, (SELECT count(*) FROM pu) AS purchase_count, (SELECT t FROM ex) AS expenses)
  SELECT jsonb_build_object(
    'opening_stock_price', opening_stock_price,
    'sales_total', sal_grand - sales_tax, 'sales_tax', sales_tax, 'sales_other_charges', sal_other, 'sales_discount', sal_disc, 'sales_paid', sal_paid, 'sales_due', sal_grand - sal_paid, 'sales_count', sales_count,
    'sales_return_total', sr_grand - ret_tax, 'sales_return_tax', ret_tax, 'sales_return_other_charges', sr_other, 'sales_return_discount', sr_disc, 'sales_return_paid', sr_paid, 'sales_return_due', sr_grand - sr_paid,
    'purchase_total', pur_grand - pur_tax, 'purchase_tax', pur_tax, 'purchase_other_charges', pur_other, 'purchase_discount', pur_disc, 'purchase_paid', pur_paid, 'purchase_due', pur_grand - pur_paid, 'purchase_count', purchase_count,
    'purchase_return_total', pr_grand - pr_tax, 'purchase_return_tax', pr_tax, 'purchase_return_other_charges', pr_other, 'purchase_return_discount', pr_disc, 'purchase_return_paid', pr_paid, 'purchase_return_due', pr_grand - pr_paid,
    'expenses', expenses,
    'net_sales', sales_lines, 'returns', ret_lines, 'cost_of_goods_sold', sales_cost - ret_cost,
    'gross_profit', (sales_lines - sales_cost) - (ret_lines - ret_cost),
    'net_profit', ((sales_lines - sales_cost) - (ret_lines - ret_cost)) - (sales_tax - ret_tax) - expenses) INTO v
  FROM m;
  RETURN v;
END
$$;

-- profit per item: sales less returns in the period, against the cost recorded on each line
CREATE OR REPLACE FUNCTION public.report_profit_by_item(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('profit_report');
  WITH s AS (
    SELECT l.item_id, sum(l.sales_qty) AS qty, sum(l.total_cost) AS total, sum(l.sales_qty * l.purchase_price) AS cost
      FROM public.db_salesitems l JOIN public.db_sales h ON h.id = l.sales_id
     WHERE h.sales_status = 'Final' AND (p_from IS NULL OR h.sales_date >= p_from) AND (p_to IS NULL OR h.sales_date <= p_to) GROUP BY l.item_id),
  r AS (
    SELECT l.item_id, sum(l.return_qty) AS qty, sum(l.total_cost) AS total, sum(l.return_qty * l.purchase_price) AS cost
      FROM public.db_salesitemsreturn l JOIN public.db_salesreturn h ON h.id = l.return_id
     WHERE (p_from IS NULL OR h.return_date >= p_from) AND (p_to IS NULL OR h.return_date <= p_to) GROUP BY l.item_id),
  f AS (
    SELECT i.id, i.item_code AS code, i.item_name AS item, coalesce(s.qty, 0) AS sold_qty, coalesce(r.qty, 0) AS returned_qty, coalesce(s.qty, 0) - coalesce(r.qty, 0) AS net_qty,
           coalesce(s.total, 0) - coalesce(r.total, 0) AS sales, coalesce(s.cost, 0) - coalesce(r.cost, 0) AS cost,
           (coalesce(s.total, 0) - coalesce(r.total, 0)) - (coalesce(s.cost, 0) - coalesce(r.cost, 0)) AS profit
      FROM public.db_items i LEFT JOIN s ON s.item_id = i.id LEFT JOIN r ON r.item_id = i.id WHERE s.item_id IS NOT NULL OR r.item_id IS NOT NULL)
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('net_qty', coalesce(sum(net_qty), 0), 'sales', coalesce(sum(sales), 0), 'cost', coalesce(sum(cost), 0), 'profit', coalesce(sum(profit), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.profit DESC, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY profit DESC, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

-- profit per invoice (returns made against the invoice are taken off)
CREATE OR REPLACE FUNCTION public.report_profit_by_invoice(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.require_perm('profit_report');
  WITH f AS (
    SELECT h.id, h.sales_code AS code, h.sales_date AS date, c.customer_name AS party, coalesce(h.tot_discount_to_all_amt, 0) AS discount,
           coalesce(l.total, 0) - coalesce(rr.total, 0) AS sales, coalesce(l.cost, 0) - coalesce(rr.cost, 0) AS cost,
           (coalesce(l.total, 0) - coalesce(rr.total, 0)) - (coalesce(l.cost, 0) - coalesce(rr.cost, 0)) - coalesce(h.tot_discount_to_all_amt, 0) AS profit
      FROM public.db_sales h JOIN public.db_customers c ON c.id = h.customer_id
      LEFT JOIN LATERAL (SELECT sum(total_cost) AS total, sum(sales_qty * purchase_price) AS cost FROM public.db_salesitems WHERE sales_id = h.id) l ON true
      LEFT JOIN LATERAL (SELECT sum(total_cost) AS total, sum(return_qty * purchase_price) AS cost FROM public.db_salesitemsreturn WHERE sales_id = h.id) rr ON true
     WHERE h.sales_status = 'Final' AND (p_from IS NULL OR h.sales_date >= p_from) AND (p_to IS NULL OR h.sales_date <= p_to))
  SELECT jsonb_build_object('count', (SELECT count(*) FROM f),
    'totals', (SELECT jsonb_build_object('sales', coalesce(sum(sales), 0), 'cost', coalesce(sum(cost), 0), 'discount', coalesce(sum(discount), 0), 'profit', coalesce(sum(profit), 0)) FROM f),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id), '[]'::jsonb) FROM (SELECT * FROM f ORDER BY date, id LIMIT p_limit OFFSET p_offset) x)) INTO v;
  RETURN v;
END
$$;

-- ================================================================== DASHBOARD
-- Headline numbers use the original's definitions. p_today is only for testing; the app leaves it empty (site clock).
CREATE OR REPLACE FUNCTION public.dashboard_summary(p_today date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v jsonb; t date := coalesce(p_today, app_private.site_today());
BEGIN
  PERFORM app_private.require_perm('dashboard_view');
  SELECT jsonb_build_object(
    'today', t,
    'suppliers', (SELECT count(*) FROM public.db_suppliers),
    'items', (SELECT count(*) FROM public.db_items),
    'customers', (SELECT count(*) FROM public.db_customers),
    'purchases', (SELECT count(*) FROM public.db_purchase WHERE purchase_status = 'Received'),
    'sales', (SELECT count(*) FROM public.db_sales WHERE sales_status = 'Final'),
    'net_sales', (SELECT coalesce(sum(grand_total), 0) FROM public.db_sales WHERE sales_status = 'Final') - (SELECT coalesce(sum(grand_total), 0) FROM public.db_salesreturn),
    'expenses', (SELECT coalesce(sum(expense_amt), 0) FROM public.db_expense),
    'sales_due', (SELECT coalesce(sum(grand_total), 0) - coalesce(sum(paid_amount), 0) FROM public.db_sales WHERE sales_status = 'Final'),
    'purchase_due', (SELECT coalesce(sum(grand_total), 0) - coalesce(sum(paid_amount), 0) FROM public.db_purchase WHERE purchase_status = 'Received'),
    'today_received', (SELECT coalesce(sum(payment), 0) FROM public.db_salespayments WHERE payment_date = t) - (SELECT coalesce(sum(payment), 0) FROM public.db_salespaymentsreturn WHERE payment_date = t),
    'today_purchases', (SELECT coalesce(sum(grand_total), 0) FROM public.db_purchase WHERE purchase_date = t),
    'today_sales', (SELECT coalesce(sum(grand_total), 0) FROM public.db_sales WHERE sales_status = 'Final' AND sales_date = t) - (SELECT coalesce(sum(grand_total), 0) FROM public.db_salesreturn WHERE return_date = t),
    'today_expenses', (SELECT coalesce(sum(expense_amt), 0) FROM public.db_expense WHERE expense_date = t),
    'today_sales_count', (SELECT count(*) FROM public.db_sales WHERE sales_status = 'Final' AND sales_date = t),
    -- the last 12 months, oldest first
    'monthly', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', to_char(m.d, 'YYYY-MM'),
        'sales', (SELECT coalesce(sum(grand_total), 0) FROM public.db_sales WHERE sales_status = 'Final' AND date_trunc('month', sales_date) = m.d)
               - (SELECT coalesce(sum(grand_total), 0) FROM public.db_salesreturn WHERE date_trunc('month', return_date) = m.d),
        'purchases', (SELECT coalesce(sum(grand_total), 0) FROM public.db_purchase WHERE purchase_status = 'Received' AND date_trunc('month', purchase_date) = m.d),
        'expenses', (SELECT coalesce(sum(expense_amt), 0) FROM public.db_expense WHERE date_trunc('month', expense_date) = m.d)) ORDER BY m.d), '[]'::jsonb)
        FROM (SELECT generate_series(date_trunc('month', t) - interval '11 months', date_trunc('month', t), interval '1 month') AS d) m),
    -- best sellers over the last 30 days
    'top_items', (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.total DESC), '[]'::jsonb) FROM (
        SELECT i.item_name AS item, sum(l.sales_qty) AS qty, sum(l.total_cost) AS total FROM public.db_salesitems l JOIN public.db_sales h ON h.id = l.sales_id JOIN public.db_items i ON i.id = l.item_id
         WHERE h.sales_status = 'Final' AND h.sales_date > t - 30 AND h.sales_date <= t GROUP BY i.item_name ORDER BY sum(l.total_cost) DESC LIMIT 5) z),
    -- items at or below their alert level
    'low_stock', (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.stock), '[]'::jsonb) FROM (
        SELECT id, item_name AS item, stock, alert_qty FROM public.db_items WHERE status <> 0 AND coalesce(alert_qty, 0) > 0 AND coalesce(stock, 0) <= alert_qty ORDER BY stock LIMIT 6) z),
    'low_stock_count', (SELECT count(*) FROM public.db_items WHERE status <> 0 AND coalesce(alert_qty, 0) > 0 AND coalesce(stock, 0) <= alert_qty),
    'recent_sales', (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.date DESC, z.id DESC), '[]'::jsonb) FROM (
        SELECT h.id, h.sales_code AS code, h.sales_date AS date, c.customer_name AS party, h.grand_total AS total, h.payment_status FROM public.db_sales h JOIN public.db_customers c ON c.id = h.customer_id
         WHERE h.sales_status = 'Final' ORDER BY h.sales_date DESC, h.id DESC LIMIT 6) z),
    'top_debtors', (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.due DESC), '[]'::jsonb) FROM (
        SELECT customer_name AS party, sales_due AS due FROM public.db_customers WHERE coalesce(sales_due, 0) > 0 ORDER BY sales_due DESC LIMIT 5) z),
    'top_creditors', (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.due DESC), '[]'::jsonb) FROM (
        SELECT supplier_name AS party, purchase_due AS due FROM public.db_suppliers WHERE coalesce(purchase_due, 0) > 0 ORDER BY purchase_due DESC LIMIT 5) z)
  ) INTO v;
  RETURN v;
END
$$;

-- ------------------------------------------------------------------ privileges
REVOKE ALL ON FUNCTION
  public.report_sales(date, date, integer, text, integer, integer), public.report_sales_returns(date, date, integer, integer, integer),
  public.report_item_sales(date, date, integer, integer, integer, integer), public.report_sales_payments(date, date, integer, text, integer, integer),
  public.report_purchases(date, date, integer, text, integer, integer), public.report_purchase_returns(date, date, integer, integer, integer),
  public.report_item_purchases(date, date, integer, integer, integer), public.report_purchase_payments(date, date, integer, text, integer, integer),
  public.report_expenses(date, date, integer, integer, integer), public.report_stock(integer, integer, integer, boolean, text, integer, integer),
  public.report_expired_items(date, integer, integer, integer), public.report_profit_loss(date, date),
  public.report_profit_by_item(date, date, integer, integer), public.report_profit_by_invoice(date, date, integer, integer), public.dashboard_summary(date)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.report_sales(date, date, integer, text, integer, integer), public.report_sales_returns(date, date, integer, integer, integer),
  public.report_item_sales(date, date, integer, integer, integer, integer), public.report_sales_payments(date, date, integer, text, integer, integer),
  public.report_purchases(date, date, integer, text, integer, integer), public.report_purchase_returns(date, date, integer, integer, integer),
  public.report_item_purchases(date, date, integer, integer, integer), public.report_purchase_payments(date, date, integer, text, integer, integer),
  public.report_expenses(date, date, integer, integer, integer), public.report_stock(integer, integer, integer, boolean, text, integer, integer),
  public.report_expired_items(date, integer, integer, integer), public.report_profit_loss(date, date),
  public.report_profit_by_item(date, date, integer, integer), public.report_profit_by_invoice(date, date, integer, integer), public.dashboard_summary(date)
  TO authenticated;
REVOKE ALL ON FUNCTION app_private.require_perm(text), app_private.pay_filter(text, numeric, numeric) FROM PUBLIC, anon, authenticated;
