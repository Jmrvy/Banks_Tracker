import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useSavingsGoals } from '@/hooks/useSavingsGoals';
import { cn } from '@/lib/utils';

interface Props {
  goalId: string;
  direction: 'in' | 'out';
  onChange: (goalId: string, direction: 'in' | 'out') => void;
}

/**
 * Links a transaction to a savings goal. "in" (money put aside) adds to the
 * goal's saved amount via a DB trigger; "out" (withdrawn / used) does not.
 */
export function SavingsGoalLinkField({ goalId, direction, onChange }: Props) {
  const { t } = useTranslation();
  const { goals } = useSavingsGoals();
  if (goals.length === 0) return null;

  return (
    <div className="space-y-2">
      <Label>{t('savings.linkLabel', { defaultValue: 'Savings goal' })}</Label>
      <Select value={goalId || 'none'} onValueChange={(v) => onChange(v === 'none' ? '' : v, direction)}>
        <SelectTrigger>
          <SelectValue placeholder={t('specialBudgets.noLink', { defaultValue: 'None' })} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{t('specialBudgets.noLink', { defaultValue: 'None' })}</SelectItem>
          {goals.map((g) => (
            <SelectItem key={g.id} value={g.id}>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: g.color || '#3B82F6' }} />
                {g.name}
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {goalId && (
        <div className="grid grid-cols-2 gap-2">
          {(['in', 'out'] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onChange(goalId, d)}
              className={cn(
                'rounded-md border px-3 py-2 text-xs text-left transition-colors',
                direction === d ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground',
              )}
            >
              {d === 'in'
                ? t('savings.linkIn', { defaultValue: 'Put aside for the goal' })
                : t('savings.linkOut', { defaultValue: 'Withdrawn / used for the goal' })}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
