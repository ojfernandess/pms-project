import { useQuery } from "@tanstack/react-query";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { getSelectedEstablishmentId } from "@/lib/establishmentUtils";
import {
  formatBankAccountLabel,
  listBankAccountsForEstablishment,
} from "@/services/financial/sharedBankAccountService";

type Props = {
  value: string;
  onValueChange: (value: string) => void;
  establishmentId?: string | null;
  allowEmpty?: boolean;
  emptyLabel?: string;
  label?: string;
  className?: string;
};

export function EstablishmentBankAccountSelect({
  value,
  onValueChange,
  establishmentId: establishmentIdProp,
  allowEmpty = true,
  emptyLabel = "Sem conta (opcional)",
  label = "Conta bancária de destino",
  className,
}: Props) {
  const { selectedEstablishment } = useEstablishment();
  const establishmentId =
    establishmentIdProp || selectedEstablishment?.id || getSelectedEstablishmentId();

  const { data: accounts = [], isLoading } = useQuery({
    queryKey: ["establishment_bank_accounts", establishmentId],
    queryFn: async () => {
      if (!establishmentId) return [];
      const res = await listBankAccountsForEstablishment(establishmentId);
      if (!res.success) throw new Error(res.error);
      return res.data || [];
    },
    enabled: !!establishmentId,
  });

  return (
    <div className={className}>
      <Label>{label}</Label>
      <Select value={value} onValueChange={onValueChange} disabled={isLoading || !accounts.length}>
        <SelectTrigger>
          <SelectValue placeholder={isLoading ? "Carregando contas…" : "Selecione a conta"} />
        </SelectTrigger>
        <SelectContent>
          {allowEmpty && (
            <SelectItem value="_none">{emptyLabel}</SelectItem>
          )}
          {accounts.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {formatBankAccountLabel(a)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!isLoading && accounts.length === 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          Cadastre uma conta em Conciliação bancária ou habilite compartilhamento com outros hotéis.
        </p>
      )}
    </div>
  );
}

export function resolveBankAccountIdForSettlement(selectValue: string): string | undefined {
  return selectValue && selectValue !== "_none" ? selectValue : undefined;
}