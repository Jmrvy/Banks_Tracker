ALTER TABLE public.transactions
  ADD COLUMN savings_goal_id uuid REFERENCES public.savings_goals(id) ON DELETE SET NULL,
  ADD COLUMN savings_goal_direction text;
CREATE INDEX transactions_savings_goal_id_idx ON public.transactions (savings_goal_id);

CREATE OR REPLACE FUNCTION public.normalise_savings_goal_link()
RETURNS trigger LANGUAGE plpgsql SET search_path = 'public' AS $$
BEGIN
  IF NEW.savings_goal_id IS NULL THEN
    NEW.savings_goal_direction := NULL;
  ELSIF NEW.savings_goal_direction IS NULL OR NEW.savings_goal_direction NOT IN ('in','out') THEN
    NEW.savings_goal_direction := CASE WHEN NEW.type = 'income' THEN 'out' ELSE 'in' END;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER transactions_normalise_goal_link BEFORE INSERT OR UPDATE ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.normalise_savings_goal_link();

-- Money put aside ('in') raises the goal's saved amount; withdrawals ('out') do not.
CREATE OR REPLACE FUNCTION public.sync_savings_goal_amount()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') AND OLD.savings_goal_id IS NOT NULL AND OLD.savings_goal_direction = 'in' THEN
    UPDATE public.savings_goals SET current_amount = current_amount - OLD.amount
    WHERE id = OLD.savings_goal_id AND user_id = OLD.user_id;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') AND NEW.savings_goal_id IS NOT NULL AND NEW.savings_goal_direction = 'in' THEN
    UPDATE public.savings_goals SET current_amount = current_amount + NEW.amount
    WHERE id = NEW.savings_goal_id AND user_id = NEW.user_id;
  END IF;
  RETURN NULL;
END; $$;
CREATE TRIGGER zz_transactions_sync_goal AFTER INSERT OR UPDATE OR DELETE ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.sync_savings_goal_amount();