import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addMonths, format } from 'date-fns';
import { enUS, fr } from 'date-fns/locale';
import { CalendarRange, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AmountInput } from '@/components/ui/amount-input';
import { Label } from '@/components/ui/label';
import { MonthPicker } from '@/components/ui/month-picker';
import { YearPicker } from '@/components/ui/year-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useToast } from '@/hooks/use-toast';
import { useUserPreferences } from '@/hooks/useUserPreferences';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { useCategoryBudgetPeriods } from '@/hooks/useCategoryBudgetPeriods';
import type { Category } from '@/hooks/useFinancialData';
import {
  budgetForYear,
  rulesForCategory,
  type CategoryBudgetRule,
} from '@/lib/categoryBudgets';
import { describeError } from '@/lib/errorMessage';
import { cn } from '@/lib/utils';

type Scope = 'month' | 'range' | 'from' | 'year';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  category: Category | null;
  anchorMonth: Date;
}

function firstDay(value: Date): string {
  return format(value, 'yyyy-MM-01');
}

export function CategoryBudgetPeriodsModal({ open, onOpenChange, category, anchorMonth }: Props) {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { formatCurrency } = useUserPreferences();
  const { isPrivacyMode } = usePrivacy();
  const locale = i18n.language === 'fr' ? fr : enUS;
  const {
    rules,
    createRule,
    updateRule,
    deleteRule,
    copyYear,
    saving,
    deleting,
    copying,
  } = useCategoryBudgetPeriods();

  const [scope, setScope] = useState<Scope>('month');
  const [amount, setAmount] = useState('');
  const [startMonth, setStartMonth] = useState(anchorMonth);
  const [endMonth, setEndMonth] = useState(addMonths(anchorMonth, 1));
  const [year, setYear] = useState(anchorMonth);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [summaryYear, setSummaryYear] = useState(anchorMonth);
  const [copySource, setCopySource] = useState(anchorMonth);
  const [copyTarget, setCopyTarget] = useState(new Date(anchorMonth.getFullYear() + 1, 0, 1));
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  const categoryRules = useMemo(
    () => (category ? rulesForCategory(rules, category.id) : []),
    [rules, category],
  );

  useEffect(() => {
    if (!open) return;
    setScope('month');
    setAmount('');
    setStartMonth(anchorMonth);
    setEndMonth(addMonths(anchorMonth, 1));
    setYear(anchorMonth);
    setEditingId(null);
    setSummaryYear(anchorMonth);
    setCopySource(anchorMonth);
    setCopyTarget(new Date(anchorMonth.getFullYear() + 1, 0, 1));
  }, [open, anchorMonth, category?.id]);

  if (!category) return null;

  const money = (value: number) => (
    <span className={cn('font-mono tabular-nums', isPrivacyMode && 'ft-priv')}>
      {formatCurrency(value)}
    </span>
  );

  const monthLabel = (value: string) =>
    format(new Date(`${value.slice(0, 7)}-01T12:00:00`), 'MMMM yyyy', { locale });

  const periodLabel = (rule: CategoryBudgetRule) => {
    if (!rule.end_month) {
      return t('budgetPeriods.fromMonth', {
        defaultValue: 'From {{month}}',
        month: monthLabel(rule.start_month),
      });
    }
    if (rule.start_month.slice(0, 7) === rule.end_month.slice(0, 7)) {
      return monthLabel(rule.start_month);
    }
    return `${monthLabel(rule.start_month)} → ${monthLabel(rule.end_month)}`;
  };

  const resetForm = () => {
    setEditingId(null);
    setScope('month');
    setAmount('');
    setStartMonth(anchorMonth);
    setEndMonth(addMonths(anchorMonth, 1));
    setYear(anchorMonth);
  };

  const editRule = (rule: CategoryBudgetRule) => {
    setEditingId(rule.id);
    setAmount(String(rule.amount));
    const start = new Date(`${rule.start_month}T12:00:00`);
    const end = rule.end_month ? new Date(`${rule.end_month}T12:00:00`) : addMonths(start, 1);
    setStartMonth(start);
    setEndMonth(end);
    setYear(start);
    if (!rule.end_month) setScope('from');
    else if (rule.start_month === rule.end_month) setScope('month');
    else if (
      start.getMonth() === 0 &&
      end.getMonth() === 11 &&
      start.getFullYear() === end.getFullYear()
    ) setScope('year');
    else setScope('range');
  };

  const submit = async () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      toast({
        title: t('common.error', { defaultValue: 'Error' }),
        description: t('budgetPeriods.invalidAmount', { defaultValue: 'Enter an amount above zero.' }),
        variant: 'destructive',
      });
      return;
    }
    if (scope === 'range' && endMonth < startMonth) {
      toast({
        title: t('common.error', { defaultValue: 'Error' }),
        description: t('budgetPeriods.invalidRange', { defaultValue: 'The end month must follow the start month.' }),
        variant: 'destructive',
      });
      return;
    }

    let start_month = firstDay(startMonth);
    let end_month: string | null = firstDay(endMonth);
    if (scope === 'month') end_month = start_month;
    if (scope === 'from') end_month = null;
    if (scope === 'year') {
      start_month = `${year.getFullYear()}-01-01`;
      end_month = `${year.getFullYear()}-12-01`;
    }

    setFormBusy(true);
    try {
      const input = { category_id: category.id, amount: value, start_month, end_month };
      if (editingId) await updateRule({ id: editingId, ...input });
      else await createRule(input);
      toast({
        title: t('budgetPeriods.saved', { defaultValue: 'Budget period saved' }),
        description: t('budgetPeriods.savedHint', { defaultValue: 'The affected periods now use this cap.' }),
      });
      resetForm();
    } catch (error) {
      toast({
        title: t('common.error', { defaultValue: 'Error' }),
        description: describeError(error),
        variant: 'destructive',
      });
    } finally {
      setFormBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    try {
      await deleteRule(deleteId);
      toast({ title: t('budgetPeriods.deleted', { defaultValue: 'Budget period deleted' }) });
      if (editingId === deleteId) resetForm();
    } catch (error) {
      toast({
        title: t('common.error', { defaultValue: 'Error' }),
        description: describeError(error),
        variant: 'destructive',
      });
    } finally {
      setDeleteId(null);
    }
  };

  const yearTotal = budgetForYear(
    category.budget,
    categoryRules,
    summaryYear.getFullYear(),
  );

  const copy = async () => {
    try {
      const count = await copyYear({
        categoryId: category.id,
        baseBudget: category.budget,
        sourceYear: copySource.getFullYear(),
        targetYear: copyTarget.getFullYear(),
      });
      toast({
        title: t('budgetPeriods.copied', { defaultValue: 'Year copied' }),
        description: t('budgetPeriods.copiedHint', {
          defaultValue: '{{count}} monthly caps copied to {{year}}.',
          count,
          year: copyTarget.getFullYear(),
        }),
      });
      setSummaryYear(copyTarget);
    } catch (error) {
      const detail = describeError(error);
      toast({
        title: t('common.error', { defaultValue: 'Error' }),
        description: detail.includes('budget_copy_requires_twelve_caps')
          ? t('budgetPeriods.copyNeedsTwelve', {
              defaultValue: 'Every month of the source year needs a cap before it can be copied.',
            })
          : detail,
        variant: 'destructive',
      });
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="w-[95vw] sm:max-w-2xl max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0">
          <DialogHeader className="px-5 pt-5 pb-4 border-b border-line">
            <DialogTitle className="text-base flex items-center gap-2">
              <CalendarRange className="h-4 w-4" />
              {t('budgetPeriods.title', { defaultValue: 'Budgets by period' })} · {category.name}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t('budgetPeriods.description', {
                defaultValue: 'A precise month overrides a range, which overrides a from-rule, which overrides the base budget.',
              })}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
            <div className="rounded-lg border border-line bg-bg-subtle/50 p-3.5">
              <div className="ft-eyebrow mb-3">
                {editingId
                  ? t('budgetPeriods.editRule', { defaultValue: 'Edit a period' })
                  : t('budgetPeriods.newRule', { defaultValue: 'Add a period' })}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('budgetPeriods.scope', { defaultValue: 'Applies to' })}</Label>
                  <Select value={scope} onValueChange={(value) => setScope(value as Scope)}>
                    <SelectTrigger aria-label={t('budgetPeriods.scope', { defaultValue: 'Applies to' })}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="month">{t('budgetPeriods.scopeMonth', { defaultValue: 'One month only' })}</SelectItem>
                      <SelectItem value="range">{t('budgetPeriods.scopeRange', { defaultValue: 'A range of months' })}</SelectItem>
                      <SelectItem value="from">{t('budgetPeriods.scopeFrom', { defaultValue: 'From a month onwards' })}</SelectItem>
                      <SelectItem value="year">{t('budgetPeriods.scopeYear', { defaultValue: 'A whole year' })}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('budgetPeriods.amount', { defaultValue: 'Monthly cap' })}</Label>
                  <AmountInput
                    value={amount}
                    onChange={setAmount}
                    placeholder="0.00"
                    aria-label={t('budgetPeriods.amount', { defaultValue: 'Monthly cap' })}
                    className="h-9 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                {scope === 'year' ? (
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t('budgetPeriods.year', { defaultValue: 'Year' })}</Label>
                    <YearPicker selected={year} onSelect={(value) => value && setYear(value)} />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label className="text-xs">
                      {scope === 'range'
                        ? t('budgetPeriods.startMonth', { defaultValue: 'First month' })
                        : t('budgetPeriods.month', { defaultValue: 'Month' })}
                    </Label>
                    <MonthPicker selected={startMonth} onSelect={(value) => value && setStartMonth(value)} />
                  </div>
                )}
                {scope === 'range' && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t('budgetPeriods.endMonth', { defaultValue: 'Last month' })}</Label>
                    <MonthPicker selected={endMonth} onSelect={(value) => value && setEndMonth(value)} />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 mt-3">
                {editingId && (
                  <Button variant="ghost" size="sm" onClick={resetForm}>
                    {t('common.cancel', { defaultValue: 'Cancel' })}
                  </Button>
                )}
                <Button size="sm" onClick={submit} disabled={saving || formBusy}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  {saving || formBusy
                    ? t('common.saving', { defaultValue: 'Saving…' })
                    : editingId
                      ? t('common.save', { defaultValue: 'Save' })
                      : t('common.add', { defaultValue: 'Add' })}
                </Button>
              </div>
            </div>

            <div>
              <div className="ft-eyebrow mb-2">{t('budgetPeriods.rules', { defaultValue: 'Your period rules' })}</div>
              {categoryRules.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t('budgetPeriods.empty', {
                    defaultValue: 'No period rule yet. The base budget applies to every month.',
                  })}
                </p>
              ) : (
                <div className="divide-y divide-line border border-line rounded-lg overflow-hidden">
                  {categoryRules.map((rule) => (
                    <div key={rule.id} className="flex items-center gap-3 px-3 py-2.5 bg-card">
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium truncate">{periodLabel(rule)}</div>
                        <div className="text-xs text-muted-foreground">{money(rule.amount)} / {t('budget.month', { defaultValue: 'mo' })}</div>
                      </div>
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => editRule(rule)} aria-label={t('common.edit', { defaultValue: 'Edit' })}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => setDeleteId(rule.id)} aria-label={t('common.delete', { defaultValue: 'Delete' })}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end rounded-lg border border-line p-3.5">
              <div className="space-y-1.5">
                <Label className="text-xs">{t('budgetPeriods.annualTotal', { defaultValue: 'Automatic annual total' })}</Label>
                <YearPicker selected={summaryYear} onSelect={(value) => value && setSummaryYear(value)} />
              </div>
              <div className="text-left sm:text-right">
                <div className="text-lg font-semibold">{yearTotal == null ? '—' : money(yearTotal)}</div>
                <div className="text-[11px] text-muted-foreground">
                  {t('budgetPeriods.annualHint', { defaultValue: 'Sum of the 12 effective monthly caps' })}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-line bg-bg-subtle/50 p-3.5">
              <div className="ft-eyebrow mb-3">{t('budgetPeriods.copyTitle', { defaultValue: 'Copy a year' })}</div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('budgetPeriods.copySource', { defaultValue: 'From year' })}</Label>
                  <YearPicker selected={copySource} onSelect={(value) => value && setCopySource(value)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t('budgetPeriods.copyTarget', { defaultValue: 'To year' })}</Label>
                  <YearPicker selected={copyTarget} onSelect={(value) => value && setCopyTarget(value)} />
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={copy}
                disabled={copying || copySource.getFullYear() === copyTarget.getFullYear()}
              >
                <Copy className="h-3.5 w-3.5 mr-1.5" />
                {copying
                  ? t('common.saving', { defaultValue: 'Saving…' })
                  : t('budgetPeriods.copyAction', { defaultValue: 'Copy monthly caps' })}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(value) => !value && setDeleteId(null)}
        title={t('budgetPeriods.deleteTitle', { defaultValue: 'Delete this budget period?' })}
        description={t('budgetPeriods.deleteDescription', {
          defaultValue: 'The months concerned will fall back to the next applicable rule or to the base budget.',
        })}
        confirmText={t('common.delete', { defaultValue: 'Delete' })}
        onConfirm={() => { void confirmDelete(); }}
      />
    </>
  );
}
