import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import { Loader2 } from "lucide-react";
import { formatCurrency } from "@/lib/financialUtils";
import { format } from "date-fns";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { getBankAccountStatement } from "@/services/financial/sharedBankAccountService";
import { supabaseRpcErrorMessage } from "@/lib/supabaseRpcError";

type Props = {
  bankAccountId: string;
};

export function BankAccountStatementPanel({ bankAccountId }: Props) {
  const { selectedEstablishment, establishments } = useEstablishment();
  const companyEstablishments = useMemo(
    () =>
      establishments.filter(
        (e) => e.company_id && e.company_id === selectedEstablishment?.company_id,
      ),
    [establishments, selectedEstablishment?.company_id],
  );

  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().split("T")[0];
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [originFilter, setOriginFilter] = useState<string>("all");

  const { data, isLoading, error } = useQuery({
    queryKey: ["bank_account_statement", bankAccountId, startDate, endDate, originFilter],
    queryFn: async () => {
      const res = await getBankAccountStatement(bankAccountId, {
        startDate,
        endDate,
        originEstablishmentId: originFilter === "all" ? undefined : originFilter,
      });
      if (!res.success || !res.data) throw new Error(res.error || "Extrato indisponível");
      return res.data;
    },
    enabled: !!bankAccountId,
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !data) {
    const detail = error ? supabaseRpcErrorMessage(error) : "Resposta vazia";
    const migrationHint =
      detail.includes("não disponível") ||
      detail.includes("não encontrada") ||
      detail.includes("Resposta inválida");
    return (
      <Card className="p-4 text-sm text-muted-foreground space-y-2">
        <p>
          <span className="font-medium text-foreground">Extrato consolidado indisponível:</span> {detail}
        </p>
        {migrationHint && (
          <p>
            Se a função ainda não existir no Postgres, aplique{" "}
            <code className="text-xs">20261218150000_bank_accounts_shared_establishments.sql</code> e confira se o{" "}
            <strong>backend</strong> (myapi) foi redeployado com as RPCs financeiras em{" "}
            <code className="text-xs">data.service.ts</code>.
          </p>
        )}
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <div>
          <Label>Início</Label>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <Label>Fim</Label>
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <Label>Estabelecimento de origem</Label>
          <Select value={originFilter} onValueChange={setOriginFilter}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos (consolidado)</SelectItem>
              {companyEstablishments.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Card className="p-3">
          <p className="text-xs text-muted-foreground">Saldo inicial</p>
          <p className="text-lg font-semibold">{formatCurrency(data.opening_balance)}</p>
        </Card>
        <Card className="p-3">
          <p className="text-xs text-muted-foreground">Entradas</p>
          <p className="text-lg font-semibold text-emerald-700">{formatCurrency(data.total_inflows)}</p>
        </Card>
        <Card className="p-3">
          <p className="text-xs text-muted-foreground">Saídas</p>
          <p className="text-lg font-semibold text-rose-700">{formatCurrency(data.total_outflows)}</p>
        </Card>
        <Card className="p-3">
          <p className="text-xs text-muted-foreground">Saldo no período</p>
          <p className="text-lg font-semibold">{formatCurrency(data.current_balance)}</p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Data</TableHead>
              <TableHead>Estabelecimento</TableHead>
              <TableHead>Descrição</TableHead>
              <TableHead className="text-right">Valor</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.movements.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                  Nenhuma movimentação registrada no período (apenas recebimentos/pagamentos com conta informada).
                </TableCell>
              </TableRow>
            ) : (
              data.movements.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>{format(new Date(m.effective_date + "T12:00:00"), "dd/MM/yyyy")}</TableCell>
                  <TableCell>{m.establishment_name}</TableCell>
                  <TableCell className="max-w-[240px] truncate">
                    {m.reservation_code
                      ? `Reserva ${m.reservation_code}`
                      : m.description || "—"}
                  </TableCell>
                  <TableCell
                    className={`text-right font-medium ${
                      m.direction === "inflow" ? "text-emerald-700" : "text-rose-700"
                    }`}
                  >
                    {m.direction === "inflow" ? "+" : "−"}
                    {formatCurrency(m.amount)}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}