import { SavingsGoalLinkField } from '@/components/SavingsGoalLinkField';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AmountInput } from '@/components/ui/amount-input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { PlusCircle, MinusCircle, ArrowRightLeft } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useFinancialData } from '@/hooks/useFinancialData';
import { useSpecialBudgets } from '@/hooks/useSpecialBudgets';
import { useUserPreferences } from '@/hooks/useUserPreferences';
import { DatePicker } from '@/components/ui/date-picker';
import { transactionSchemaWithTransfer, validateForm } from '@/lib/validations';
import { useForeignLeg } from '@/hooks/useForeignLeg';
import { ForeignLegFields } from '@/components/ForeignLegFields';
import { accountDisplayName, formatInCurrency, withSubaccountsNested } from '@/lib/fx';
import type { Account } from '@/hooks/useFinancialData';

interface NewTransactionModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Which type the form opens on. Callers that already know what the user
   *  is doing (an account's "Transfer" action) skip a click. */
  defaultType?: 'income' | 'expense' | 'transfer';
}

export const NewTransactionModal = ({ open, onOpenChange, defaultType = 'expense' }: NewTransactionModalProps) => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { formatCurrency, preferences } = useUserPreferences();
  const { accounts: rawAccounts, categories, createTransaction, createTransfer } = useFinancialData();
  const accounts = withSubaccountsNested(rawAccounts);
  const fxLocale = i18n.language === 'fr' ? 'fr-FR' : 'en-GB';
  /** A subaccount's balance reads in its own currency. */
  const balanceText = (a: Account) =>
    a.currency ? formatInCurrency(a.native_balance ?? 0, a.currency, fxLocale) : formatCurrency(a.balance);
  const { specialBudgets } = useSpecialBudgets();
  const activeSpecialBudgets = specialBudgets.filter((b) => b.status !== 'closed');

  const [formData, setFormData] = useState({
    description: '',
    amount: '',
    type: defaultType as 'income' | 'expense' | 'transfer',
    account_id: '',
    to_account_id: '',
    category_id: '',
    special_budget_id: '',
    savings_goal_id: '',
    savings_goal_direction: 'in' as 'in' | 'out',
    transfer_fee: '',
    transaction_date: new Date().toISOString().split('T')[0],
    value_date: new Date().toISOString().split('T')[0],
    include_in_stats: true,
    offsets_category: false
  });
  const [loading, setLoading] = useState(false);

  const resetForm = () => {
    setFormData({
      description: '',
      amount: '',
      type: defaultType,
      account_id: '',
      to_account_id: '',
      category_id: '',
      special_budget_id: '',
      savings_goal_id: '',
      savings_goal_direction: 'in',
      transfer_fee: '',
      transaction_date: new Date().toISOString().split('T')[0],
      value_date: new Date().toISOString().split('T')[0],
      include_in_stats: true,
      offsets_category: false
    });
  };

  const fx = useForeignLeg({
    type: formData.type,
    source: rawAccounts.find((a) => a.id === formData.account_id),
    dest: formData.type === 'transfer' ? rawAccounts.find((a) => a.id === formData.to_account_id) : null,
    entered: formData.amount,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Validate form data with zod schema
    const validation = validateForm(transactionSchemaWithTransfer, {
      ...formData,
      to_account_id: formData.to_account_id || undefined,
    });
    
    if (!validation.success) {
      toast({
        title: t('common.validationError'),
        description: (validation as { success: false; error: string }).error,
        variant: "destructive",
      });
      return;
    }

    if (formData.type === 'transfer' && formData.offsets_category && !formData.category_id) {
      toast({
        title: t('common.validationError'),
        description: t('transactions.offsetsTransferNeedsCategory', {
          defaultValue: 'Pick the category this money comes back on.',
        }),
        variant: 'destructive',
      });
      return;
    }

    if (fx.blocked) return;

    setLoading(true);
    
    let error;

    if (formData.type === 'transfer') {
      const result = await createTransfer({
        description: formData.description || 'Transfert',
        amount: fx.legs.amount,
        foreign_amount: fx.legs.foreign_amount,
        from_account_id: formData.account_id,
        to_account_id: formData.to_account_id,
        transfer_fee: formData.transfer_fee ? parseFloat(formData.transfer_fee) : 0,
        transaction_date: formData.transaction_date,
        category_id: formData.offsets_category ? formData.category_id : null,
        offsets_category: formData.offsets_category && !!formData.category_id,
      });
      error = result?.error;
    } else {
      const result = await createTransaction({
        description: formData.description,
        amount: fx.legs.amount,
        foreign_amount: fx.legs.foreign_amount,
        type: formData.type as 'income' | 'expense',
        account_id: formData.account_id,
        category_id: formData.category_id || undefined,
        special_budget_id: formData.special_budget_id || null,
        savings_goal_id: formData.savings_goal_id || null,
        savings_goal_direction: formData.savings_goal_id ? formData.savings_goal_direction : null,
        transaction_date: formData.transaction_date,
        value_date: formData.value_date,
        include_in_stats: formData.include_in_stats,
        offsets_category: formData.type === 'income' && !!formData.category_id && formData.offsets_category,
      });
      error = result?.error;
    }

    if (error) {
      toast({
        title: t('transactions.createError'),
        description: error.message,
        variant: "destructive",
      });
    } else {
      const typeLabel = formData.type === 'income' ? t('transactions.income') :
                       formData.type === 'transfer' ? t('transactions.transfer') : t('transactions.expense');
      toast({
        title: `${typeLabel} créé${formData.type === 'transfer' ? '' : 'e'}`,
        description: `${typeLabel} de ${fx.mode === 'spend' || fx.mode === 'convert_out' ? formatInCurrency(parseFloat(formData.amount) || 0, fx.enteredCurrency, fxLocale) : formatCurrency(parseFloat(formData.amount) || 0)} ajouté${formData.type === 'transfer' ? '' : 'e'} avec succès.`,
      });
      
      resetForm();
      onOpenChange(false);
    }
    
    setLoading(false);
  };

  const selectedAccount = accounts.find(acc => acc.id === formData.account_id);
  const selectedToAccount = accounts.find(acc => acc.id === formData.to_account_id);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-2xl max-h-[85vh] flex flex-col p-0 overflow-hidden gap-0">
        <DialogHeader className="px-4 pt-4 pb-3 sm:px-6 sm:pt-6 flex-shrink-0">
          <DialogTitle className="text-sm sm:text-lg">Nouvelle Transaction</DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-4 pb-4 sm:px-6 sm:pb-6">
        <form id="new-transaction-form" onSubmit={handleSubmit} className="space-y-3 sm:space-y-4 pt-2 sm:pt-4">
          {/* Transaction Type Toggle */}
          <div className="flex gap-1.5 sm:gap-2">
            <Button
              type="button"
              variant={formData.type === 'income' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setFormData(prev => ({ ...prev, type: 'income' }))}
              className="flex-1 h-9 sm:h-10 text-xs sm:text-sm px-2 sm:px-3"
            >
              <PlusCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1" />
              <span className="hidden xs:inline">{t('transactions.income')}</span>
              <span className="xs:hidden">+</span>
            </Button>
            <Button
              type="button"
              variant={formData.type === 'expense' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setFormData(prev => ({ ...prev, type: 'expense' }))}
              className="flex-1 h-9 sm:h-10 text-xs sm:text-sm px-2 sm:px-3"
            >
              <MinusCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1" />
              <span className="hidden xs:inline">{t('transactions.expense')}</span>
              <span className="xs:hidden">-</span>
            </Button>
            <Button
              type="button"
              variant={formData.type === 'transfer' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setFormData(prev => ({ ...prev, type: 'transfer' }))}
              className="flex-1 h-9 sm:h-10 text-xs sm:text-sm px-2 sm:px-3"
            >
              <ArrowRightLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1" />
              <span className="hidden xs:inline">{t('transactions.transfer')}</span>
              <span className="xs:hidden">⇄</span>
            </Button>
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="description">
              Description {formData.type !== 'transfer' && '*'}
            </Label>
            <Textarea
              id="description"
              placeholder={formData.type === 'transfer' ? "Description (optionnelle)..." : "Saisissez la description..."}
              value={formData.description}
              onChange={(e) => {
                const val = e.target.value;
                setFormData(prev => ({ ...prev, description: val }));
              }}
              required={formData.type !== 'transfer'}
              rows={2}
            />
          </div>

          {/* Amount */}
          <div className="space-y-2">
            <Label htmlFor="amount">
              Montant{fx.mode === 'spend' || fx.mode === 'convert_out' ? ` (${fx.enteredCurrency})` : ''} *
            </Label>
            <AmountInput
              id="amount"
              placeholder="0.00"
              value={formData.amount}
              onChange={(value) => setFormData(prev => ({ ...prev, amount: value }))}
              required
            />
          </div>

          {/* Account Selection */}
          <div className="space-y-2">
            <Label htmlFor="account">Compte *</Label>
            <Select 
              value={formData.account_id} 
              onValueChange={(value) => {
                setFormData(prev => {
                  const fromAccount = accounts.find(acc => acc.id === value);
                  const toAccount = accounts.find(acc => acc.id === prev.to_account_id);
                  const getAlias = (acc: any) => preferences.accountAliases[acc.id] || accountDisplayName(acc, rawAccounts);
                  const autoDescription = prev.type === 'transfer' && fromAccount && toAccount 
                    ? `Transfert ${getAlias(fromAccount)} → ${getAlias(toAccount)}`
                    : prev.description;
                  return { ...prev, account_id: value, description: autoDescription };
                });
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder={t('common.selectAccount')} />
              </SelectTrigger>
              <SelectContent>
                {accounts.length === 0 ? (
                  <SelectItem value="no-accounts" disabled>
                    {t('common.noAccountsAvailable')}
                  </SelectItem>
                ) : (
                  accounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      <div className="flex items-center justify-between w-full">
                        <span className={account.parent_account_id ? 'pl-3' : ''}>{accountDisplayName(account, rawAccounts)}</span>
                        <Badge variant="outline" className="ml-2 text-xs font-mono tabular-nums">
                          {balanceText(account)}
                        </Badge>
                      </div>
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
            {selectedAccount && (
              <div className="text-sm text-muted-foreground">
                Solde actuel: <span className="font-mono tabular-nums">{balanceText(selectedAccount)}</span>
              </div>
            )}
          </div>

          {/* Destination Account Selection (Transfer only) */}
          {formData.type === 'transfer' && (
            <div className="space-y-2">
              <Label htmlFor="to_account">Compte de destination *</Label>
              <Select 
                value={formData.to_account_id} 
                onValueChange={(value) => {
                  setFormData(prev => {
                    const toAccount = accounts.find(acc => acc.id === value);
                    const fromAccount = accounts.find(acc => acc.id === prev.account_id);
                    const getAlias = (acc: any) => preferences.accountAliases[acc.id] || accountDisplayName(acc, rawAccounts);
                    const autoDescription = fromAccount && toAccount 
                      ? `Transfert ${getAlias(fromAccount)} → ${getAlias(toAccount)}`
                      : prev.description;
                    return { ...prev, to_account_id: value, description: autoDescription };
                  });
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t('common.selectDestinationAccount')} />
                </SelectTrigger>
                <SelectContent>
                  {accounts.filter(acc => acc.id !== formData.account_id).map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      <div className="flex items-center justify-between w-full">
                        <span className={account.parent_account_id ? 'pl-3' : ''}>{accountDisplayName(account, rawAccounts)}</span>
                        <Badge variant="outline" className="ml-2 text-xs font-mono tabular-nums">
                          {balanceText(account)}
                        </Badge>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedToAccount && (
                <div className="text-sm text-muted-foreground">
                  Solde actuel: <span className="font-mono tabular-nums">{balanceText(selectedToAccount)}</span>
                </div>
              )}
            </div>
          )}

          <ForeignLegFields fx={fx} idPrefix="new-tx-fx" />

          {/* Transfer Fee (Transfer only) */}
          {formData.type === 'transfer' && (
            <div className="space-y-2">
              <Label htmlFor="transfer_fee">Frais de transfert (optionnel)</Label>
              <AmountInput
                id="transfer_fee"
                placeholder="0.00"
                value={formData.transfer_fee}
                onChange={(value) => setFormData(prev => ({ ...prev, transfer_fee: value }))}
              />
            </div>
          )}

          {/* A transfer is neutral until the user says this principal came
              back on a category. The original expense stays until then. */}
          {formData.type === 'transfer' && (
            <div className="space-y-3">
              <div className="flex items-start gap-3 rounded-lg border p-3">
                <Switch
                  id="new-transfer-offsets"
                  checked={formData.offsets_category}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({
                      ...prev,
                      offsets_category: checked,
                      category_id: checked ? prev.category_id : '',
                    }))
                  }
                />
                <div className="min-w-0">
                  <Label htmlFor="new-transfer-offsets" className="text-sm cursor-pointer">
                    {t('transactions.offsetsTransfer', {
                      defaultValue: 'Put back on a category',
                    })}
                  </Label>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {formData.offsets_category
                      ? t('transactions.offsetsTransferOn', {
                          defaultValue:
                            'The amount reduces what this category cost. It is not income, and the transfer fee still counts.',
                        })
                      : t('transactions.offsetsTransferOff', {
                          defaultValue:
                            'This transfer leaves the budget as it is. Turn on only for money put back after it was taken out.',
                        })}
                  </p>
                </div>
              </div>
              {formData.offsets_category && (
                <div className="space-y-2">
                  <Label htmlFor="transfer-category">{t('common.category', { defaultValue: 'Category' })}</Label>
                  <Select
                    value={formData.category_id}
                    onValueChange={(value) => setFormData(prev => ({ ...prev, category_id: value }))}
                  >
                    <SelectTrigger id="transfer-category">
                      <SelectValue placeholder={t('common.selectCategoryOptional')} />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((category) => (
                        <SelectItem key={category.id} value={category.id}>
                          <div className="flex items-center gap-2">
                            <div
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: category.color }}
                            />
                            {category.name}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}

          {/* Category Selection (Not for transfers) */}
          {formData.type !== 'transfer' && (
            <div className="space-y-2">
              <Label htmlFor="category">Catégorie</Label>
              <Select
                value={formData.category_id}
                onValueChange={(value) => setFormData(prev => ({ ...prev, category_id: value }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t('common.selectCategoryOptional')} />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      <div className="flex items-center gap-2">
                        <div
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: category.color }}
                        />
                        {category.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Money coming back rather than coming in. A category holds both
              directions, so income filed on one is earnings by default — this
              is how a gambling payout gets netted against its stakes without
              pretending to be a refund of one particular bet. */}
          {formData.type === 'income' && !!formData.category_id && (
            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Switch
                id="new-offsets-category"
                checked={formData.offsets_category}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({ ...prev, offsets_category: checked }))
                }
              />
              <div className="min-w-0">
                <Label htmlFor="new-offsets-category" className="text-sm cursor-pointer">
                  {t('transactions.offsetsCategory', {
                    defaultValue: 'Came back on this category',
                  })}
                </Label>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {formData.offsets_category
                    ? t('transactions.offsetsCategoryOn', {
                        defaultValue:
                          'Reduces what this category cost instead of counting as income.',
                      })
                    : t('transactions.offsetsCategoryOff', {
                        defaultValue:
                          'Counts as income. Turn on for money coming back rather than coming in.',
                      })}
                </p>
              </div>
            </div>
          )}

          {formData.type !== 'transfer' && (
            <SavingsGoalLinkField
              goalId={formData.savings_goal_id}
              direction={formData.savings_goal_direction}
              onChange={(goalId, direction) =>
                setFormData((prev) => ({ ...prev, savings_goal_id: goalId, savings_goal_direction: direction }))
              }
            />
          )}

          {/* Special budget link (expenses only). Tagging a tx here moves
              it out of the category budget bracket and into the special
              budget's bracket. */}
          {formData.type === 'expense' && activeSpecialBudgets.length > 0 && (
            <div className="space-y-2">
              <Label>
                {t('specialBudgets.linkLabel', { defaultValue: 'Special budget' })}
              </Label>
              <Select
                value={formData.special_budget_id || 'none'}
                onValueChange={(value) =>
                  setFormData((prev) => ({ ...prev, special_budget_id: value === 'none' ? '' : value }))
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder={t('specialBudgets.noLink', { defaultValue: 'None' })} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {t('specialBudgets.noLink', { defaultValue: 'None' })}
                  </SelectItem>
                  {activeSpecialBudgets.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      <div className="flex items-center gap-2">
                        <div
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: b.color ?? '#3B82F6' }}
                        />
                        {b.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {formData.special_budget_id && (
                <p className="text-[11px] text-muted-foreground">
                  {t('specialBudgets.linkHint', {
                    defaultValue:
                      "This transaction will count toward the special budget instead of its category's monthly budget.",
                  })}
                </p>
              )}
            </div>
          )}

          {/* Transaction Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div className="space-y-1.5 sm:space-y-2">
              <Label className="text-xs sm:text-sm">Date Comptable *</Label>
              <DatePicker
                date={formData.transaction_date ? new Date(formData.transaction_date) : undefined}
                onDateChange={(date) => {
                  const newDate = date ? date.toISOString().split('T')[0] : '';
                  setFormData(prev => ({ 
                    ...prev, 
                    transaction_date: newDate,
                    // Sync value_date only if it matches the old transaction_date
                    value_date: prev.value_date === prev.transaction_date ? newDate : prev.value_date
                  }));
                }}
                placeholder="Date comptable"
              />
            </div>
            
            <div className="space-y-1.5 sm:space-y-2">
              <Label className="text-xs sm:text-sm">Date Valeur *</Label>
              <DatePicker
                date={formData.value_date ? new Date(formData.value_date) : undefined}
                onDateChange={(date) => setFormData(prev => ({ ...prev, value_date: date ? date.toISOString().split('T')[0] : '' }))}
                placeholder="Date valeur"
              />
            </div>
          </div>

          {/* Include in Stats Toggle */}
          <div className="flex items-center justify-between space-x-2 p-4 border border-border rounded-lg bg-accent/30">
            <div className="space-y-0.5">
              <Label htmlFor="include_in_stats" className="text-sm font-medium">
                Inclure dans les statistiques
              </Label>
              <p className="text-xs text-muted-foreground">
                Si désactivé, cette transaction n'apparaîtra pas dans les calculs de revenus/dépenses
              </p>
            </div>
            <Switch
              id="include_in_stats"
              checked={formData.include_in_stats}
              onCheckedChange={(checked) => setFormData(prev => ({ ...prev, include_in_stats: checked }))}
            />
          </div>

        </form>
        </div>

          {/* Actions */}
          <div className="flex gap-2 p-4 sm:px-6 flex-shrink-0 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={loading}
              className="min-w-[100px] h-9 text-xs sm:text-sm"
            >
              Annuler
            </Button>
            <Button type="submit" form="new-transaction-form" disabled={loading || fx.blocked} className="flex-1 h-9 text-xs sm:text-sm">
              {loading ? 'Création...' : 'Créer'}
            </Button>
          </div>
      </DialogContent>
    </Dialog>
  );
};
