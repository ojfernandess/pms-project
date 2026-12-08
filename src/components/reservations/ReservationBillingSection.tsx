import { useMemo } from "react";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Building2, Receipt } from "lucide-react";
import { formatCurrency } from "@/lib/reservationUtils";
import type { CrmB2bCompany } from "@/lib/crm/crmAdvanced";
import {
  computeReservationBillingSplit,
  isBilledReservationMode,
  type BillingFeeLine,
  type BillingPayer,
  type ReservationBillingMode,
} from "@/lib/billing/reservationBilling";
import { parseCommercialTerms, resolvePaymentTermDays } from "@/lib/billing/crmCompanyCommercialTerms";
import { cn } from "@/lib/utils";

type Props = {
  billingMode: ReservationBillingMode;
  onBillingModeChange: (mode: ReservationBillingMode) => void;
  crmCompanyId: string;
  onCrmCompanyIdChange: (id: string) => void;
  companies: CrmB2bCompany[];
  companiesLoading?: boolean;
  dueDate: string;
  onDueDateChange: (v: string) => void;
  purchaseOrder: string;
  onPurchaseOrderChange: (v: string) => void;
  costCenter: string;
  onCostCenterChange: (v: string) => void;
  billingNotes: string;
  onBillingNotesChange: (v: string) => void;
  allocation: Record<string, BillingPayer>;
  onAllocationChange: (key: string, payer: BillingPayer) => void;
  baseAmount: number;
  fees: BillingFeeLine[];
  paidAmount: number;
  disabled?: boolean;
};

const MODE_OPTIONS: { value: ReservationBillingMode; title: string; hint: string }[] = [
  { value: "prepaid", title: "Pagamento normal", hint: "Hóspede ou responsável paga na reserva" },
  { value: "invoiced", title: "Reserva faturada", hint: "Empresa recebe a fatura (City Ledger)" },
  { value: "mixed", title: "Parcial + faturamento", hint: "Parte paga no balcão, saldo faturado" },
];

export function ReservationBillingSection({
  billingMode,
  onBillingModeChange,
  crmCompanyId,
  onCrmCompanyIdChange,
  companies,
  companiesLoading,
  dueDate,
  onDueDateChange,
  purchaseOrder,
  onPurchaseOrderChange,
  costCenter,
  onCostCenterChange,
  billingNotes,
  onBillingNotesChange,
  allocation,
  onAllocationChange,
  baseAmount,
  fees,
  paidAmount,
  disabled,
}: Props) {
  const selectedCompany = companies.find((c) => c.id === crmCompanyId);
  const terms = parseCommercialTerms(selectedCompany?.commercial_terms);
  const termDays = resolvePaymentTermDays(terms);

  const summary = useMemo(
    () =>
      computeReservationBillingSplit({
        billingMode,
        allocation,
        baseAmount,
        fees,
        paidAmount,
      }),
    [billingMode, allocation, baseAmount, fees, paidAmount],
  );

  const showBilled = isBilledReservationMode(billingMode);

  return (
    <Card className="w-full p-5 space-y-5 border-indigo-200 bg-indigo-50/40 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Receipt className="h-5 w-5 text-indigo-700 shrink-0" />
          <div>
            <h3 className="font-semibold text-indigo-900">Forma de pagamento / faturamento</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Escolha como a reserva será cobrada e, se aplicável, vincule a empresa do CRM.
            </p>
          </div>
        </div>
      </div>

      <RadioGroup
        value={billingMode}
        onValueChange={(v) => onBillingModeChange(v as ReservationBillingMode)}
        className="grid gap-3 sm:grid-cols-1 md:grid-cols-3"
        disabled={disabled}
      >
        {MODE_OPTIONS.map((opt) => (
          <label
            key={opt.value}
            className={cn(
              "flex flex-col sm:flex-row items-start gap-3 rounded-xl border p-4 min-h-[88px] cursor-pointer bg-white transition-colors hover:border-indigo-300",
              billingMode === opt.value && "border-indigo-500 ring-2 ring-indigo-200 shadow-sm",
            )}
          >
            <RadioGroupItem value={opt.value} className="mt-0.5 shrink-0" />
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-semibold leading-snug">{opt.title}</p>
              <p className="text-xs text-muted-foreground leading-relaxed">{opt.hint}</p>
            </div>
          </label>
        ))}
      </RadioGroup>

      {showBilled && (
        <div className="space-y-5 rounded-xl border border-indigo-100 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
            <Building2 className="h-4 w-4" />
            Empresa responsável pelo pagamento
          </div>
          <Select
            value={crmCompanyId || ""}
            onValueChange={onCrmCompanyIdChange}
            disabled={disabled || companiesLoading}
          >
            <SelectTrigger>
              <SelectValue placeholder={companiesLoading ? "Carregando empresas…" : "Selecione a empresa"} />
            </SelectTrigger>
            <SelectContent>
              {companies
                .filter((c) => c.is_active !== false)
                .map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.trade_name || c.legal_name}
                    {c.document_number ? ` — ${c.document_number}` : ""}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {selectedCompany ? (
            <div className="text-xs text-muted-foreground space-y-1">
              <p>
                Prazo padrão:{" "}
                <Badge variant="outline" className="text-[10px]">
                  {termDays === 0 ? "À vista" : `${termDays} dias`}
                </Badge>
              </p>
              {terms.credit_limit != null ? (
                <p>Limite de crédito: {formatCurrency(Number(terms.credit_limit))}</p>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label>Vencimento previsto</Label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => onDueDateChange(e.target.value)}
                disabled={disabled}
              />
            </div>
            <div>
              <Label>Nº pedido / contrato</Label>
              <Input
                value={purchaseOrder}
                onChange={(e) => onPurchaseOrderChange(e.target.value)}
                disabled={disabled}
              />
            </div>
            <div>
              <Label>Centro de custo</Label>
              <Input
                value={costCenter}
                onChange={(e) => onCostCenterChange(e.target.value)}
                disabled={disabled}
              />
            </div>
          </div>
          <div>
            <Label>Observações de faturamento</Label>
            <Textarea
              rows={2}
              value={billingNotes}
              onChange={(e) => onBillingNotesChange(e.target.value)}
              disabled={disabled}
            />
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Quem paga cada item?</p>
            {baseAmount > 0.009 ? (
              <PayerRow
                label="Diárias / valor base"
                amount={baseAmount}
                payer={allocation.base ?? "company"}
                onChange={(p) => onAllocationChange("base", p)}
                disabled={disabled}
              />
            ) : null}
            {fees.map((f) => (
              <PayerRow
                key={f.key}
                label={f.label}
                amount={f.amount}
                payer={allocation[f.key] ?? "company"}
                onChange={(p) => onAllocationChange(f.key, p)}
                disabled={disabled}
              />
            ))}
          </div>

          <div className="rounded-md bg-slate-50 border p-3 text-sm space-y-1">
            <p className="font-medium text-slate-800">Resumo</p>
            <div className="flex justify-between">
              <span>A faturar (empresa)</span>
              <span className="font-semibold">{formatCurrency(summary.companyBalance)}</span>
            </div>
            <div className="flex justify-between">
              <span>Pagamento direto (hóspede)</span>
              <span className="font-semibold">{formatCurrency(summary.guestBalance)}</span>
            </div>
            {paidAmount > 0 ? (
              <div className="flex justify-between text-emerald-700">
                <span>Já pago na reserva</span>
                <span>{formatCurrency(paidAmount)}</span>
              </div>
            ) : null}
            <p className="text-[11px] text-muted-foreground pt-1">
              Faturamento não conta como recebimento. A empresa será cobrada em Contas a Receber na fase de
              transferência (checkout).
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}

function PayerRow({
  label,
  amount,
  payer,
  onChange,
  disabled,
}: {
  label: string;
  amount: number;
  payer: BillingPayer;
  onChange: (p: BillingPayer) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-sm">
      <div>
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground ml-2">{formatCurrency(amount)}</span>
      </div>
      <Select value={payer} onValueChange={(v) => onChange(v as BillingPayer)} disabled={disabled}>
        <SelectTrigger className="w-[140px] h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="company">Empresa</SelectItem>
          <SelectItem value="guest">Hóspede</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}