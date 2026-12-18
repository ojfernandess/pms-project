import { useMemo, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { getSelectedEstablishmentId } from "@/lib/establishmentUtils";
import { useAccessibleEstablishments } from "@/hooks/useAccessibleEstablishments";
import {
  formatBankAccountLabel,
  listBankAccountsForEstablishment,
  registerBankAccountTransfer,
  type EstablishmentBankAccount,
} from "@/services/financial/sharedBankAccountService";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultFromAccountId?: string;
};

async function loadAllAccessibleAccounts(establishmentIds: string[]): Promise<EstablishmentBankAccount[]> {
  const byId = new Map<string, EstablishmentBankAccount>();
  for (const id of establishmentIds) {
    const res = await listBankAccountsForEstablishment(id);
    if (res.success && res.data) {
      for (const row of res.data) byId.set(row.id, row);
    }
  }
  return [...byId.values()];
}

export function BankAccountTransferDialog({ open, onOpenChange, defaultFromAccountId }: Props) {
  const queryClient = useQueryClient();
  const { selectedEstablishment } = useEstablishment();
  const establishmentId = selectedEstablishment?.id || getSelectedEstablishmentId();
  const { establishments } = useAccessibleEstablishments();

  const establishmentIds = useMemo(() => establishments.map((e) => e.id), [establishments]);

  const [fromId, setFromId] = useState(defaultFromAccountId || "");
  const [toId, setToId] = useState("");
  const [amount, setAmount] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [allowIntercompany, setAllowIntercompany] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const { data: accounts = [], isLoading } = useQuery({
    queryKey: ["transfer_bank_accounts", establishmentIds],
    queryFn: () => loadAllAccessibleAccounts(establishmentIds),
    enabled: open && establishmentIds.length > 0,
  });

  const fromAccount = accounts.find((a) => a.id === fromId);
  const toAccount = accounts.find((a) => a.id === toId);
  const needsIntercompany =
    fromAccount && toAccount && fromAccount.company_id !== toAccount.company_id;

  const handleSubmit = async () => {
    const value = parseFloat(amount);
    if (!fromId || !toId || Number.isNaN(value) || value <= 0) {
      toast.error("Preencha contas e valor válido");
      return;
    }
    if (needsIntercompany && !allowIntercompany) {
      toast.error("Marque a confirmação intercompany (empresas/CNPJ diferentes)");
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerBankAccountTransfer({
        fromBankAccountId: fromId,
        toBankAccountId: toId,
        amount: value,
        effectiveDate,
        establishmentId: establishmentId || undefined,
        reference: reference || undefined,
        notes: notes || undefined,
        allowIntercompany: needsIntercompany ? allowIntercompany : false,
      });
      if (!res.success) throw new Error(res.error);
      toast.success("Transferência registrada");
      queryClient.invalidateQueries({ queryKey: ["bank_account_statement"] });
      queryClient.invalidateQueries({ queryKey: ["bank_accounts"] });
      onOpenChange(false);
      setAmount("");
      setToId("");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Erro na transferência");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Transferência entre contas</DialogTitle>
          <DialogDescription>
            Não contabiliza receita ou despesa operacional — apenas movimenta saldo entre contas.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <Label>Conta de origem</Label>
              <Select value={fromId} onValueChange={setFromId}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {formatBankAccountLabel(a)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Conta de destino</Label>
              <Select value={toId} onValueChange={setToId}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione" />
                </SelectTrigger>
                <SelectContent>
                  {accounts
                    .filter((a) => a.id !== fromId)
                    .map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {formatBankAccountLabel(a)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Valor</Label>
                <Input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div>
                <Label>Data</Label>
                <Input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
              </div>
            </div>
            <div>
              <Label>Referência</Label>
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Opcional" />
            </div>

            {needsIntercompany && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
                <p className="font-medium text-amber-900">Operação intercompany</p>
                <p className="mt-1 text-amber-800 text-xs">
                  As contas pertencem a empresas (CNPJ) diferentes. Será registrada uma obrigação intercompany.
                </p>
                <label className="mt-2 flex items-center gap-2">
                  <Checkbox checked={allowIntercompany} onCheckedChange={(c) => setAllowIntercompany(!!c)} />
                  Confirmo o registro intercompany
                </label>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={submitting || isLoading}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Transferir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}