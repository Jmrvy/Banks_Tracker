import {
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  getDaysInMonth,
  startOfMonth,
} from 'date-fns';

export interface CategoryBudgetRule {
  id: string;
  category_id: string;
  amount: number;
  /** First day of the first month, as yyyy-MM-dd. */
  start_month: string;
  /** First day of the last month; null means "from this month onwards". */
  end_month: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface BudgetCategory {
  id: string;
  budget: number | null;
}

export function monthKeyOf(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 7);
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function monthDateFromKey(key: string): Date {
  const [year, month] = key.split('-').map(Number);
  return new Date(year, month - 1, 1);
}

function specificity(rule: CategoryBudgetRule): number {
  if (rule.end_month && monthKeyOf(rule.end_month) === monthKeyOf(rule.start_month)) return 3;
  if (rule.end_month) return 2;
  return 1;
}

/**
 * The most precise rule wins: one exact month, then a closed range, then an
 * open-ended "from" rule, then the category's base budget. Later starts win
 * within one specificity; a shorter closed range wins before a longer one.
 */
export function resolveMonthlyBudget(
  baseBudget: number | null,
  rules: CategoryBudgetRule[],
  month: Date | string,
): number | null {
  const key = monthKeyOf(month);
  const candidates = rules.filter((rule) => {
    const start = monthKeyOf(rule.start_month);
    const end = rule.end_month ? monthKeyOf(rule.end_month) : null;
    return start <= key && (end === null || key <= end);
  });

  if (candidates.length === 0) return baseBudget;

  const winner = [...candidates].sort((a, b) => {
    const specificityDelta = specificity(b) - specificity(a);
    if (specificityDelta !== 0) return specificityDelta;
    const startDelta = monthKeyOf(b.start_month).localeCompare(monthKeyOf(a.start_month));
    if (startDelta !== 0) return startDelta;
    const aEnd = a.end_month ? monthKeyOf(a.end_month) : '9999-12';
    const bEnd = b.end_month ? monthKeyOf(b.end_month) : '9999-12';
    const endDelta = aEnd.localeCompare(bEnd);
    if (endDelta !== 0) return endDelta;
    const updatedDelta = (b.updated_at ?? b.created_at ?? '').localeCompare(
      a.updated_at ?? a.created_at ?? '',
    );
    if (updatedDelta !== 0) return updatedDelta;
    return b.id.localeCompare(a.id);
  })[0];

  return Number(winner.amount);
}

/**
 * Sum the effective monthly caps over a period. Partial calendar months are
 * weighted by their covered days, exactly like the existing budget periods.
 * A category with no cap in any covered month has no period budget.
 */
export function budgetForPeriod(
  baseBudget: number | null,
  rules: CategoryBudgetRule[],
  from: Date,
  to: Date,
): number | null {
  if (to < from) return null;
  let total = 0;
  let hasBudget = false;
  let cursor = startOfMonth(from);

  while (cursor <= to) {
    const cap = resolveMonthlyBudget(baseBudget, rules, cursor);
    if (cap != null) {
      hasBudget = true;
      const monthStart = startOfMonth(cursor);
      const monthEnd = endOfMonth(cursor);
      const overlapStart = monthStart < from ? from : monthStart;
      const overlapEnd = monthEnd > to ? to : monthEnd;
      const days = Math.max(0, differenceInCalendarDays(overlapEnd, overlapStart) + 1);
      total += cap * (days / getDaysInMonth(cursor));
    }
    cursor = addMonths(cursor, 1);
  }

  return hasBudget ? Math.round(total * 100) / 100 : null;
}

export function budgetForYear(
  baseBudget: number | null,
  rules: CategoryBudgetRule[],
  year: number,
): number | null {
  return budgetForPeriod(baseBudget, rules, new Date(year, 0, 1), new Date(year, 11, 31));
}

export function rulesForCategory(
  rules: CategoryBudgetRule[],
  categoryId: string,
): CategoryBudgetRule[] {
  return rules.filter((rule) => rule.category_id === categoryId);
}
