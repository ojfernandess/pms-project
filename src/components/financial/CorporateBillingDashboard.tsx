import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, FileSpreadsheet, Building2 } from "lucide-react";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { useCurrentEmployeeRole } from "@/hooks/useEmployees";
import { canBilledBilling } from "@/lib/billing/billedPermissions";
import { formatCurrency, exportToCSV } from "@/lib/financialUtils";
import { fetchCorporateBillingDashboard } from "@/services/financial/corporateBillingDashboardService";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { format, subDays } from "date-fns";

export function CorporateBillingDashboard() {
  const { selectedEstablishment } = useEstablishment();
  const { role, customPermissions } = useCurrentEmployeeRole();
  const establishmentId = selectedEstablishment?.id;
  const canView = canBilledBilling(role, "read", customPermissions);

  const [dateFrom, setDateFrom] = useState(() =>
    format(subDays(new Date(), 90), "yyyy-MM-dd"),
  );
  const [dateTo, setDateTo] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [applied, setApplied] = useState({ from: dateFrom, to: dateTo });

  const dashboardQuery = useQuery({
    queryKey: ["corporate-billing-dashboard", establishmentId, applied.from, applied.to],
    queryFn: async () => {
      const result = await fetchCorporateBillingDashboard(
        establishmentId!,
        applied.from,
        applied.to,
      );
      if (!result.success || !result.data) throw new Error(result.error || "Erro");
      return result.data;
    },
    enabled: !!establishmentId && canView,
  });

  const chartData = useMemo(
    () =>
      (dashboardQuery.data?.by_month ?? []).map((m) => ({
        name: m.month,
        Faturado: m.invoiced,
        Recebido: m.received,
      })),
    [dashboardQuery.data?.by_month],
  );

  const exportCompanies = () => {
    const rows = dashboardQuery.data?.by_company ?? [];
    exportToCSV(
      rows.map((r) => ({
        Empresa: r.company_name,
        Titulos: r.invoice_count,
        Faturado: r.total_billed,
        Recebido: r.total_received,
        Pendente: r.total_pending,
        Vencido: r.total_overdue,
      })),
      `faturamento_corporativo_${applied.from}_${applied.to}`,
    );
  };

  if (!canView) {
    return (
      <Card className="p-8 text-center text-muted-foreground">
        Sem permissão para consultar o faturamento corporativo (Reserva Faturada).
      </Card>
    );
  }

  if (!establishmentId) {
    return (
      <Card className="p-8 text-center text-muted-foreground">
        Selecione um estabelecimento.
      </Card>
    );
  }

  const d = dashboardQuery.data;

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap gap-4 items-end">
          <div>
            <Label>De</Label>
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div>
            <Label>Até</Label>
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
          <Button
            onClick={() => setApplied({ from: dateFrom, to: dateTo })}
            disabled={dashboardQuery.isFetching}
          >
            {dashboardQuery.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : "Atualizar"}
          </Button>
          {d?.by_company?.length ? (
            <Button variant="outline" onClick={exportCompanies}>
              <FileSpreadsheet className="h-4 w-4 mr-2" />
              Exportar empresas
            </Button>
          ) : null}
        </div>
      </Card>

      {dashboardQuery.isError ? (
        <Card className="p-6 text-sm text-destructive">
          {(dashboardQuery.error as Error)?.message ||
            "Não foi possível carregar o faturamento corporativo."}
        </Card>
      ) : dashboardQuery.isLoading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-10 w-10 animate-spin text-muted-foreground" />
        </div>
      ) : d ? (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Faturado no período" value={formatCurrency(d.total_invoiced_period)} />
            <KpiCard
              label="Recebido (quitações)"
              value={formatCurrency(d.total_received_settlements_period)}
            />
            <KpiCard label="Pendente (atual)" value={formatCurrency(d.total_pending)} />
            <KpiCard label="Vencido" value={formatCurrency(d.total_overdue)} accent="text-red-600" />
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <KpiCard label="Títulos em aberto" value={String(d.open_title_count)} />
            <KpiCard label="Parcialmente recebidos" value={String(d.partial_count)} />
            <KpiCard
              label="Reservas faturadas (checkout)"
              value={String(d.reservations_billed_checkout_period)}
            />
            <KpiCard
              label="Faturas consolidadas"
              value={String(d.consolidated_invoices_period)}
            />
            <KpiCard label="Empresas com saldo" value={String(d.companies_with_balance)} />
            <KpiCard label="Títulos emitidos no período" value={String(d.titles_issued_period)} />
          </div>

          {chartData.length > 0 && (
            <Card className="p-4">
              <h3 className="font-semibold mb-4">Faturamento vs recebido por mês</h3>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis tickFormatter={(v) => `R$${v}`} />
                  <Tooltip formatter={(v: number) => formatCurrency(v)} />
                  <Legend />
                  <Bar dataKey="Faturado" fill="#6366f1" />
                  <Bar dataKey="Recebido" fill="#10b981" />
                </BarChart>
              </ResponsiveContainer>
            </Card>
          )}

          <Card className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <Building2 className="h-5 w-5" />
              <h3 className="font-semibold">Ranking por empresa</h3>
            </div>
            {d.by_company.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhum título corporativo no período.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Empresa</TableHead>
                    <TableHead className="text-right">Títulos</TableHead>
                    <TableHead className="text-right">Faturado</TableHead>
                    <TableHead className="text-right">Recebido</TableHead>
                    <TableHead className="text-right">Pendente</TableHead>
                    <TableHead className="text-right">Vencido</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.by_company.map((row) => (
                    <TableRow key={row.crm_company_id || row.company_name}>
                      <TableCell className="font-medium">{row.company_name}</TableCell>
                      <TableCell className="text-right">{row.invoice_count}</TableCell>
                      <TableCell className="text-right">{formatCurrency(row.total_billed)}</TableCell>
                      <TableCell className="text-right">{formatCurrency(row.total_received)}</TableCell>
                      <TableCell className="text-right">{formatCurrency(row.total_pending)}</TableCell>
                      <TableCell className="text-right text-red-600">
                        {formatCurrency(row.total_overdue)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </>
      ) : (
        <Card className="p-6 text-sm text-muted-foreground text-center">
          Nenhum dado retornado. Verifique o período ou se há reservas faturadas com empresa vinculada.
        </Card>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <Card className="p-4">
      <p className="text-xs uppercase text-muted-foreground">{label}</p>
      <p className={`text-2xl font-bold mt-1 ${accent || ""}`}>{value}</p>
    </Card>
  );
}