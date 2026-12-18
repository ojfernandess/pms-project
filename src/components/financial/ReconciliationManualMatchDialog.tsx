import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, Link2 } from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { formatCurrency } from "@/lib/financialUtils";
import type { BankReconciliation } from "@/services/financial/bankReconciliationService";
import { listSettlementsForManualReconciliation } from "@/services/financial/reconciliationMatchService";

type Props = {
  transaction: BankReconciliation | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMatch: (settlementId: string) => void;
  isMatching: boolean;
};

export function ReconciliationManualMatchDialog({
  transaction,
  open,
  onOpenChange,
  onMatch,
  isMatching,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data: candidates = [], isLoading, error } = useQuery({
    queryKey: ["reconciliation_settlement_candidates", transaction?.id],
    queryFn: async () => {
      if (!transaction?.id) return [];
      const res = await listSettlementsForManualReconciliation(transaction.id);
      if (!res.success) throw new Error(res.error);
      return res.data || [];
    },
    enabled: open && !!transaction?.id,
  });

  const handleConfirm = () => {
    if (selectedId) onMatch(selectedId);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setSelectedId(null);
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="h-5 w-5" />
            Conciliar com quitação financeira
          </DialogTitle>
          <DialogDescription>
            {transaction && (
              <>
                Extrato: {formatCurrency(transaction.amount)} em{" "}
                {format(new Date(transaction.transaction_date + "T12:00:00"), "dd/MM/yyyy", { locale: ptBR })}
                {transaction.description ? ` — ${transaction.description}` : ""}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {isLoading && (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )}

        {error && (
          <p className="text-sm text-destructive">{(error as Error).message}</p>
        )}

        {!isLoading && !error && candidates.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Nenhuma quitação disponível nesta conta (registre recebimentos AR/AP informando a conta bancária).
          </p>
        )}

        {candidates.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                <TableHead>Data</TableHead>
                <TableHead>Hotel</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>Relevância</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {candidates.map((c) => (
                <TableRow
                  key={c.id}
                  className={selectedId === c.id ? "bg-muted/50" : "cursor-pointer"}
                  onClick={() => setSelectedId(c.id)}
                >
                  <TableCell>
                    <input
                      type="radio"
                      name="settlement"
                      checked={selectedId === c.id}
                      onChange={() => setSelectedId(c.id)}
                    />
                  </TableCell>
                  <TableCell>
                    {format(new Date(c.effective_date + "T12:00:00"), "dd/MM/yy", { locale: ptBR })}
                  </TableCell>
                  <TableCell className="text-sm">{c.establishment_name}</TableCell>
                  <TableCell className="max-w-[200px] truncate text-sm">
                    {c.receivable_description || c.reference || (c.direction === "receipt" ? "Recebimento" : "Pagamento")}
                  </TableCell>
                  <TableCell className="text-right font-medium">{formatCurrency(c.amount)}</TableCell>
                  <TableCell>
                    {c.score >= 35 ? (
                      <Badge className="bg-green-100 text-green-800">Alta</Badge>
                    ) : (
                      <Badge variant="outline">Outros</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <p className="text-xs text-muted-foreground">
          Valor ou data muito diferentes marcam a linha como <strong>divergente</strong>, mantendo o vínculo para auditoria.
        </p>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" onClick={handleConfirm} disabled={!selectedId || isMatching}>
            {isMatching && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Vincular quitação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}