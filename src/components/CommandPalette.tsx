import { useEffect, useMemo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useCommandPalette } from '@/contexts/CommandPaletteContext';
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
} from '@/components/ui/command';
import { useFinancialData } from '@/hooks/useFinancialData';
import { useDebts } from '@/hooks/useDebts';
import { useInstallmentPayments } from '@/hooks/useInstallmentPayments';
import { useSavingsGoals } from '@/hooks/useSavingsGoals';
import { useUserPreferences } from '@/hooks/useUserPreferences';
import { useDateFnsLocale } from '@/hooks/useDateFnsLocale';
import { useTrace } from '@/contexts/TraceContext';
import { useCategoryBudgetPeriods } from '@/hooks/useCategoryBudgetPeriods';
import { budgetForPeriod, resolveMonthlyBudget, rulesForCategory } from '@/lib/categoryBudgets';
import { TraceMark } from '@/components/trace/TraceMark';
import {
  Home,
  Wallet,
  History,
  Receipt,
  CreditCard,
  Scale,
  PiggyBank,
  BarChart3,
  Settings,
  Plus,
  ArrowRight,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRightLeft,
  Sparkles,
  Lightbulb,
  Clock,
  Search,
  X,
  Target,
  CalendarDays,
  Zap,
  TrendingUp,
} from 'lucide-react';
import { format } from 'date-fns';
import { parseLocalDate, getTxDate } from '@/lib/dateUtils';
import { parseQuery, normalise, type ParsedQuery, type PeriodKind } from '@/lib/searchQuery';
import { aggregateTransactions } from '@/lib/transactionMath';
import { getRecurringDisplayAmount, getRecurringEffectiveType, resolveDebtForRecurring } from '@/lib/recurringAmount';
import { addDays, addWeeks, addMonths, addQuarters, addYears } from 'date-fns';
import {
  SearchResultModal,
  type BudgetSummaryRow,
  type AverageStats,
} from '@/components/SearchResultModal';
import { paymentsLeft } from '@/lib/scheduledCharges';

/** Recent-transaction icon driven by transaction type so colorblind
 *  users get a directional cue alongside the colour. */
const recentIcon = (type: 'income' | 'expense' | 'transfer') => {
  if (type === 'income') return <ArrowDownLeft className="mr-2 h-4 w-4 text-pos" />;
  if (type === 'expense') return <ArrowUpRight className="mr-2 h-4 w-4 text-neg" />;
  return <ArrowRightLeft className="mr-2 h-4 w-4 text-info" />;
};

export const CommandPalette = () => {
  const { t, i18n } = useTranslation();
  const dateLocale = useDateFnsLocale();
  const { openModal: openTrace } = useTrace();
  const uiLocale: 'fr' | 'en' = i18n.language === 'fr' ? 'fr' : 'en';

  // Pages map to i18n keys + bilingual keyword strings so the palette
  // is fully localized and still searchable in either language.
  const pages = [
    { key: 'home', name: t('navigation.home'), path: '/', icon: Home, keywords: 'accueil dashboard home' },
    { key: 'accounts', name: t('navigation.accounts'), path: '/accounts', icon: Wallet, keywords: 'comptes accounts banque bank' },
    { key: 'transactions', name: t('navigation.transactions'), path: '/transactions', icon: History, keywords: 'historique history depenses revenus expenses income' },
    { key: 'recurring', name: t('navigation.recurringTransactions'), path: '/recurring-transactions', icon: Receipt, keywords: 'recurrentes abonnements subscriptions recurring' },
    { key: 'installments', name: t('navigation.installmentPayments'), path: '/installment-payments', icon: CreditCard, keywords: 'echelonnes mensualites installments payments' },
    { key: 'debts', name: t('navigation.debts'), path: '/debts', icon: Scale, keywords: 'dettes prets emprunts loans' },
    { key: 'savings', name: t('navigation.savings'), path: '/savings', icon: PiggyBank, keywords: 'epargne objectifs goals savings' },
    { key: 'reports', name: t('navigation.analyse'), path: '/analyse', icon: BarChart3, keywords: 'rapports analyse analytics statistiques reports' },
    { key: 'settings', name: t('navigation.settings'), path: '/settings', icon: Settings, keywords: 'parametres preferences profil settings preferences' },
  ];

  // Quick-action create rows. Single-key shortcut hints (kbd) are
  // visual only — typing the letter goes into the cmdk input by
  // design, not into a hotkey listener. Selecting via ↵ navigates.
  const quickActions = [
    {
      key: 'new-transaction',
      name: t('dashboard.newTransaction', { defaultValue: 'New transaction' }),
      path: '/new-transaction',
      icon: Plus,
      shortcut: 'N',
      keywords: 'nouvelle transaction new add ajouter create creer',
    },
    {
      key: 'new-savings-goal',
      name: t('palette.newSavingsGoal', { defaultValue: 'New savings goal' }),
      path: '/savings',
      icon: PiggyBank,
      shortcut: 'G',
      keywords: 'nouvel objectif epargne savings goal',
    },
    {
      key: 'new-debt',
      name: t('palette.newDebt', { defaultValue: 'New debt or loan' }),
      path: '/debts',
      icon: Scale,
      shortcut: 'D',
      keywords: 'nouvelle dette pret loan debt',
    },
  ];

  // Open/closed state lives in the global CommandPaletteContext so the
  // sidebar (and any future surface) can call `togglePalette()` directly
  // instead of dispatching a synthetic keyboard event.
  const { open, setOpen, togglePalette, closePalette } = useCommandPalette();
  const navigate = useNavigate();
  const { accounts, transactions, categories, recurringTransactions } = useFinancialData();
  const { rules: budgetRules } = useCategoryBudgetPeriods();
  const { debts, scheduledPayments: scheduledDebtPayments } = useDebts();
  const { installmentPayments } = useInstallmentPayments();
  const { goals } = useSavingsGoals();
  const { formatCurrency, preferences } = useUserPreferences();

  // Live input value — drives both cmdk filtering and the structured
  // parser that powers the "Search result" pinned row.
  const [input, setInput] = useState('');

  // Recent searches (mobile design rec.): persist the last few
  // successful queries so empty-state shows what the user actually
  // searched for, not just generic suggestions. Stored verbatim in the
  // language the user typed — we never translate user input.
  const RECENTS_KEY = 'paletteRecents';
  const RECENTS_MAX = 5;
  const [recents, setRecents] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, RECENTS_MAX) : [];
    } catch {
      return [];
    }
  });

  const pushRecent = useCallback((q: string) => {
    const trimmed = q.trim();
    if (trimmed.length < 3) return;
    setRecents((prev) => {
      const dedup = [trimmed, ...prev.filter((r) => r.toLowerCase() !== trimmed.toLowerCase())].slice(0, RECENTS_MAX);
      try {
        localStorage.setItem(RECENTS_KEY, JSON.stringify(dedup));
      } catch {
        // localStorage unavailable / quota — ignore, recents are best-effort.
      }
      return dedup;
    });
  }, []);

  const removeRecent = useCallback((q: string) => {
    setRecents((prev) => {
      const next = prev.filter((r) => r !== q);
      try {
        localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
      } catch { /* noop */ }
      return next;
    });
  }, []);

  // When the user clicks the × on the period chip we override the
  // parser's resolved range with "all time". Reset whenever the input
  // changes, since a new query gets a fresh evaluation.
  const [periodOverride, setPeriodOverride] = useState<PeriodKind | null>(null);
  useEffect(() => {
    setPeriodOverride(null);
  }, [input]);

  // Result-sheet state: opened when the user activates the parsed-query
  // row. We snapshot *everything* the modal needs (query, both
  // transaction sets, matched names) at click time — closing the
  // palette clears `input`, which would otherwise re-derive the live
  // matched lists to empty and blank out the modal.
  const [resultOpen, setResultOpen] = useState(false);
  const [resultQuery, setResultQuery] = useState<ParsedQuery | null>(null);
  const [resultIncludeExcluded, setResultIncludeExcluded] = useState(false);
  const [resultTxs, setResultTxs] = useState<typeof transactions>([]);
  const [resultTxsAll, setResultTxsAll] = useState<typeof transactions>([]);
  const [resultCategoryNames, setResultCategoryNames] = useState<string[]>([]);
  const [resultAccountNames, setResultAccountNames] = useState<string[]>([]);
  const [resultBudgetRows, setResultBudgetRows] = useState<BudgetSummaryRow[]>([]);
  const [resultAverageStats, setResultAverageStats] = useState<AverageStats | null>(null);

  // Reset input + override when the palette closes so the next open
  // starts fresh.
  useEffect(() => {
    if (!open) {
      setInput('');
      setPeriodOverride(null);
    }
  }, [open]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        togglePalette();
      }
    };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, [togglePalette]);

  const handleSelect = useCallback((path: string) => {
    closePalette();
    navigate(path);
  }, [closePalette, navigate]);

  // Recent transactions: feeding more rows to cmdk lets its built-in
  // fuzzy filter find older charges (e.g. "netflix" from two months
  // ago) instead of being capped at 5. cmdk handles thousands fine.
  const recentTransactions = useMemo(() => {
    return transactions
      .slice()
      .sort((a, b) => parseLocalDate(b.transaction_date).getTime() - parseLocalDate(a.transaction_date).getTime())
      .slice(0, 200);
  }, [transactions]);

  const activeDebts = useMemo(() => {
    return debts.filter(d => d.status === 'active');
  }, [debts]);

  // Run the natural-language parser on every keystroke. Cheap on the
  // small in-memory dataset.
  const parsed = useMemo<ParsedQuery | null>(() => {
    if (!input.trim()) return null;
    return parseQuery(input, {
      categories: categories.map((c) => ({ id: c.id, name: c.name })),
      accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
      locale: uiLocale,
    });
  }, [input, categories, accounts, uiLocale]);

  // The "effective" query merges the parser output with the user's
  // override. When the override is set to all_time, we widen the date
  // range to include everything regardless of what the parser thought.
  const effectiveQuery = useMemo<ParsedQuery | null>(() => {
    if (!parsed) return null;
    if (periodOverride !== 'all_time') return parsed;
    return {
      ...parsed,
      periodKind: 'all_time',
      periodWasDefault: false,
      periodLabelKey: 'search.period.allTime',
      periodLabelDefault: 'All time',
      dateRange: { start: new Date(1970, 0, 1), end: new Date(2999, 11, 31) },
    };
  }, [parsed, periodOverride]);

  // Shared predicate for both filter passes — the only difference
  // between them is whether out-of-stats transactions count.
  const matchPredicate = useCallback(
    (q: ParsedQuery, tx: typeof transactions[number]): boolean => {
      if (q.type && tx.type !== q.type) return false;
      if (q.categoryIds.length && !(tx.category && q.categoryIds.includes(tx.category.id))) return false;
      if (q.accountIds.length && !q.accountIds.includes(tx.account_id)) return false;
      // Free-text description filter — every token must appear in the
      // normalised description. Matches the rest of the parser's
      // case/accent folding so "uber" hits "Uber Eats" and "café"
      // hits "Cafe Loustic".
      if (q.descriptionTokens.length) {
        const desc = normalise(tx.description ?? '');
        for (const tok of q.descriptionTokens) {
          if (!desc.includes(tok)) return false;
        }
      }
      const d = getTxDate(tx, preferences.dateType);
      if (d < q.dateRange.start || d > q.dateRange.end) return false;
      return true;
    },
    [preferences.dateType]
  );

  // Filter transactions for the effective query — used by the headline
  // figure in the pinned result row and by the result modal. The total
  // is a SIGNED net (expenses subtract net of refunds, transfers contribute
  // zero), so the displayed figure matches the search result modal's sum
  // and reflects true cash flow direction.
  const matched = useMemo(() => {
    if (!effectiveQuery?.hasSignal) return { txs: [], total: 0 };
    const txs = transactions.filter(
      (tx) => tx.include_in_stats && matchPredicate(effectiveQuery, tx)
    );
    const total = aggregateTransactions(txs).net;
    return { txs, total };
  }, [effectiveQuery, transactions, matchPredicate]);

  // Same query but including out-of-stats transactions — handed to the
  // result modal so its "Include excluded" toggle can swap datasets
  // without re-filtering on every render.
  const matchedWithExcluded = useMemo(() => {
    if (!effectiveQuery?.hasSignal) return [];
    return transactions.filter((tx) => matchPredicate(effectiveQuery, tx));
  }, [effectiveQuery, transactions, matchPredicate]);

  // Projected spend per category from recurring transactions — used when the
  // user adds "forecasted" to a budget query. Mirrors the Budget page logic.
  const projectedByCategoryMap = useMemo<Map<string, number>>(() => {
    const map = new Map<string, number>();
    if (!effectiveQuery || effectiveQuery.intent !== 'budget' || !effectiveQuery.forecasted) return map;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const periodEnd = effectiveQuery.dateRange.end;
    if (periodEnd < today) return map; // period entirely in the past, nothing to project

    const installmentMap = new Map(installmentPayments.map((ip) => [ip.id, ip]));

    const advanceDate = (d: Date, recType: string): Date => {
      switch (recType) {
        case 'daily': return addDays(d, 1);
        case 'weekly': return addWeeks(d, 1);
        case 'monthly': return addMonths(d, 1);
        case 'quarterly': return addQuarters(d, 1);
        case 'yearly': return addYears(d, 1);
        default: return addMonths(d, 1);
      }
    };

    for (const rt of recurringTransactions) {
      if (!rt.is_active) continue;
      if (!rt.next_due_date) continue;
      if (!rt.category?.id) continue;

      // Only expense-type recurrences (or installment reimbursements) count.
      const effectiveType = getRecurringEffectiveType(rt, installmentPayments);
      if (effectiveType !== 'expense') continue;

      // Skip if only certain categories are targeted and this isn't one.
      if (effectiveQuery.categoryIds.length && !effectiveQuery.categoryIds.includes(rt.category.id)) continue;

      // Skip completed installments.
      if (rt.installment_payment_id) {
        const ip = installmentMap.get(rt.installment_payment_id);
        if (!ip || !ip.is_active || ip.remaining_amount <= 0) continue;
      }
      // Skip completed debts.
      if (rt.debt_id) {
        const debt = debts.find((d) => d.id === rt.debt_id);
        if (!debt || debt.status === 'completed' || debt.remaining_amount <= 0) continue;
      }

      // Compute effective end date respecting installment/debt caps.
      const rtEndDate = rt.end_date ? parseLocalDate(rt.end_date) : null;
      let effectiveEnd: Date | null = rtEndDate;
      const nextDue = parseLocalDate(rt.next_due_date);

      if (rt.installment_payment_id) {
        const ip = installmentMap.get(rt.installment_payment_id);
        if (ip && ip.is_active && ip.installment_amount > 0) {
          const maxFuture = paymentsLeft(ip.remaining_amount, ip.installment_amount);
          if (maxFuture <= 0) {
            const stop = new Date(nextDue.getTime() - 86400000);
            if (!effectiveEnd || stop < effectiveEnd) effectiveEnd = stop;
          } else {
            let last = new Date(nextDue);
            for (let i = 1; i < maxFuture; i++) last = advanceDate(last, rt.recurrence_type);
            if (!effectiveEnd || last < effectiveEnd) effectiveEnd = last;
          }
        }
      }

      const debt = resolveDebtForRecurring(rt, debts);
      if (debt) {
        if (debt.status === 'completed') {
          const stop = new Date(nextDue.getTime() - 86400000);
          if (!effectiveEnd || stop < effectiveEnd) effectiveEnd = stop;
        } else {
          const unpaidCount = scheduledDebtPayments.filter(
            (sp) => sp.debt_id === debt.id && !sp.is_paid
          ).length;
          const maxFuture =
            unpaidCount > 0
              ? unpaidCount
              : paymentsLeft(debt.remaining_amount, debt.payment_amount);
          if (maxFuture <= 0) {
            const stop = new Date(nextDue.getTime() - 86400000);
            if (!effectiveEnd || stop < effectiveEnd) effectiveEnd = stop;
          } else {
            let last = new Date(nextDue);
            for (let i = 1; i < maxFuture; i++) last = advanceDate(last, rt.recurrence_type);
            if (!effectiveEnd || last < effectiveEnd) effectiveEnd = last;
          }
        }
      }

      let cursor = new Date(nextDue);
      cursor.setHours(0, 0, 0, 0);
      const cap = 500;
      let n = 0;
      while (cursor <= periodEnd && n < cap) {
        if (effectiveEnd && cursor > effectiveEnd) break;
        // Only count occurrences that are in the future (from today onwards)
        // and within the queried period.
        if (cursor >= today && cursor >= effectiveQuery.dateRange.start) {
          const dateStr = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
          const amt = getRecurringDisplayAmount(rt, dateStr, installmentPayments, debts, scheduledDebtPayments);
          const catId = rt.category.id;
          map.set(catId, (map.get(catId) ?? 0) + amt);
        }
        cursor = advanceDate(cursor, rt.recurrence_type);
        n++;
      }
    }
    return map;
  }, [effectiveQuery, recurringTransactions, installmentPayments, debts, scheduledDebtPayments]);

  // Budget rows: for every relevant category, compute spent (net of
  // refunds) over the period and compare to monthly_budget × months.
  // Targeted to the user-named categories when they specified some,
  // else all categories.
  const budgetRows = useMemo<BudgetSummaryRow[]>(() => {
    if (!effectiveQuery || effectiveQuery.intent !== 'budget') return [];
    const targetIds = effectiveQuery.categoryIds.length
      ? new Set(effectiveQuery.categoryIds)
      : null;
    const candidates = targetIds
      ? categories.filter((c) => targetIds.has(c.id))
      : categories;

    // Months covered by the date range, used to scale a monthly budget
    // to the queried period. At least 1 month so a single-day query
    // still has a sensible bar.
    const start = effectiveQuery.dateRange.start;
    const end = effectiveQuery.dateRange.end;
    return candidates
      .map((cat) => {
        const txs = transactions.filter(
          (tx) =>
            tx.include_in_stats &&
            tx.type === 'expense' &&
            tx.category?.id === cat.id &&
            matchPredicate(
              // Force expense type + category for this row regardless of
              // the user's typed type — budget views are inherently
              // about category spend.
              { ...effectiveQuery, type: 'expense', categoryIds: [cat.id] },
              tx
            )
        );
        const spent = txs.reduce(
          (acc, tx) => acc + (Number(tx.amount) - Number(tx.refunded_amount || 0)),
          0
        );
        const projectedSpend = projectedByCategoryMap.get(cat.id) ?? 0;
        // Whole months, as before, but each month brings its own cap.
        const catRules = rulesForCategory(budgetRules, cat.id);
        const capNow = resolveMonthlyBudget(cat.budget, catRules, end);
        const monthlyBudget = capNow && capNow > 0 ? capNow : null;
        const rangeBudget = budgetForPeriod(
          cat.budget,
          catRules,
          new Date(start.getFullYear(), start.getMonth(), 1),
          new Date(end.getFullYear(), end.getMonth() + 1, 0),
        );
        const expectedBudget = rangeBudget && rangeBudget > 0 ? rangeBudget : null;
        const pctUsed = expectedBudget !== null && expectedBudget > 0 ? spent / expectedBudget : null;
        const pctForecast =
          expectedBudget !== null && expectedBudget > 0
            ? (spent + projectedSpend) / expectedBudget
            : null;
        const breached = expectedBudget !== null && spent > expectedBudget;
        const forecastBreached =
          expectedBudget !== null && spent + projectedSpend > expectedBudget;
        return {
          categoryId: cat.id,
          categoryName: cat.name,
          color: cat.color,
          monthlyBudget,
          expectedBudget,
          spent,
          projectedSpend,
          pctUsed,
          pctForecast,
          breached,
          forecastBreached,
        } satisfies BudgetSummaryRow;
      })
      // For a multi-category budget view, surface budgeted categories
      // first and sort breaches to the top.
      .sort((a, b) => {
        // In forecasted mode, sort by forecast breach first.
        const aBreached = effectiveQuery.forecasted ? a.forecastBreached : a.breached;
        const bBreached = effectiveQuery.forecasted ? b.forecastBreached : b.breached;
        if (aBreached !== bBreached) return aBreached ? -1 : 1;
        const ap = (effectiveQuery.forecasted ? a.pctForecast : a.pctUsed) ?? -1;
        const bp = (effectiveQuery.forecasted ? b.pctForecast : b.pctUsed) ?? -1;
        return bp - ap;
      });
  }, [effectiveQuery, categories, transactions, matchPredicate, projectedByCategoryMap, budgetRules]);

  // Average stats over the queried period: total / day / week / month.
  const averageStats = useMemo<AverageStats | null>(() => {
    if (!effectiveQuery || effectiveQuery.intent !== 'average') return null;
    const total = matched.txs.reduce(
      (acc, tx) => acc + (Number(tx.amount) - Number(tx.refunded_amount || 0)),
      0
    );
    const ms = effectiveQuery.dateRange.end.getTime() - effectiveQuery.dateRange.start.getTime();
    const days = Math.max(1, Math.round(ms / 86400000));
    return {
      total,
      count: matched.txs.length,
      days,
      perDay: total / days,
      perWeek: (total / days) * 7,
      perMonth: (total / days) * 30,
    };
  }, [effectiveQuery, matched.txs]);

  const matchedCategoryNames = useMemo(
    () => effectiveQuery?.categoryIds.map((id) => categories.find((c) => c.id === id)?.name).filter(Boolean) as string[]
      ?? [],
    [effectiveQuery, categories]
  );
  const matchedAccountNames = useMemo(
    () => effectiveQuery?.accountIds.map((id) => accounts.find((a) => a.id === id)?.name).filter(Boolean) as string[]
      ?? [],
    [effectiveQuery, accounts]
  );

  const openResult = useCallback(() => {
    if (!effectiveQuery?.hasSignal) return;
    // Snapshot live derivations into state. closePalette() clears
    // `input`, which re-runs the useMemo chain and would otherwise
    // hand the modal an empty transaction list.
    setResultQuery(effectiveQuery);
    setResultTxs(matched.txs);
    setResultTxsAll(matchedWithExcluded);
    setResultCategoryNames(matchedCategoryNames);
    setResultAccountNames(matchedAccountNames);
    setResultBudgetRows(budgetRows);
    setResultAverageStats(averageStats);
    setResultIncludeExcluded(false);
    setResultOpen(true);
    // Capture the typed query so it surfaces in next-session recents.
    pushRecent(input);
    closePalette();
  }, [
    effectiveQuery,
    matched.txs,
    matchedWithExcluded,
    matchedCategoryNames,
    matchedAccountNames,
    budgetRows,
    averageStats,
    closePalette,
    pushRecent,
    input,
  ]);

  const handleOpenInTransactions = useCallback(() => {
    setResultOpen(false);
    navigate('/transactions');
  }, [navigate]);

  const periodLabel = effectiveQuery
    ? t(effectiveQuery.periodLabelKey, { defaultValue: effectiveQuery.periodLabelDefault })
    : '';
  const typeLabel = effectiveQuery?.type
    ? t(`search.type.${effectiveQuery.type}`, {
        defaultValue:
          effectiveQuery.type === 'income' ? 'Income' : effectiveQuery.type === 'expense' ? 'Expenses' : 'Transfers',
      })
    : t('search.type.all', { defaultValue: 'All transactions' });

  // Pinned-row preview content varies by intent — the single line in
  // the palette should already hint at what the modal will show.
  const intentPreview = (() => {
    if (!effectiveQuery) return { headline: '', figure: '' };
    switch (effectiveQuery.intent) {
      case 'budget': {
        const isForecasted = effectiveQuery.forecasted;
        const forecastLabel = isForecasted
          ? ` · ${t('search.forecastSuffix', { defaultValue: 'forecast' })}`
          : '';
        if (effectiveQuery.breachesOnly) {
          const breaches = budgetRows.filter((r) => r.breached);
          return {
            headline: t('search.intent.budgetBreaches', { defaultValue: 'Budget breaches' }),
            figure: t('search.breachCount', {
              count: breaches.length,
              defaultValue: `${breaches.length} categor${breaches.length === 1 ? 'y' : 'ies'} over`,
            }),
          };
        }
        if (budgetRows.length === 1) {
          const r = budgetRows[0];
          const pct = isForecasted ? (r.pctForecast ?? r.pctUsed) : r.pctUsed;
          const remaining = isForecasted
            ? Math.max(0, (r.expectedBudget ?? 0) - r.spent - r.projectedSpend)
            : Math.max(0, (r.expectedBudget ?? 0) - r.spent);
          if (r.expectedBudget !== null && pct !== null) {
            return {
              headline: `${t('search.intent.budget', { defaultValue: 'Budget' })} · ${r.categoryName}${forecastLabel}`,
              figure: `${(pct * 100).toFixed(0)}% · ${formatCurrency(remaining)} ${t('search.left', { defaultValue: 'left' })}`,
            };
          }
          return {
            headline: `${t('search.intent.budget', { defaultValue: 'Budget' })} · ${r.categoryName}${forecastLabel}`,
            figure: formatCurrency(r.spent),
          };
        }
        return {
          headline: `${t('search.intent.budget', { defaultValue: 'Budget' })}${forecastLabel}`,
          figure: t('search.budgetCategoryCount', {
            count: budgetRows.length,
            defaultValue: `${budgetRows.length} categor${budgetRows.length === 1 ? 'y' : 'ies'}`,
          }),
        };
      }
      case 'top':
        return {
          headline: t('search.intent.top', { defaultValue: 'Top {{n}} expenses', n: effectiveQuery.topN }),
          figure: formatCurrency(Math.abs(matched.total)),
        };
      case 'average': {
        if (!averageStats) return { headline: '', figure: '' };
        return {
          headline: `${t('search.intent.average', { defaultValue: 'Average' })} · ${typeLabel}`,
          figure: `${formatCurrency(Math.abs(averageStats.perDay))}/${t('search.perDayShort', { defaultValue: 'd' })}`,
        };
      }
      default: {
        // Sign follows the actual signed net (matched.total comes from
        // aggregateTransactions: income +, expense −, transfer 0), so
        // mixed queries like "easyjet" — expenses + a funding transfer —
        // show the real direction instead of inflating with the transfer.
        const sign = matched.total > 0 ? '+' : matched.total < 0 ? '−' : '';
        return {
          headline: `${typeLabel}`,
          figure: `${sign}${formatCurrency(Math.abs(matched.total))}`,
        };
      }
    }
  })();

  // ── Query chip types ────────────────────────────────────────────────────
  type ChipVariant = 'base' | 'category' | 'period' | 'forecast' | 'type';
  interface QChip { text: string; variant: ChipVariant }

  const CHIP_STYLE: Record<ChipVariant, string> = {
    base:     'bg-muted/80 text-foreground',
    type:     'bg-muted/80 text-foreground',
    category: 'bg-primary/10 text-primary border border-primary/25',
    period:   'bg-info/10 text-info border border-info/25',
    forecast: 'bg-warning/10 text-warning border border-warning/25',
  };

  const renderChips = (chips: QChip[]) => (
    <span className="flex items-center gap-1 flex-wrap">
      {chips.map((c, i) => (
        <span key={i} className={`px-1.5 py-0.5 rounded text-[11px] font-medium leading-none ${CHIP_STYLE[c.variant]}`}>
          {c.text}
        </span>
      ))}
    </span>
  );

  // ── Budget starters (empty state) ────────────────────────────────────────
  // One row per category that has a monthly budget set. Tapping fills
  // the input with "budget <Category> this month" so the user can tweak
  // period or add "forecasted" without needing to know the query syntax.
  const budgetStarters = useMemo(() => {
    const budgeted = categories.filter((c) => c.budget && c.budget > 0);
    // Fall back to first few categories if none have budgets (new users).
    const source = budgeted.length > 0 ? budgeted : categories;
    return source.slice(0, 6).map((cat) => ({
      id: `budget-starter-${cat.id}`,
      query: `budget ${cat.name} this month`,
      chips: [
        { text: 'budget', variant: 'base' as const },
        { text: cat.name, variant: 'category' as const },
        { text: t('search.period.mtd', { defaultValue: 'This month' }), variant: 'period' as const },
      ] as QChip[],
    }));
  }, [categories, t]);

  // ── Quick query starters (empty state) ──────────────────────────────────
  const quickSuggestions = useMemo(() => {
    const year = new Date().getFullYear();
    return [
      {
        id: 'expenses-thismonth',
        query: 'expenses this month',
        chips: [
          { text: t('search.type.expense', { defaultValue: 'Expenses' }), variant: 'type' as const },
          { text: t('search.period.mtd', { defaultValue: 'This month' }), variant: 'period' as const },
        ] as QChip[],
        Icon: ArrowUpRight,
      },
      {
        id: 'income-ytd',
        query: 'income ytd',
        chips: [
          { text: t('search.type.income', { defaultValue: 'Income' }), variant: 'type' as const },
          { text: t('search.period.ytd', { defaultValue: 'YTD' }), variant: 'period' as const },
        ] as QChip[],
        Icon: ArrowDownLeft,
      },
      {
        id: 'top5-thismonth',
        query: 'top 5 this month',
        chips: [
          { text: 'Top 5', variant: 'base' as const },
          { text: t('search.period.mtd', { defaultValue: 'This month' }), variant: 'period' as const },
        ] as QChip[],
        Icon: TrendingUp,
      },
      {
        id: 'expenses-year',
        query: `expenses ${year}`,
        chips: [
          { text: t('search.type.expense', { defaultValue: 'Expenses' }), variant: 'type' as const },
          { text: String(year), variant: 'period' as const },
        ] as QChip[],
        Icon: ArrowUpRight,
      },
    ];
  }, [t]);

  // ── Contextual completions (while typing) ────────────────────────────────
  // Shown when the user has a partial budget query. Guides them through
  // adding a category → a period → "forecasted" in three progressive stages.
  const contextualCompletions = useMemo(() => {
    if (!input || !parsed || parsed.intent !== 'budget' || parsed.breachesOnly) return [];
    type Completion = { id: string; query: string; chips: QChip[]; hint?: string; Icon: typeof Target };
    const result: Completion[] = [];

    const hasCat = parsed.categoryIds.length > 0;
    const hasPeriod = !parsed.periodWasDefault;
    const catName = hasCat
      ? (categories.find((c) => c.id === parsed.categoryIds[0])?.name ?? '')
      : '';

    if (!hasCat) {
      // Stage 1: budget typed but no category — suggest adding one.
      const catsSorted = [...categories].sort(
        (a, b) => (b.budget && b.budget > 0 ? 1 : 0) - (a.budget && a.budget > 0 ? 1 : 0)
      );
      catsSorted.slice(0, 5).forEach((cat) => {
        result.push({
          id: `complete-cat-${cat.id}`,
          query: `budget ${cat.name}`,
          chips: [
            { text: 'budget', variant: 'base' },
            { text: cat.name, variant: 'category' },
          ],
          hint: t('palette.addCategory', { defaultValue: 'category' }),
          Icon: Target,
        });
      });
    } else if (!hasPeriod) {
      // Stage 2: category present, period not explicit — suggest periods.
      const year = new Date().getFullYear();
      ([
        {
          key: 'thismonth', query: `budget ${catName} this month`,
          chips: [{ text: 'budget', variant: 'base' }, { text: catName, variant: 'category' }, { text: t('search.period.mtd', { defaultValue: 'This month' }), variant: 'period' }] as QChip[],
        },
        {
          key: 'ytd', query: `budget ${catName} ytd`,
          chips: [{ text: 'budget', variant: 'base' }, { text: catName, variant: 'category' }, { text: t('search.period.ytd', { defaultValue: 'YTD' }), variant: 'period' }] as QChip[],
        },
        {
          key: 'lastmonth', query: `budget ${catName} last month`,
          chips: [{ text: 'budget', variant: 'base' }, { text: catName, variant: 'category' }, { text: t('search.period.lastMonth', { defaultValue: 'Last month' }), variant: 'period' }] as QChip[],
        },
        {
          key: 'year', query: `budget ${catName} ${year}`,
          chips: [{ text: 'budget', variant: 'base' }, { text: catName, variant: 'category' }, { text: String(year), variant: 'period' }] as QChip[],
        },
      ]).forEach(({ key, query, chips }) => {
        result.push({ id: `complete-period-${key}`, query, chips, Icon: CalendarDays });
      });
    } else if (!parsed.forecasted) {
      // Stage 3: category + explicit period present, no forecast — offer it.
      const periodLabel = t(parsed.periodLabelKey, { defaultValue: parsed.periodLabelDefault });
      result.push({
        id: 'complete-forecast',
        query: `${input.trim()} forecasted`,
        chips: [
          { text: 'budget', variant: 'base' },
          { text: catName, variant: 'category' },
          { text: periodLabel, variant: 'period' },
          { text: uiLocale === 'fr' ? 'prévisionnel' : 'forecasted', variant: 'forecast' },
        ],
        hint: t('palette.addForecast', { defaultValue: 'Add forecast' }),
        Icon: Zap,
      });
    }

    return result;
  }, [input, parsed, categories, t, uiLocale]);

  return (
    <>
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput
        value={input}
        onValueChange={setInput}
        placeholder={t('common.searchPalettePlaceholder', { defaultValue: 'Search pages, transactions, accounts, debts…' })}
      />

      {/* Diagnostic line: surfaces tokens the parser couldn't match so
          the user can see what was/wasn't understood. */}
      {parsed && parsed.unmatchedTokens.length > 0 && (
        <div className="px-4 py-1.5 border-b border-line bg-bg-subtle/50 text-[11px] text-muted-foreground">
          {t('palette.couldNotMatch', { defaultValue: "Couldn't match" })}:{' '}
          <span className="font-mono text-foreground">{parsed.unmatchedTokens.join(' ')}</span>
        </div>
      )}

      <CommandList>
        <CommandEmpty>
          <div className="py-6 px-4 text-center">
            <p className="text-sm text-muted-foreground">{t('common.noResults', { defaultValue: 'No results found' })}</p>
            <p className="text-xs text-muted-foreground/60 mt-1">{t('common.tryAnotherSearchTerm', { defaultValue: 'Try a different search term' })}</p>
            {input.trim().length > 2 && (
              <button
                type="button"
                onClick={() => { setOpen(false); openTrace(input.trim()); }}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-xs hover:bg-bg-hover hover:border-line-strong transition-colors"
              >
                <TraceMark size="sm" plain />
                {t('palette.askTrace', { defaultValue: 'Ask Trace instead' })}
              </button>
            )}
          </div>
        </CommandEmpty>

        {/* Escalation to the copilot. The palette stays deterministic:
            when a query needs a comparison or a judgement the parser
            can't build, this row hands it to Trace rather than guessing. */}
        {input.trim().length > 2 && (
          <CommandGroup heading={t('palette.copilot', { defaultValue: 'Copilot' })}>
            <CommandItem
              value={input + ' __ask_trace__'}
              onSelect={() => { setOpen(false); openTrace(input.trim()); }}
            >
              <TraceMark size="sm" plain className="mr-2" />
              <span className="text-sm truncate">
                {t('palette.askTraceAbout', { defaultValue: 'Ask Trace' })}: <span className="text-muted-foreground">{input.trim()}</span>
              </span>
            </CommandItem>
          </CommandGroup>
        )}

        {/* Empty-state: recents (user's own past queries) + suggestions
            (parser grammar examples). Both surfaces are hidden as soon
            as the user starts typing. */}
        {!input && recents.length > 0 && (
          <CommandGroup heading={t('palette.recents', { defaultValue: 'Recent' })}>
            {recents.map((q) => (
              <CommandItem
                key={`recent-${q}`}
                value={`__recent__ ${q}`}
                onSelect={() => setInput(q)}
              >
                <Clock className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-mono text-foreground truncate">{q}</span>
                <button
                  type="button"
                  aria-label={t('palette.removeRecent', { defaultValue: 'Remove from recents' })}
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    removeRecent(q);
                  }}
                  className="ml-auto p-1 rounded hover:bg-bg-hover text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X className="h-3 w-3" />
                </button>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {!input && budgetStarters.length > 0 && (
          <CommandGroup heading={t('palette.budgetByCategory', { defaultValue: 'Budget by category' })}>
            {budgetStarters.map((s) => (
              <CommandItem
                key={s.id}
                value={`__budget_starter__ ${s.id}`}
                onSelect={() => setInput(s.query)}
              >
                <Target className="mr-2 h-4 w-4 text-muted-foreground shrink-0" />
                {renderChips(s.chips)}
                <span className="ml-auto text-[11px] text-muted-foreground shrink-0">
                  {t('palette.suggestionHint', { defaultValue: 'Insert' })}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {!input && (
          <CommandGroup heading={t('palette.tryGroup', { defaultValue: 'Try a query' })}>
            {quickSuggestions.map((s) => (
              <CommandItem
                key={s.id}
                value={`__suggestion__ ${s.id}`}
                onSelect={() => setInput(s.query)}
              >
                <s.Icon className="mr-2 h-4 w-4 text-warning shrink-0" />
                {renderChips(s.chips)}
                <span className="ml-auto text-[11px] text-muted-foreground shrink-0">
                  {t('palette.suggestionHint', { defaultValue: 'Insert' })}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {effectiveQuery?.hasSignal && (
          <>
            <CommandGroup heading={t('search.resultGroup', { defaultValue: 'Search result' })}>
              <CommandItem
                // Use the raw input as the cmdk value so it always matches
                // (cmdk filters items against the input — pinning by
                // matching against the input itself is the simplest path
                // that keeps the row visible regardless of what the user
                // typed).
                value={input + ' __search_result__'}
                onSelect={openResult}
                className="flex-col items-stretch gap-1.5 py-3"
              >
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <span className="text-sm font-medium">
                    {intentPreview.headline}
                    <span className="text-muted-foreground font-normal"> · </span>
                    <span className="text-muted-foreground font-normal">{periodLabel}</span>
                  </span>
                  <span
                    className={`ml-auto text-base font-semibold tabular-nums ${
                      // For transactions/top intents, color follows the
                      // real sign of matched.total (which is the signed
                      // net). Other intents (budget, average) don't carry
                      // a sign meaning here.
                      (effectiveQuery.intent === 'transactions' || effectiveQuery.intent === 'top') &&
                      matched.total > 0
                        ? 'text-pos'
                        : (effectiveQuery.intent === 'transactions' || effectiveQuery.intent === 'top') &&
                          matched.total < 0
                        ? 'text-neg'
                        : ''
                    }`}
                  >
                    {intentPreview.figure}
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground pl-6 flex flex-wrap items-center gap-1.5">
                  {matchedCategoryNames.map((name) => (
                    <span key={`cat-${name}`} className="px-1.5 py-0.5 rounded bg-bg-subtle border border-line">
                      {name}
                    </span>
                  ))}
                  {matchedAccountNames.map((name) => (
                    <span key={`acc-${name}`} className="px-1.5 py-0.5 rounded bg-bg-subtle border border-line">
                      {name}
                    </span>
                  ))}
                  {/* Description-token chips — distinct from category /
                      account chips because they're free-text filters
                      against the description column, not entity links. */}
                  {effectiveQuery.descriptionTokens.map((tok) => (
                    <span
                      key={`desc-${tok}`}
                      className="px-1.5 py-0.5 rounded bg-info/10 border border-info/30 text-info inline-flex items-center gap-1"
                    >
                      <Search className="h-2.5 w-2.5" />
                      {tok}
                    </span>
                  ))}
                  {/* Period chip — removable when the parser silently
                      defaulted to YTD, so the user can see and override
                      the auto-default. The × button click is captured
                      via stopPropagation so it doesn't activate the
                      surrounding row. */}
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-bg-subtle border border-line"
                  >
                    {periodLabel}
                    {effectiveQuery.periodWasDefault && periodOverride !== 'all_time' && (
                      <button
                        type="button"
                        aria-label={t('palette.removePeriod', { defaultValue: 'Remove period filter' })}
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          setPeriodOverride('all_time');
                        }}
                        className="hover:text-foreground transition-colors"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </span>
                  <span>
                    {t('search.transactionCount', {
                      count: matched.txs.length,
                      defaultValue: `${matched.txs.length} transaction${matched.txs.length === 1 ? '' : 's'}`,
                    })}
                  </span>
                </div>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        {/* Contextual completions — progressive budget query builder.
            Guides the user to add category → period → forecast step by step. */}
        {input && contextualCompletions.length > 0 && (
          <>
            <CommandGroup heading={t('palette.completeQuery', { defaultValue: 'Complete your query' })}>
              {contextualCompletions.map((s) => (
                <CommandItem
                  key={s.id}
                  // Include input in value so cmdk always scores this group
                  // visible when there's a partial budget query.
                  value={`__completion__ ${input} ${s.id}`}
                  onSelect={() => setInput(s.query)}
                >
                  <s.Icon className="mr-2 h-4 w-4 text-muted-foreground shrink-0" />
                  {renderChips(s.chips)}
                  {s.hint && (
                    <span className="ml-auto text-[11px] text-muted-foreground shrink-0">{s.hint}</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        <CommandGroup heading={t('palette.pages', { defaultValue: 'Pages' })}>
          {pages.map((page) => {
            const Icon = page.icon;
            return (
              <CommandItem
                key={page.path}
                value={`${page.name} ${page.keywords}`}
                onSelect={() => handleSelect(page.path)}
              >
                <Icon className="mr-2 h-4 w-4 text-muted-foreground" />
                <span>{page.name}</span>
                <ArrowRight className="ml-auto h-3 w-3 text-muted-foreground" />
              </CommandItem>
            );
          })}
        </CommandGroup>

        <CommandSeparator />
        <CommandGroup heading={t('palette.quickActions', { defaultValue: 'Quick actions' })}>
          {quickActions.map((qa) => {
            const Icon = qa.icon;
            return (
              <CommandItem
                key={qa.key}
                value={`${qa.name} ${qa.keywords}`}
                onSelect={() => handleSelect(qa.path)}
              >
                <Icon className="mr-2 h-4 w-4 text-primary" />
                <span>{qa.name}</span>
                <kbd className="ml-auto inline-flex items-center justify-center h-5 min-w-[20px] px-1.5 rounded border border-line bg-card text-[10px] font-medium text-muted-foreground">
                  {qa.shortcut}
                </kbd>
              </CommandItem>
            );
          })}
        </CommandGroup>

        {accounts.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('navigation.accounts')}>
              {accounts.map((account) => (
                <CommandItem
                  key={account.id}
                  value={`${account.name} ${account.bank} compte account`}
                  onSelect={() => handleSelect('/accounts')}
                >
                  <Wallet className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span className="flex-1">{account.name}</span>
                  <span className="text-xs text-muted-foreground">{formatCurrency(account.balance)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {activeDebts.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('palette.activeDebts', { defaultValue: 'Active debts' })}>
              {activeDebts.map((debt) => (
                <CommandItem
                  key={debt.id}
                  value={`${debt.description} ${debt.contact_name || ''} dette pret debt loan`}
                  onSelect={() => handleSelect('/debts')}
                >
                  <Scale className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span className="flex-1 truncate">{debt.description}</span>
                  <span className="text-xs text-muted-foreground">{formatCurrency(debt.remaining_amount)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {goals && goals.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('savings.goalsTitle')}>
              {goals.map((goal) => (
                <CommandItem
                  key={goal.id}
                  value={`${goal.name} epargne objectif savings goal`}
                  onSelect={() => handleSelect('/savings')}
                >
                  <PiggyBank className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span className="flex-1 truncate">{goal.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatCurrency(goal.current_amount)} / {formatCurrency(goal.target_amount)}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {recentTransactions.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('transactions.recent')}>
              {recentTransactions.map((tx) => (
                <CommandItem
                  key={tx.id}
                  value={`${tx.description} ${tx.amount} ${tx.account?.name || ''} ${tx.category?.name || ''} transaction`}
                  onSelect={() => handleSelect('/transactions')}
                >
                  {recentIcon(tx.type)}
                  <div className="flex-1 min-w-0">
                    <span className="truncate block">{tx.description}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {format(getTxDate(tx, preferences.dateType), 'd MMM', { locale: dateLocale })}
                      {tx.account && ` · ${tx.account.name}`}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-medium tabular-nums ${
                      tx.type === 'income' ? 'text-pos' : tx.type === 'expense' ? 'text-neg' : 'text-muted-foreground'
                    }`}
                  >
                    {tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : ''}
                    {formatCurrency(tx.amount)}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>

      {/* Keyboard footer — teaches the shortcuts without being a
          tutorial overlay. Stays present at the bottom of the dialog. */}
      <div className="flex items-center gap-3 px-4 py-2 border-t border-line text-[11px] text-muted-foreground bg-bg-subtle/40">
        <span className="inline-flex items-center gap-1">
          <kbd className="inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded border border-line bg-card font-medium">↑</kbd>
          <kbd className="inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded border border-line bg-card font-medium">↓</kbd>
          {t('palette.kbdNavigate', { defaultValue: 'navigate' })}
        </span>
        <span className="inline-flex items-center gap-1">
          <kbd className="inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded border border-line bg-card font-medium">↵</kbd>
          {t('palette.kbdOpen', { defaultValue: 'open' })}
        </span>
        <span className="inline-flex items-center gap-1">
          <kbd className="inline-flex items-center justify-center h-4 min-w-[20px] px-1 rounded border border-line bg-card font-medium">esc</kbd>
          {t('palette.kbdClose', { defaultValue: 'close' })}
        </span>
        <span className="ml-auto inline-flex items-center gap-1">
          <kbd className="inline-flex items-center justify-center h-4 min-w-[20px] px-1 rounded border border-line bg-card font-medium">⌘K</kbd>
          {t('palette.kbdToggle', { defaultValue: 'toggle' })}
        </span>
      </div>
    </CommandDialog>
    <SearchResultModal
      open={resultOpen}
      onOpenChange={setResultOpen}
      query={resultQuery}
      transactions={resultIncludeExcluded ? resultTxsAll : resultTxs}
      matchedCategoryNames={resultCategoryNames}
      matchedAccountNames={resultAccountNames}
      onOpenTransactions={handleOpenInTransactions}
      includeExcluded={resultIncludeExcluded}
      onIncludeExcludedChange={setResultIncludeExcluded}
      excludedCount={resultTxsAll.length - resultTxs.length}
      budgetRows={resultBudgetRows}
      averageStats={resultAverageStats}
    />
    </>
  );
};
