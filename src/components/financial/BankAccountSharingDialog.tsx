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
import { useAccessibleEstablishments } from "@/hooks/useAccessibleEstablishments";
import {
  getBankAccountSharing,
  saveBankAccountSharing,
  type BankSharingScope,
} from "@/services/financial/sharedBankAccountService";

type Props = {
  bankAccountId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function BankAccountSharingDialog({ bankAccountId, open, onOpenChange }: Props) {
  const queryClient = useQueryClient();
  const { selectedEstablishment } = useEstablishment();
  const { establishments } = useAccessibleEstablishments();

  const [sharingScope, setSharingScope] = useState<BankSharingScope>("exclusive");
  const [sharedEstablishmentIds, setSharedEstablishmentIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const { data: config, isLoading, error } = useQuery({
    queryKey: ["bank_account_sharing", bankAccountId],
    queryFn: async () => {
      if (!bankAccountId) return null;
      const res = await getBankAccountSharing(bankAccountId);
      if (!res.success || !res.data) throw new Error(res.error || "Falha ao carregar");
      return res.data;
    },
    enabled: open && !!bankAccountId,
  });

  const companyEstablishments = useMemo(
    () =>
      establishments.filter(
        (e) => config?.company_id && e.company_id === config.company_id,
      ),
    [establishments, config?.company_id],
  );

  useEffect(() => {
    if (!config) return;
    setSharingScope(config.sharing_scope);
    setSharedEstablishmentIds(config.establishment_ids || []);
  }, [config]);

  const handleSave = async () => {
    if (!bankAccountId) return;
    setSaving(true);
    try {
      const res = await saveBankAccountSharing(
        bankAccountId,
        sharingScope,
        sharingScope === "selected" ? sharedEstablishmentIds : undefined,
      );
      if (!res.success) throw new Error(res.error);
      toast.success("Compartilhamento atualizado");
      queryClient.invalidateQueries({ queryKey: ["bank_accounts"] });
      queryClient.invalidateQueries({ queryKey: ["establishment_bank_accounts"] });
      queryClient.invalidateQueries({ queryKey: ["bank_account_sharing", bankAccountId] });
      onOpenChange(false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Compartilhamento da conta</DialogTitle>
          <DialogDescription>
            {config
              ? `${config.bank_name} — Cc ${config.account_number}`
              : "Defina quais estabelecimentos podem usar esta conta nos recebimentos."}
          </DialogDescription>
        </DialogHeader>

        {isLoading && (
          <div className="flex justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        )}

        {error && (
          <p className="text-sm text-destructive">
            {(error as Error).message}. Aplique a migração{" "}
            <code className="text-xs">20261218160000_bank_sharing_edit_reconcile_transfers.sql</code>.
          </p>
        )}

        {config && !isLoading && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Uso da conta</Label>
              <Select value={sharingScope} onValueChange={(v) => setSharingScope(v as BankSharingScope)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="exclusive">Exclusiva do estabelecimento cadastro</SelectItem>
                  <SelectItem value="selected">Compartilhada — hotéis selecionados</SelectItem>
                  <SelectItem value="company">Compartilhada — todos os hotéis da empresa</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Alterações não mudam o histórico de recebimentos já registrados.
              </p>
            </div>

            {sharingScope === "selected" && (
              <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border p-3">
                {companyEstablishments.map((est) => (
                  <label key={est.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={sharedEstablishmentIds.includes(est.id)}
                      onCheckedChange={(checked) => {
                        setSharedEstablishmentIds((prev) =>
                          checked ? [...prev, est.id] : prev.filter((id) => id !== est.id),
                        );
                      }}
                    />
                    {est.name}
                    {est.id === selectedEstablishment?.id && (
                      <span className="text-xs text-muted-foreground">(atual)</span>
                    )}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" onClick={handleSave} disabled={!config || saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}