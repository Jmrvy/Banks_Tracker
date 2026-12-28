CREATE TABLE public.category_budget_periods (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  amount numeric NOT NULL,
  start_month date NOT NULL,
  end_month date,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.category_budget_periods TO authenticated;
GRANT ALL ON public.category_budget_periods TO service_role;

ALTER TABLE public.category_budget_periods ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own category budget periods"
ON public.category_budget_periods FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id);

CREATE POLICY "Users can create their own category budget periods"
ON public.category_budget_periods FOR INSERT TO authenticated
WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "Users can update their own category budget periods"
ON public.category_budget_periods FOR UPDATE TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "Users can delete their own category budget periods"
ON public.category_budget_periods FOR DELETE TO authenticated
USING ((select auth.uid()) = user_id);

CREATE INDEX category_budget_periods_user_id_idx ON public.category_budget_periods (user_id);
CREATE INDEX category_budget_periods_category_id_idx ON public.category_budget_periods (category_id);
CREATE INDEX category_budget_periods_months_idx ON public.category_budget_periods (start_month, end_month);

CREATE OR REPLACE FUNCTION public.validate_category_budget_period()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = 'public'
AS $function$
DECLARE
  category_owner uuid;
BEGIN
  NEW.start_month := date_trunc('month', NEW.start_month)::date;
  IF NEW.end_month IS NOT NULL THEN
    NEW.end_month := date_trunc('month', NEW.end_month)::date;
    IF NEW.end_month < NEW.start_month THEN
      RAISE EXCEPTION 'budget_period_end_before_start';
    END IF;
  END IF;

  IF NEW.amount IS NULL OR NEW.amount <= 0 THEN
    RAISE EXCEPTION 'budget_period_amount_must_be_positive';
  END IF;

  SELECT c.user_id INTO category_owner
  FROM public.categories c
  WHERE c.id = NEW.category_id;

  IF category_owner IS NULL OR category_owner <> NEW.user_id THEN
    RAISE EXCEPTION 'budget_period_category_not_found';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER validate_category_budget_period
BEFORE INSERT OR UPDATE ON public.category_budget_periods
FOR EACH ROW EXECUTE FUNCTION public.validate_category_budget_period();

CREATE TRIGGER update_category_budget_periods_updated_at
BEFORE UPDATE ON public.category_budget_periods
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();