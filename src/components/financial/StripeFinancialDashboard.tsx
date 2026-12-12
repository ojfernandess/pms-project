import { useMemo, useState } from "react";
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
import { Loader2, RefreshCw } from "lucide-react";
import { formatCurrency } from "@/lib/financialUtils";
import { useStripeFinancial } from "@/hooks/useStripeFinancial";
import { useStripe } from "@/hooks/useStripe";
import { Alert, AlertDescription } from "@/components/ui/alert";

function centsToMoney(cents: number): number {
  return cents / 100;
}

function monthBounds(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

export function StripeFinancialDashboard() {
  const defaults = useMemo(() => monthBounds(), []);
  const [startDate, setStartDate] = useState(defaults.start);
  const [endDate, setEndDate] = useState(defaults.end);
  const { isStripeEnabled, establishmentConfig, globalConfig } = useStripe();
  const { summary, isLoading, isError, error, sync, isSyncing } = useStripeFinancial(startDate, endDate);

  if (!globalConfig?.is_enabled) {
    return (
      <Alert>
        <AlertDescription>Ative o Stripe globalmente (Super Admin) para ver o extrato financeiro.</AlertDescription>
      </Alert>
    );
  }

  if (!isStripeEnabled || !establishmentConfig?.is_enabled) {
    return (
      <Alert>
        <AlertDescription>
          Configure e ative o Stripe em Configurações → Integração Stripe para sincronizar bruto, taxas e líquido.
        </AlertDescription>
      </Alert>
    );
  }

  const totals = summary?.totals;
  const balance = summary?.balance;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-4 items-end justify-between">
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1">
            <Label htmlFor="stripe-start">Início</Label>
            <Input
              id="stripe-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-[160px]"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="stripe-end">Fim</Label>
            <Input
              id="stripe-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-[160px]"
            />
          </div>
        </div>
        <Button type="button" variant="outline" onClick={() => sync()} disabled={isSyncing}>
          {isSyncing ? (
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4 mr-2" />
          )}
          Sincronizar com Stripe
        </Button>
      </div>

      {summary?.last_synced_at && (
        <p className="text-xs text-muted-foreground">
          Última sincronização local: {new Date(summary.last_synced_at).toLocaleString("pt-BR")}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-sm text-muted-foreground">Bruto (período)</p>
          <p className="text-2xl font-semibold mt-1">
            {totals ? formatCurrency(centsToMoney(totals.gross_cents)) : "—"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-muted-foreground">Taxas Stripe</p>
          <p className="text-2xl font-semibold mt-1">
            {totals ? formatCurrency(centsToMoney(totals.fee_cents)) : "—"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-muted-foreground">Líquido (período)</p>
          <p className="text-2xl font-semibold mt-1">
            {totals ? formatCurrency(centsToMoney(totals.net_cents)) : "—"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-muted-foreground">Saldo Stripe agora</p>
          <p className="text-lg font-semibold mt-1">
            {balance
              ? `${formatCurrency(centsToMoney(balance.available))} disp. · ${formatCurrency(centsToMoney(balance.pending))} pend.`
              : "—"}
          </p>
        </Card>
      </div>

      {isLoading && (
        <div className="flex items-center gap-2 text-muted-foreground py-8 justify-center">
          <Loader2 className="h-5 w-5 animate-spin" />
          Carregando extrato…
        </div>
      )}

      {isError && (
        <Alert variant="destructive">
          <AlertDescription>{(error as Error)?.message || "Erro ao carregar extrato"}</AlertDescription>
        </Alert>
      )}

      {!isLoading && summary && (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead className="text-right">Bruto</TableHead>
                <TableHead className="text-right">Taxa</TableHead>
                <TableHead className="text-right">Líquido</TableHead>
                <TableHead>Reserva</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.transactions.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    Nenhum movimento no período. Use &quot;Sincronizar com Stripe&quot; após configurar o webhook.
                  </TableCell>
                </TableRow>
              ) : (
                summary.transactions.map((tx) => (
                  <TableRow key={tx.id}>
                    <TableCell className="whitespace-nowrap">
                      {new Date(tx.stripe_created).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell>
                      <span className="text-xs font-mono">{tx.type}</span>
                      {tx.description ? (
                        <p className="text-xs text-muted-foreground truncate max-w-[200px]">{tx.description}</p>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">{formatCurrency(centsToMoney(tx.amount_cents))}</TableCell>
                    <TableCell className="text-right">{formatCurrency(centsToMoney(tx.fee_cents))}</TableCell>
                    <TableCell className="text-right font-medium">
                      {formatCurrency(centsToMoney(tx.net_cents))}
                    </TableCell>
                    <TableCell className="text-xs font-mono">
                      {tx.reservation_id ? tx.reservation_id.slice(0, 8) : "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}