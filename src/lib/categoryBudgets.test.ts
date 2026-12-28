import { describe, expect, it } from 'vitest';
import {
  budgetForPeriod,
  budgetForYear,
  resolveMonthlyBudget,
  type CategoryBudgetRule,
} from './categoryBudgets';

const rule = (
  id: string,
  start_month: string,
  end_month: string | null,
  amount: number,
): CategoryBudgetRule => ({ id, category_id: 'food', start_month, end_month, amount });

describe('category budget periods', () => {
  it('recomputes the annual total when December has its own cap', () => {
    const rules = [rule('dec', '2026-12-01', '2026-12-01', 900)];
    expect(budgetForYear(500, rules, 2026)).toBe(6400);
    expect(budgetForYear(500, rules, 2027)).toBe(6000);
  });

  it('uses exact month, then range, then from, then the base budget', () => {
    const rules = [
      rule('from', '2026-01-01', null, 600),
      rule('range', '2026-10-01', '2026-12-01', 700),
      rule('exact', '2026-12-01', '2026-12-01', 900),
    ];
    expect(resolveMonthlyBudget(500, rules, '2026-09')).toBe(600);
    expect(resolveMonthlyBudget(500, rules, '2026-11')).toBe(700);
    expect(resolveMonthlyBudget(500, rules, '2026-12')).toBe(900);
    expect(resolveMonthlyBudget(500, [], '2026-12')).toBe(500);
  });

  it('weights a partial month by the days covered', () => {
    const rules = [rule('dec', '2026-12-01', '2026-12-01', 900)];
    expect(
      budgetForPeriod(500, rules, new Date(2026, 11, 16), new Date(2026, 11, 31)),
    ).toBe(Math.round((900 * 16 / 31) * 100) / 100);
  });

  it('can budget one month without creating a base budget', () => {
    const rules = [rule('dec', '2026-12-01', '2026-12-01', 900)];
    expect(budgetForYear(null, rules, 2026)).toBe(900);
    expect(budgetForPeriod(null, rules, new Date(2026, 0, 1), new Date(2026, 10, 31))).toBeNull();
  });

  it('uses the later start when two rules have the same specificity', () => {
    const rules = [
      rule('old', '2026-01-01', null, 600),
      rule('new', '2026-06-01', null, 650),
    ];
    expect(resolveMonthlyBudget(500, rules, '2026-08')).toBe(650);
  });
});
