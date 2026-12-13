import { useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";
import { exportToCSV, exportToXLSX, formatCurrency, toFiniteNumber } from "@/lib/financialUtils";
import type { BillingAnalyticRow, SalesAnalyticRow } from "@/lib/financial/operatingReportEngine";
import { isStripePaymentCarrierLabel } from "@/lib/financial/stripeSalesBillingFees";

type AnalyticMode = "vendas" | "faturamento";

type Props = {
  salesRows: SalesAnalyticRow[];
  billingRows: BillingAnalyticRow[];
  salesTotal: number;
  billingTotal: number;
  periodLabel: string;
};

export function SalesBillingAnalytic({ salesRows, billingRows, salesTotal, billingTotal, periodLabel }: Props) {
  const [mode, setMode] = useState<AnalyticMode>("vendas");

  const salesTotals = useMemo(
    () =>
      salesRows.reduce(
        (acc, r) => ({
          lodging: acc.lodging + r.lodgingGross,
          cleaning: acc.cleaning + r.cleaningFee,
          gross: acc.gross + r.grossTotal,
          net: acc.net + r.net,
          carrierFees: acc.carrierFees + r.paymentCarrierFees,
          stripeNet: acc.stripeNet + r.stripePaymentNet,
        }),
        { lodging: 0, cleaning: 0, gross: 0, net: 0, carrierFees: 0, stripeNet: 0 },
      ),
    [salesRows],
  );

  const showInstallmentColumns = useMemo(
    () => salesRows.some((r) => r.installmentsLabel !== "—" && r.installmentsLabel !== ""),
    [salesRows],
  );

  const showStripeNetColumn = useMemo(
    () =>
      salesRows.some(
        (r) =>
          r.stripePaymentNet > 0 &&
          r.paymentCarrierFees > 0 &&
          (isStripePaymentCarrierLabel(r.paymentCarrierLabel) || r.stripePaymentNet > 0),
      ),
    [salesRows],
  );

  const billingTotals = useMemo(
    () =>
      billingRows.reduce(
        (acc, r) => ({
          lodging: acc.lodging + r.lodgingNightAmount,
          cleaning: acc.cleaning + r.cleaningNightAmount,
          total: acc.total + r.nightTotalAmount,
          period: acc.period + r.periodAmount,
        }),
        { lodging: 0, cleaning: 0, total: 0, period: 0 },
      ),
    [billingRows],
  );

  const exportRows = useMemo(() => {
    if (mode === "vendas") {
      return salesRows.map((r) => ({
        Hotel: r.establishmentName,
        Reserva: r.reservationDisplay,
        Hospede: r.guestName,
        Canal: r.channelDisplay,
        Criacao: r.createdAtLabel,
        Chegada: r.checkinLabel,
        Partida: r.checkoutLabel,
        Status: r.statusLabel,
        Diarias: r.nights,
        Data_venda: r.saleDateLabel,
        Data_reserva: r.reservationDateLabel,
        Previsao_recebimento: r.expectedReceiptLabel,
        Parcelas: r.installmentsLabel !== "—" ? r.installmentsLabel : "",
        Proximas_parcelas: r.upcomingInstallmentsLabel !== "—" ? r.upcomingInstallmentsLabel : "",
        Recebimento_efetivo: r.actualReceiptLabel,
        Portador: r.paymentCarrierLabel,
        Valor_diarias: r.lodgingGross,
        Taxa_limpeza: r.cleaningFee,
        Total_diarias_mais_limpeza: r.grossTotal,
        Diaria_media_hospedagem: r.adr,
        Taxas_portador: r.paymentCarrierFees,
        Liquido_Stripe_recebido:
          r.paymentCarrierFees > 0 && r.stripePaymentNet > 0 ? r.stripePaymentNet : "",
        Liquido: r.net,
      }));
    }
    return billingRows.map((r) => ({
      Estabelecimento: r.establishmentLabel,
      Reserva: r.reservationDisplay,
      ID_reserva: r.identificationNumber,
      Hospede: r.guestName,
      Data_da_diaria: r.nightDateLabel,
      Codigo_tarifario: r.rateCodeLabel,
      Tipo_tarifa: r.rateTypeLabel,
      Lancamento_origem: r.originLabel,
      Criacao: r.createdAtLabel,
      Chegada: r.checkinLabel,
      Partida: r.checkoutLabel,
      Status: r.statusLabel,
      Empresa: r.companyName,
      Valor_diaria: r.lodgingNightAmount,
      Taxa_limpeza: r.cleaningNightAmount,
      Total_diaria_mais_limpeza: r.nightTotalAmount,
      Previsao_recebimento: r.expectedReceiptLabel,
      Recebimento_efetivo: r.actualReceiptLabel,
      Portador: r.paymentCarrierLabel,
      Valor_no_periodo: r.periodAmount,
    }));
  }, [mode, salesRows, billingRows]);

  const onExport = async (kind: "csv" | "xlsx") => {
    const name = `analitico-${mode}-${periodLabel.replace(/\//g, "-")}`;
    if (kind === "xlsx") await exportToXLSX(exportRows, name, "Analitico");
    else exportToCSV(exportRows, name);
    toast.success("Analítico exportado.");
  };

  const totalLabel = mode === "vendas" ? formatCurrency(salesTotal) : formatCurrency(billingTotal);
  const rowCount = mode === "vendas" ? salesRows.length : billingRows.length;

  return (
    <Card className="p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">Analítico</h3>
          <p className="text-xs text-muted-foreground">
            Detalhe linha a linha conforme o critério selecionado ({periodLabel}). Líquido de vendas:
            comissão canal, repasse proprietário e taxas (Stripe real ou portador manual).{" "}
            {showStripeNetColumn
              ? "A coluna Líquido Stripe é o valor recebido na conta após a taxa da Stripe."
              : null}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[160px]">
            <Label className="text-xs text-muted-foreground">Visão</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as AnalyticMode)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="vendas">Vendas</SelectItem>
                <SelectItem value="faturamento">Faturamento</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" size="sm" onClick={() => onExport("csv")}>
            CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => onExport("xlsx")}>
            <FileSpreadsheet className="mr-2 h-4 w-4" />
            Excel
          </Button>
        </div>
      </div>

      {rowCount === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Nenhum registro no período para esta visão.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          {mode === "vendas" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Hotel</TableHead>
                  <TableHead className="text-right">Reserva</TableHead>
                  <TableHead>Hóspede</TableHead>
                  <TableHead>Canal</TableHead>
                  <TableHead>Criação</TableHead>
                  <TableHead>Chegada</TableHead>
                  <TableHead>Partida</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Previsão receb.</TableHead>
                  <TableHead>Receb. efetivo</TableHead>
                  {showInstallmentColumns ? (
                    <>
                      <TableHead className="text-right">Parcelas</TableHead>
                      <TableHead>Próx. parcelas</TableHead>
                    </>
                  ) : null}
                  <TableHead>Portador</TableHead>
                  <TableHead className="text-right">Diárias</TableHead>
                  <TableHead className="text-right">Valor diárias</TableHead>
                  <TableHead className="text-right">Taxa limpeza</TableHead>
                  <TableHead className="text-right">Total (diária + limpeza)</TableHead>
                  <TableHead className="text-right">Diária média</TableHead>
                  <TableHead className="text-right">Taxas portador</TableHead>
                  {showStripeNetColumn ? (
                    <TableHead className="text-right">Líquido Stripe</TableHead>
                  ) : null}
                  <TableHead className="text-right">Líquido</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {salesRows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className="whitespace-nowrap font-medium">{r.establishmentName}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.reservationDisplay}</TableCell>
                    <TableCell className="max-w-[160px] truncate text-xs">{r.guestName}</TableCell>
                    <TableCell className="max-w-[140px] truncate text-xs">{r.channelDisplay}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.createdAtLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.checkinLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.checkoutLabel}</TableCell>
                    <TableCell className="text-xs">{r.statusLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.expectedReceiptLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.actualReceiptLabel}</TableCell>
                    {showInstallmentColumns ? (
                      <>
                        <TableCell className="text-right tabular-nums text-xs">
                          {r.installmentsLabel}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs max-w-[140px] truncate">
                          {r.upcomingInstallmentsLabel}
                        </TableCell>
                      </>
                    ) : null}
                    <TableCell className="max-w-[140px] truncate text-xs">{r.paymentCarrierLabel}</TableCell>
                    <TableCell className="text-right">{r.nights}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.lodgingGross)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.cleaningFee)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.grossTotal)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.adr)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {r.paymentCarrierFees > 0
                        ? formatCurrency(r.paymentCarrierFees)
                        : "—"}
                    </TableCell>
                    {showStripeNetColumn ? (
                      <TableCell className="text-right font-medium text-emerald-700 dark:text-emerald-400">
                        {r.paymentCarrierFees > 0 && r.stripePaymentNet > 0
                          ? formatCurrency(r.stripePaymentNet)
                          : "—"}
                      </TableCell>
                    ) : null}
                    <TableCell className="text-right">{formatCurrency(r.net)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/50 font-semibold">
                  <TableCell
                    colSpan={
                      11 + (showInstallmentColumns ? 2 : 0) + (showStripeNetColumn ? 1 : 0)
                    }
                  >
                    Total conferido ({salesRows.length} reserva(s))
                  </TableCell>
                  <TableCell />
                  <TableCell className="text-right">{formatCurrency(salesTotals.lodging)}</TableCell>
                  <TableCell className="text-right">{formatCurrency(salesTotals.cleaning)}</TableCell>
                  <TableCell className="text-right">{formatCurrency(salesTotals.gross)}</TableCell>
                  <TableCell />
                  <TableCell className="text-right">{formatCurrency(salesTotals.carrierFees)}</TableCell>
                  {showStripeNetColumn ? (
                    <TableCell className="text-right text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(salesTotals.stripeNet)}
                    </TableCell>
                  ) : null}
                  <TableCell className="text-right">{formatCurrency(salesTotals.net)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Estabelecimento</TableHead>
                  <TableHead className="text-right">Reserva</TableHead>
                  <TableHead className="text-right">ID reserva</TableHead>
                  <TableHead>Hóspede principal</TableHead>
                  <TableHead>Data da diária</TableHead>
                  <TableHead>Código tarifário</TableHead>
                  <TableHead>Tipo de tarifa</TableHead>
                  <TableHead>Lançamento de origem</TableHead>
                  <TableHead>Criação</TableHead>
                  <TableHead>Chegada</TableHead>
                  <TableHead>Partida</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Empresa</TableHead>
                  <TableHead>Previsão receb.</TableHead>
                  <TableHead>Receb. efetivo</TableHead>
                  <TableHead>Portador</TableHead>
                  <TableHead className="text-right">Valor diária</TableHead>
                  <TableHead className="text-right">Taxa limpeza</TableHead>
                  <TableHead className="text-right">Total (diária + limpeza)</TableHead>
                  <TableHead className="text-right">Valor considerado no período</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {billingRows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className="whitespace-nowrap text-xs font-medium">{r.establishmentLabel}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.reservationDisplay}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.identificationNumber}</TableCell>
                    <TableCell className="max-w-[180px] truncate text-xs">{r.guestName}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.nightDateLabel}</TableCell>
                    <TableCell className="text-xs">{r.rateCodeLabel}</TableCell>
                    <TableCell className="text-xs">{r.rateTypeLabel}</TableCell>
                    <TableCell className="max-w-[120px] truncate text-xs">{r.originLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.createdAtLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.checkinLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.checkoutLabel}</TableCell>
                    <TableCell className="text-xs">{r.statusLabel}</TableCell>
                    <TableCell className="max-w-[140px] truncate text-xs">{r.companyName}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.expectedReceiptLabel}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{r.actualReceiptLabel}</TableCell>
                    <TableCell className="max-w-[120px] truncate text-xs">{r.paymentCarrierLabel}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.lodgingNightAmount)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.cleaningNightAmount)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.nightTotalAmount)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(r.periodAmount)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/50 font-semibold">
                  <TableCell colSpan={16}>
                    Total conferido ({toFiniteNumber(billingRows.length)} linha(s) de diária)
                  </TableCell>
                  <TableCell className="text-right">{formatCurrency(billingTotals.lodging)}</TableCell>
                  <TableCell className="text-right">{formatCurrency(billingTotals.cleaning)}</TableCell>
                  <TableCell className="text-right">{formatCurrency(billingTotals.total)}</TableCell>
                  <TableCell className="text-right">{totalLabel}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </div>
      )}
    </Card>
  );
}