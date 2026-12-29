CREATE OR REPLACE FUNCTION public.copy_category_budget_year(p_category_id uuid, p_source_year integer, p_target_year integer)
RETURNS integer LANGUAGE plpgsql SET search_path = 'public'
AS $function$
DECLARE
  v_owner uuid;
  v_base numeric;
  v_cap numeric;
  v_month date;
  v_target date;
  v_caps numeric[] := ARRAY[]::numeric[];
  i integer;
BEGIN
  IF auth.uid() IS NULL OR p_source_year = p_target_year OR p_source_year < 1900 OR p_target_year < 1900 OR p_source_year > 9998 OR p_target_year > 9998 THEN
    RAISE EXCEPTION 'invalid_budget_copy_years';
  END IF;
  SELECT user_id, budget INTO v_owner, v_base FROM public.categories WHERE id = p_category_id;
  IF v_owner IS NULL OR v_owner <> auth.uid() THEN RAISE EXCEPTION 'budget_category_not_found'; END IF;
  FOR i IN 1..12 LOOP
    v_month := make_date(p_source_year, i, 1);
    SELECT amount INTO v_cap FROM public.category_budget_periods
    WHERE category_id = p_category_id AND user_id = auth.uid() AND start_month <= v_month AND (end_month IS NULL OR end_month >= v_month)
    ORDER BY CASE WHEN end_month = start_month THEN 3 WHEN end_month IS NOT NULL THEN 2 ELSE 1 END DESC,
      start_month DESC, end_month ASC NULLS LAST, updated_at DESC, id DESC LIMIT 1;
    v_cap := COALESCE(v_cap, v_base);
    IF v_cap IS NULL OR v_cap <= 0 THEN RAISE EXCEPTION 'budget_copy_requires_twelve_caps'; END IF;
    v_caps := array_append(v_caps, v_cap);
  END LOOP;
  DELETE FROM public.category_budget_periods WHERE category_id = p_category_id AND user_id = auth.uid()
    AND start_month = end_month AND start_month >= make_date(p_target_year,1,1) AND start_month <= make_date(p_target_year,12,1);
  FOR i IN 1..12 LOOP
    v_target := make_date(p_target_year,i,1);
    INSERT INTO public.category_budget_periods(user_id,category_id,amount,start_month,end_month)
    VALUES(auth.uid(),p_category_id,v_caps[i],v_target,v_target);
  END LOOP;
  RETURN 12;
END;
$function$;
REVOKE ALL ON FUNCTION public.copy_category_budget_year(uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.copy_category_budget_year(uuid,integer,integer) TO authenticated;