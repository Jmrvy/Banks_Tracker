import { defineTool } from "@lovable.dev/mcp-js";
import { supabaseForUser, unauthenticated, fail, ok } from "../supabase";
import { resolveMonthlyBudget, rulesForCategory, type CategoryBudgetRule } from "../../categoryBudgets";

export default defineTool({
  name: "list_categories",
  title: "List categories",
  description:
    "List the signed-in user's spending categories. `budget` is the base monthly cap, `current_month_budget` the cap in force this month, and `budget_periods` the dated overrides (a single month beats a range, which beats an open-ended rule, which beats the base). A year's budget is the sum of its twelve monthly caps.",
  inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_input, ctx) => {
    if (!ctx.isAuthenticated()) return unauthenticated();
    const db = supabaseForUser(ctx);
    const [{ data, error }, { data: ruleRows, error: ruleError }] = await Promise.all([
      db.from("categories").select("id, name, color, budget").order("name"),
      db.from("category_budget_periods").select("id, category_id, amount, start_month, end_month, created_at, updated_at"),
    ]);
    if (error) return fail(error.message);
    if (ruleError) return fail(ruleError.message);
    const rules = (ruleRows ?? []).map((r) => ({ ...r, amount: Number(r.amount) })) as CategoryBudgetRule[];
    const now = new Date();
    return ok({
      categories: (data ?? []).map((c) => {
        const own = rulesForCategory(rules, c.id);
        return {
          ...c,
          current_month_budget: resolveMonthlyBudget(c.budget === null ? null : Number(c.budget), own, now),
          budget_periods: own.map((r) => ({
            start_month: r.start_month,
            end_month: r.end_month,
            monthly_budget: r.amount,
          })),
        };
      }),
    });
  },
});
