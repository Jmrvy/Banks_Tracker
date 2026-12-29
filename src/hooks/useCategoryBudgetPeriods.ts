import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { type CategoryBudgetRule } from '@/lib/categoryBudgets';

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
    mutationFn: async ({ categoryId, sourceYear, targetYear }: CopyBudgetYearInput) => {
      // One database call: the twelve caps are copied together or not at all.
      const { data, error } = await supabase.rpc('copy_category_budget_year', {
        p_category_id: categoryId,
        p_source_year: sourceYear,
        p_target_year: targetYear,
      });
      if (error) throw error;
      return Number(data ?? 0);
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
