-- =====================================================================================================
-- 1. Dashboard for any period (today, week, month, quarter, year or custom dates).
-- 2. Receipt paper size, chosen in Settings (A4, 80 mm or 58 mm thermal rolls).
-- Additive only: no existing table or function is changed except by adding columns with safe defaults.
-- =====================================================================================================

-- ------------------------------------------------------------------ receipt settings
ALTER TABLE public.db_sitesettings
  ADD COLUMN IF NOT EXISTS receipt_paper     varchar(10) NOT NULL DEFAULT '80mm',
  ADD COLUMN IF NOT EXISTS receipt_show_logo integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS receipt_show_qr   integer     NOT NULL DEFAULT 1;
ALTER TABLE public.db_sitesettings DROP CONSTRAINT IF EXISTS db_sitesettings_receipt_paper_chk;
ALTER TABLE public.db_sitesettings ADD CONSTRAINT db_sitesettings_receipt_paper_chk CHECK (receipt_paper IN ('a4', '80mm', '58mm'));
ALTER TABLE public.db_sitesettings DROP CONSTRAINT IF EXISTS db_sitesettings_receipt_flags_chk;
ALTER TABLE public.db_sitesettings ADD CONSTRAINT db_sitesettings_receipt_flags_chk CHECK (receipt_show_logo IN (0, 1) AND receipt_show_qr IN (0, 1));

-- ------------------------------------------------------------------ dashboard totals for one period
-- ONE definition of each figure, used for the chosen period and for the period before it.
--   sales      = final invoices less sales returns          received  = customer payments less refunds
--   purchases  = RECEIVED purchases (what is also called supplies; one figure, never two)
CREATE OR REPLACE FUNCTION app_private.dash_totals(p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'sales',          (SELECT coalesce(sum(grand_total), 0) FROM public.db_sales WHERE sales_status = 'Final' AND sales_date BETWEEN p_from AND p_to)
                    - (SELECT coalesce(sum(grand_total), 0) FROM public.db_salesreturn WHERE return_date BETWEEN p_from AND p_to),
    'sales_count',    (SELECT count(*) FROM public.db_sales WHERE sales_status = 'Final' AND sales_date BETWEEN p_from AND p_to),
    'received',       (SELECT coalesce(sum(payment), 0) FROM public.db_salespayments WHERE payment_date BETWEEN p_from AND p_to)
                    - (SELECT coalesce(sum(payment), 0) FROM public.db_salespaymentsreturn WHERE payment_date BETWEEN p_from AND p_to),
    'purchases',      (SELECT coalesce(sum(grand_total), 0) FROM public.db_purchase WHERE purchase_status = 'Received' AND purchase_date BETWEEN p_from AND p_to),
    'purchase_count', (SELECT count(*) FROM public.db_purchase WHERE purchase_status = 'Received' AND purchase_date BETWEEN p_from AND p_to),
    'expenses',       (SELECT coalesce(sum(expense_amt), 0) FROM public.db_expense WHERE expense_date BETWEEN p_from AND p_to),
    'damages',        (SELECT coalesce(sum(loss_amount), 0) FROM public.db_damages WHERE damage_date BETWEEN p_from AND p_to))
$$;

-- ------------------------------------------------------------------ the dashboard for a chosen period
-- Returns the period's figures, the same figures for the period of equal length just before it (for the % change),
-- a chart series (by day, week or month depending on how long it is; never shorter than the 14 days ending on the last day,
-- so a single day still shows a trend) and the best sellers in the period.
-- Profit is included only for people who may see the profit report, damages only for people who may see damages;
-- profit is taken from report_profit_loss so the dashboard and the Profit & Loss report can never disagree.
CREATE OR REPLACE FUNCTION public.dashboard_period(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_days integer; v_gran text; v_pf date; v_pt date; v_sf date; v_sdays integer;
  v_profit boolean; v_dmg boolean;
  cur jsonb; prv jsonb; pl jsonb;
  v_series jsonb; v_top jsonb;
BEGIN
  PERFORM app_private.require_perm('dashboard_view');
  IF p_from IS NULL OR p_to IS NULL THEN RAISE EXCEPTION 'Choose both a start date and an end date'; END IF;
  IF p_to < p_from THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  v_days := p_to - p_from + 1;
  IF v_days > 3660 THEN RAISE EXCEPTION 'Choose a period of 10 years or less'; END IF;

  v_sf := least(p_from, p_to - 13);                 -- the chart window
  v_sdays := p_to - v_sf + 1;
  v_gran := CASE WHEN v_sdays <= 45 THEN 'day' WHEN v_sdays <= 200 THEN 'week' ELSE 'month' END;
  v_pt := p_from - 1;
  v_pf := v_pt - (v_days - 1);
  v_profit := app_private.has_perm('profit_report');
  v_dmg := app_private.has_any_perm(ARRAY['damages_view', 'damages_add', 'damages_edit', 'damages_delete']);

  cur := app_private.dash_totals(p_from, p_to);
  prv := app_private.dash_totals(v_pf, v_pt);
  IF v_profit THEN
    pl := public.report_profit_loss(p_from, p_to);
    cur := cur || jsonb_build_object('gross_profit', pl -> 'gross_profit', 'net_profit', pl -> 'net_profit');
    pl := public.report_profit_loss(v_pf, v_pt);
    prv := prv || jsonb_build_object('gross_profit', pl -> 'gross_profit', 'net_profit', pl -> 'net_profit');
  END IF;
  IF NOT v_dmg THEN cur := cur - 'damages'; prv := prv - 'damages'; END IF;

  WITH
  s  AS (SELECT date_trunc(v_gran, sales_date::timestamp) AS d, sum(grand_total) AS t FROM public.db_sales WHERE sales_status = 'Final' AND sales_date BETWEEN v_sf AND p_to GROUP BY 1),
  r  AS (SELECT date_trunc(v_gran, return_date::timestamp) AS d, sum(grand_total) AS t FROM public.db_salesreturn WHERE return_date BETWEEN v_sf AND p_to GROUP BY 1),
  pu AS (SELECT date_trunc(v_gran, purchase_date::timestamp) AS d, sum(grand_total) AS t FROM public.db_purchase WHERE purchase_status = 'Received' AND purchase_date BETWEEN v_sf AND p_to GROUP BY 1),
  ex AS (SELECT date_trunc(v_gran, expense_date::timestamp) AS d, sum(expense_amt) AS t FROM public.db_expense WHERE expense_date BETWEEN v_sf AND p_to GROUP BY 1),
  b  AS (SELECT generate_series(date_trunc(v_gran, v_sf::timestamp), p_to::timestamp, ('1 ' || v_gran)::interval) AS d)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'start', b.d::date,
           'sales', coalesce(s.t, 0) - coalesce(r.t, 0),
           'purchases', coalesce(pu.t, 0),
           'expenses', coalesce(ex.t, 0)) ORDER BY b.d), '[]'::jsonb)
    INTO v_series
    FROM b LEFT JOIN s ON s.d = b.d LEFT JOIN r ON r.d = b.d LEFT JOIN pu ON pu.d = b.d LEFT JOIN ex ON ex.d = b.d;

  SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.total DESC), '[]'::jsonb) INTO v_top FROM (
    SELECT i.item_name AS item, sum(l.sales_qty) AS qty, sum(l.total_cost) AS total
      FROM public.db_salesitems l
      JOIN public.db_sales h ON h.id = l.sales_id
      JOIN public.db_items i ON i.id = l.item_id
     WHERE h.sales_status = 'Final' AND h.sales_date BETWEEN p_from AND p_to
     GROUP BY i.item_name ORDER BY sum(l.total_cost) DESC LIMIT 5) z;

  RETURN jsonb_build_object(
    'from', p_from, 'to', p_to, 'days', v_days, 'series_from', v_sf, 'granularity', v_gran, 'prev_from', v_pf, 'prev_to', v_pt,
    'can_profit', v_profit, 'can_damages', v_dmg,
    'current', cur, 'previous', prv, 'series', v_series, 'top_items', v_top);
END
$$;

REVOKE ALL ON FUNCTION app_private.dash_totals(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dashboard_period(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_period(date, date) TO authenticated;
