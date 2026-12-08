import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Loader2, FileStack } from "lucide-react";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/financialUtils";
import { formatDate } from "@/lib/reservationUtils";
import { listCrmB2bCompanies } from "@/lib/crm/crmAdvanced";
import {
  createConsolidatedBilledInvoice,
  listCompanyReceivablesForConsolidation,
  type ConsolidatableReceivable,
} from "@/services/financial/consolidatedBillingService";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  establishmentId: string;
  tenantCompanyId: string | undefined;
  defaultCrmCompanyId?: string;
  onSuccess?: () => void;
};

export function ConsolidatedBilledInvoiceDialog({
  open,
  onOpenChange,
  establishmentId,
  tenantCompanyId,
  defaultCrmCompanyId,
  onSuccess,
}: Props) {
  const queryClient = useQueryClient();
  const [crmCompanyId, setCrmCompanyId] = useState(defaultCrmCompanyId || "");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open && defaultCrmCompanyId) setCrmCompanyId(defaultCrmCompanyId);
  }, [open, defaultCrmCompanyId]);

  const companiesQuery = useQuery({
    queryKey: ["crm-b2b-companies-consolidate", tenantCompanyId],
    queryFn: () => listCrmB2bCompanies(tenantCompanyId!),
    enabled: open && !!tenantCompanyId,
  });

  const linesQuery = useQuery({
    queryKey: ["consolidatable-receivables", establishmentId, crmCompanyId],
    queryFn: () => listCompanyReceivablesForConsolidation(establishmentId, crmCompanyId),
    enabled: open && !!establishmentId && !!crmCompanyId,
  });

  const lines = linesQuery.data?.data ?? [];

  const selectedTotal = useMemo(() => {
    const map = new Map(lines.map((l) => [l.receivable_id, l]));
    return selectedIds.reduce((sum, id) => sum + (map.get(id)?.open_balance ?? 0), 0);
  }, [lines, selectedIds]);

  const toggleLine = (id: string, checked: boolean) => {
    setSelectedIds((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  };

  const handleSubmit = async () => {
    if (!crmCompanyId || selectedIds.length === 0) {
      toast.error("Selecione a empresa e ao menos uma reserva.");
      return;
    }
    setSubmitting(true);
    const result = await createConsolidatedBilledInvoice({
      establishmentId,
      crmCompanyId,
      receivableIds: selectedIds,
      issueDate,
      dueDate: dueDate || undefined,
      notes,
    });
    setSubmitting(false);
    if (!result.success || !result.data) {
      toast.error(result.error || "Não foi possível gerar a fatura consolidada.");
      return;
    }
    toast.success(`Fatura ${result.data.document_number} gerada (${formatCurrency(result.data.total_amount)}).`);
    queryClient.invalidateQueries({ queryKey: ["accounts-receivable"] });
    queryClient.invalidateQueries({ queryKey: ["accounts-receivable-summary"] });
    setSelectedIds([]);
    onOpenChange(false);
    onSuccess?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileStack className="h-5 w-5" />
            Fatura consolidada (empresa)
          </DialogTitle>
          <DialogDescription>
            Agrupa títulos de reservas faturadas em um único contas a receber. Recebimentos parciais
            ilimitados registram-se no título consolidado.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Empresa</Label>
              <Select value={crmCompanyId} onValueChange={(v) => { setCrmCompanyId(v); setSelectedIds([]); }}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione a empresa" />
                </SelectTrigger>
                <SelectContent>
                  {(companiesQuery.data ?? [])
                    .filter((c) => c.is_active !== false)
                    .map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.trade_name || c.legal_name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Emissão</Label>
              <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </div>
            <div>
              <Label>Vencimento</Label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                placeholder="Padrão: emissão + 30 dias"
              />
            </div>
          </div>

          {linesQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : !crmCompanyId ? (
            <p className="text-sm text-muted-foreground">Escolha uma empresa para ver reservas elegíveis.</p>
          ) : lines.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhum título de empresa disponível (checkout faturado sem consolidação prévia).
            </p>
          ) : (
            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10" />
                    <TableHead>Reserva</TableHead>
                    <TableHead>Hóspede</TableHead>
                    <TableHead>Período</TableHead>
                    <TableHead className="text-right">Saldo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((line: ConsolidatableReceivable) => (
                    <TableRow key={line.receivable_id}>
                      <TableCell>
                        <Checkbox
                          checked={selectedIds.includes(line.receivable_id)}
                          onCheckedChange={(c) => toggleLine(line.receivable_id, Boolean(c))}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{line.reservation_code}</TableCell>
                      <TableCell>{line.guest_name || "—"}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(line.checkin_date)} → {formatDate(line.checkout_date)}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatCurrency(line.open_balance)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          <div>
            <Label>Observações</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>

          {selectedIds.length > 0 && (
            <p className="text-sm font-medium">
              Total selecionado: {formatCurrency(selectedTotal)} ({selectedIds.length} reserva
              {selectedIds.length > 1 ? "s" : ""})
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={submitting || selectedIds.length === 0}
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Gerar fatura consolidada"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}