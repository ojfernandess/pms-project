import { formatCurrency } from "@/lib/financialUtils";
import { titleOpenBalance } from "@/lib/financial/financialTitleStatus";
import type { FinancialTitleSettlement } from "@/services/financial/financialSettlementsService";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

type Props = {
  amount: number;
  paidAmount: number;
  settlements?: FinancialTitleSettlement[];
  showTimeline?: boolean;
};

export function ReceivablePaymentProgress({
  amount,
  paidAmount,
  settlements = [],
  showTimeline = true,
}: Props) {
  const open = titleOpenBalance(amount, paidAmount);
  const pct = amount > 0.009 ? Math.min(100, Math.round((paidAmount / amount) * 100)) : 0;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <p className="text-[10px] uppercase text-muted-foreground">Original</p>
          <p className="font-semibold">{formatCurrency(amount)}</p>
        </div>
        <div>
          <p className="text-[10px] uppercase text-muted-foreground">Recebido</p>
          <p className="font-semibold text-emerald-700">{formatCurrency(paidAmount)}</p>
        </div>
        <div>
          <p className="text-[10px] uppercase text-muted-foreground">Saldo</p>
          <p className="font-semibold">{formatCurrency(open)}</p>
        </div>
      </div>
      <div className="space-y-1">
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>Progresso</span>
          <span>{pct}%</span>
        </div>
        <div className="h-2 rounded-full bg-muted overflow-hidden">
          <div
            className="h-full bg-emerald-600 transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
      {showTimeline && settlements.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Histórico de recebimentos</p>
          <ul className="text-sm space-y-2 max-h-40 overflow-y-auto border rounded-lg p-2">
            {settlements.map((s) => (
              <li key={s.id} className="flex justify-between gap-2">
                <span className="text-muted-foreground">
                  {format(new Date(s.effective_date), "dd/MM/yyyy", { locale: ptBR })}
                  {s.payment_method ? ` · ${s.payment_method}` : ""}
                  {s.reference ? ` · ref. ${s.reference}` : ""}
                </span>
                <span className="font-medium shrink-0">{formatCurrency(s.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}