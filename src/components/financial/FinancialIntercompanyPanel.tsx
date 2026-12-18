import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2, CheckCircle2 } from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/financialUtils";
import {
  listIntercompanyEntries,
  settleIntercompanyEntry,
  type IntercompanyEntry,
} from "@/services/financial/intercompanyService";

const statusLabels: Record<IntercompanyEntry["status"], string> = {
  open: "Em aberto",
  settled: "Baixada",
  cancelled: "Cancelada",
};

function queryErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Erro ao carregar obrigações intercompany";
}

export function FinancialIntercompanyPanel() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<"all" | IntercompanyEntry["status"]>("open");
  const [settleTarget, setSettleTarget] = useState<IntercompanyEntry | null>(null);
  const [settleNotes, setSettleNotes] = useState("");
  const [settling, setSettling] = useState(false);

  const { data = [], isLoading, error } = useQuery({
    queryKey: ["financial_intercompany", statusFilter],
    queryFn: async () => {
      const res = await listIntercompanyEntries({
        status: statusFilter,
        limit: 100,
      });
      if (!res.success) throw new Error(res.error);
      return res.data || [];
    },
  });

  const handleSettle = async () => {
    if (!settleTarget) return;
    setSettling(true);
    try {
      const res = await settleIntercompanyEntry(settleTarget.id, settleNotes || undefined);
      if (!res.success) throw new Error(res.error);
      toast.success("Obrigação intercompany baixada");
      setSettleTarget(null);
      setSettleNotes("");
      queryClient.invalidateQueries({ queryKey: ["financial_intercompany"] });
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Erro ao baixar");
    } finally {
      setSettling(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold">Obrigações intercompany</h3>
          <p className="text-sm text-muted-foreground">
            Transferências entre contas de empresas (CNPJ) diferentes — controle de passivo entre filiais.
          </p>
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
          <SelectTrigger className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os status</SelectItem>
            <SelectItem value="open">Em aberto</SelectItem>
            <SelectItem value="settled">Baixadas</SelectItem>
            <SelectItem value="cancelled">Canceladas</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading && (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      )}

      {error && (
        <p className="p-4 text-sm text-muted-foreground">
          {queryErrorMessage(error)}. Se a função ainda não existir no banco, aplique a migração{" "}
          <code className="text-xs">20261218170000_intercompany_ui_manual_reconcile.sql</code>.
        </p>
      )}

      {!isLoading && !error && data.length === 0 && (
        <p className="p-8 text-center text-sm text-muted-foreground">
          Nenhuma obrigação intercompany neste filtro.
        </p>
      )}

      {!isLoading && data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Data</TableHead>
              <TableHead>De → Para (empresa)</TableHead>
              <TableHead>Contas</TableHead>
              <TableHead className="text-right">Valor</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-[100px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  {format(new Date(row.effective_date + "T12:00:00"), "dd/MM/yyyy", { locale: ptBR })}
                </TableCell>
                <TableCell>
                  <div className="text-sm font-medium">
                    {row.from_company_name} → {row.to_company_name}
                  </div>
                  {row.establishment_context_name && (
                    <div className="text-xs text-muted-foreground">Contexto: {row.establishment_context_name}</div>
                  )}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground max-w-[200px]">
                  {row.from_bank_name} ({row.from_account_number}) → {row.to_bank_name} ({row.to_account_number})
                </TableCell>
                <TableCell className="text-right font-medium">{formatCurrency(row.amount)}</TableCell>
                <TableCell>
                  <Badge variant={row.status === "open" ? "secondary" : "outline"}>
                    {statusLabels[row.status]}
                  </Badge>
                </TableCell>
                <TableCell>
                  {row.status === "open" && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setSettleTarget(row)}>
                      Baixar
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={!!settleTarget} onOpenChange={(open) => !open && setSettleTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Baixar obrigação intercompany</DialogTitle>
          </DialogHeader>
          {settleTarget && (
            <div className="space-y-3 text-sm">
              <p>
                <span className="text-muted-foreground">Valor:</span> {formatCurrency(settleTarget.amount)}
              </p>
              <p>
                {settleTarget.from_company_name} → {settleTarget.to_company_name}
              </p>
              <div>
                <Label>Observações da baixa</Label>
                <Textarea
                  value={settleNotes}
                  onChange={(e) => setSettleNotes(e.target.value)}
                  placeholder="Ex.: compensação contábil, acordo entre filiais…"
                  rows={3}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSettleTarget(null)}>
              Cancelar
            </Button>
            <Button type="button" onClick={handleSettle} disabled={settling}>
              {settling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
              Confirmar baixa
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}