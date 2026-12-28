import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import {
  monthKeyOf,
  resolveMonthlyBudget,
  type CategoryBudgetRule,
} from '@/lib/categoryBudgets';

export interface CategoryBudgetPeriodInput {
  category_id: string;
  amount: number;
  start_month: string;
  end_month: string | null;
}

export interface CopyBudgetYearInput {
  categoryId: string;
  baseBudget: number | null;
  sourceYear: number;
  targetYear: number;
}

const queryKey = (userId?: string) => ['category-budget-periods', userId] as const;

export function useCategoryBudgetPeriods() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: queryKey(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('category_budget_periods')
        .select('*')
        .eq('user_id', user!.id)
        .order('start_month', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []).map((row) => ({
        ...row,
        amount: Number(row.amount),
      })) as CategoryBudgetRule[];
    },
    enabled: !!user,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKey(user?.id) });

  const createMutation = useMutation({
    mutationFn: async (input: CategoryBudgetPeriodInput) => {
      if (!user) throw new Error('User not authenticated');
      const { data, error } = await supabase
        .from('category_budget_periods')
        .insert({ ...input, user_id: user.id })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, ...input }: CategoryBudgetPeriodInput & { id: string }) => {
      const { data, error } = await supabase
        .from('category_budget_periods')
        .update(input)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('category_budget_periods').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const copyMutation = useMutation({
    mutationFn: async ({ categoryId, baseBudget, sourceYear, targetYear }: CopyBudgetYearInput) => {
      if (!user) throw new Error('User not authenticated');
      if (sourceYear === targetYear) throw new Error('Source and target years must differ');

      const { data, error } = await supabase
        .from('category_budget_periods')
        .select('*')
        .eq('user_id', user.id)
        .eq('category_id', categoryId);
      if (error) throw error;
      const existing = (data ?? []).map((row) => ({ ...row, amount: Number(row.amount) })) as CategoryBudgetRule[];

      const targetExactIds = existing
        .filter((rule) => {
          const start = monthKeyOf(rule.start_month);
          const end = rule.end_month ? monthKeyOf(rule.end_month) : null;
          return start.startsWith(`${targetYear}-`) && start === end;
        })
        .map((rule) => rule.id);

      if (targetExactIds.length > 0) {
        const { error: deleteError } = await supabase
          .from('category_budget_periods')
          .delete()
          .in('id', targetExactIds);
        if (deleteError) throw deleteError;
      }

      const rows: CategoryBudgetPeriodInput[] = [];
      for (let month = 0; month < 12; month += 1) {
        const sourceMonth = `${sourceYear}-${String(month + 1).padStart(2, '0')}`;
        const cap = resolveMonthlyBudget(baseBudget, existing, sourceMonth);
        if (cap == null) continue;
        const targetMonth = `${targetYear}-${String(month + 1).padStart(2, '0')}-01`;
        rows.push({ category_id: categoryId, amount: cap, start_month: targetMonth, end_month: targetMonth });
      }

      if (rows.length > 0) {
        const { error: insertError } = await supabase.from('category_budget_periods').insert(
          rows.map((row) => ({ ...row, user_id: user.id })),
        );
        if (insertError) throw insertError;
      }
      return rows.length;
    },
    onSuccess: invalidate,
  });

  return {
    rules: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
    createRule: createMutation.mutateAsync,
    updateRule: updateMutation.mutateAsync,
    deleteRule: deleteMutation.mutateAsync,
    copyYear: copyMutation.mutateAsync,
    saving: createMutation.isPending || updateMutation.isPending,
    deleting: deleteMutation.isPending,
    copying: copyMutation.isPending,
    refetch: query.refetch,
  };
}
