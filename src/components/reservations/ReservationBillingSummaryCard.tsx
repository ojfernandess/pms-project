import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/reservationUtils";
import {
  computeReservationBillingSplit,
  isBilledReservationMode,
  companyBillingStatusLabel,
  parseReservationBillingDetails,
  type ReservationBillingMode,
} from "@/lib/billing/reservationBilling";
import type { BillingFeeLine } from "@/lib/billing/reservationBilling";

const MODE_LABEL: Record<ReservationBillingMode, string> = {
  prepaid: "Pagamento normal",
  invoiced: "Reserva faturada",
  mixed: "Parcial + faturamento",
};

type Props = {
  billingMode?: string | null;
  billingDetails?: unknown;
  baseAmount: number;
  fees: BillingFeeLine[];
  paidAmount: number;
  companyName?: string | null;
  dueDate?: string | null;
};

export function ReservationBillingSummaryCard({
  billingMode,
  billingDetails,
  baseAmount,
  fees,
  paidAmount,
  companyName,
  dueDate,
}: Props) {
  const mode = (billingMode || "prepaid") as ReservationBillingMode;
  if (!isBilledReservationMode(mode)) return null;

  const details = parseReservationBillingDetails(billingDetails);
  const allocation = details.allocation || {};
  const summary = computeReservationBillingSplit({
    billingMode: mode,
    allocation,
    baseAmount,
    fees,
    paidAmount,
  });

  return (
    <Card className="p-4 border-indigo-200 bg-indigo-50/50">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h3 className="font-semibold text-indigo-900">Faturamento corporativo</h3>
        <Badge variant="outline">{MODE_LABEL[mode]}</Badge>
        <Badge
          variant={details.company_billing_status === "invoiced" ? "default" : "secondary"}
          className="text-xs"
        >
          {companyBillingStatusLabel(details.company_billing_status)}
        </Badge>
      </div>
      {companyName ? (
        <p className="text-sm text-slate-700 mb-2">
          Empresa: <span className="font-medium">{companyName}</span>
        </p>
      ) : null}
      {(dueDate || details.due_date) && (
        <p className="text-xs text-muted-foreground mb-2">
          Vencimento previsto: {dueDate || details.due_date}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 text-sm">
        <StatCell label="A faturar (empresa)" value={formatCurrency(summary.companyBalance)} />
        <StatCell label="Pendente hóspede" value={formatCurrency(summary.guestBalance)} />
      </div>
      {details.purchase_order ? (
        <p className="text-xs text-muted-foreground mt-2">Pedido/contrato: {details.purchase_order}</p>
      ) : null}
    </Card>
  );
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border bg-white px-2 py-1.5">
      <p className="text-[10px] uppercase text-muted-foreground">{label}</p>
      <p className="font-semibold">{value}</p>
    </div>
  );
}