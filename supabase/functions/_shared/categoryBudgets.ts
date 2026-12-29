// Category budgets by period, for Deno. Mirrors src/lib/categoryBudgets.ts:
// one exact month beats a closed range, which beats an open-ended "from"
// rule, which beats the category's base budget. A year's budget is never
// stored — it is the sum of its twelve effective monthly caps.

export interface BudgetRuleRow {
  id: string;
  category_id: string;
  amount: number | string;
  start_month: string;
  end_month: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export const BUDGET_RULE_COLUMNS = 'id, category_id, amount, start_month, end_month, created_at, updated_at';

const key = (v: string) => v.slice(0, 7);
const rank = (r: BudgetRuleRow) =>
  r.end_month ? (key(r.end_month) === key(r.start_month) ? 3 : 2) : 1;

export function resolveMonthlyBudget(
  base: number | string | null | undefined,
  rules: BudgetRuleRow[],
  categoryId: string,
  month: string,
): number | null {
  const m = key(month);
  const hits = rules.filter((r) =>
    r.category_id === categoryId && key(r.start_month) <= m && (!r.end_month || m <= key(r.end_month)));
  if (hits.length === 0) return base === null || base === undefined ? null : Number(base);
  hits.sort((a, b) =>
    rank(b) - rank(a) ||
    key(b.start_month).localeCompare(key(a.start_month)) ||
    (a.end_month ? key(a.end_month) : '9999-12').localeCompare(b.end_month ? key(b.end_month) : '9999-12') ||
    (b.updated_at ?? b.created_at ?? '').localeCompare(a.updated_at ?? a.created_at ?? '') ||
    b.id.localeCompare(a.id));
  return Number(hits[0].amount);
}

/** Budget for an inclusive yyyy-MM-dd range; a partial month counts for the
 *  share of its days covered. Null when no covered month has a cap. */
export function budgetForRange(
  base: number | string | null | undefined,
  rules: BudgetRuleRow[],
  categoryId: string,
  start: string,
  end: string,
): number | null {
  const [sy, sm, sd] = start.slice(0, 10).split('-').map(Number);
  const [ey, em, ed] = end.slice(0, 10).split('-').map(Number);
  if (!sy || !ey || start.slice(0, 10) > end.slice(0, 10)) return null;
  let total = 0;
  let any = false;
  for (let y = sy, m = sm; y < ey || (y === ey && m <= em); m === 12 ? (y++, m = 1) : m++) {
    const cap = resolveMonthlyBudget(base, rules, categoryId, `${y}-${String(m).padStart(2, '0')}`);
    if (cap === null) continue;
    any = true;
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const first = y === sy && m === sm ? sd : 1;
    const last = y === ey && m === em ? Math.min(ed, days) : days;
    total += cap * (Math.max(0, last - first + 1) / days);
  }
  return any ? Math.round(total * 100) / 100 : null;
}
