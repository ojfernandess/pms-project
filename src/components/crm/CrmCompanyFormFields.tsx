import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PAYMENT_TERM_PRESETS } from "@/lib/billing/crmCompanyCommercialTerms";

export const CRM_PARTNER_TYPES = [
  { value: "corporate", label: "Corporativo" },
  { value: "agency", label: "Agência" },
  { value: "operator", label: "Operadora" },
  { value: "partner", label: "Parceiro" },
  { value: "event", label: "Eventos" },
] as const;

export type CrmCompanyFormState = {
  legalName: string;
  tradeName: string;
  documentNumber: string;
  partnerType: string;
  email: string;
  phone: string;
  address: string;
  commercialOwner: string;
  financialContactName: string;
  billingEmail: string;
  stateRegistration: string;
  city: string;
  state: string;
  postalCode: string;
  paymentTermPreset: string;
  paymentTermDaysCustom: string;
  creditLimit: string;
  notes: string;
  isActive: boolean;
};

export const emptyCrmCompanyFormState = (): CrmCompanyFormState => ({
  legalName: "",
  tradeName: "",
  documentNumber: "",
  partnerType: "corporate",
  email: "",
  phone: "",
  address: "",
  commercialOwner: "",
  financialContactName: "",
  billingEmail: "",
  stateRegistration: "",
  city: "",
  state: "",
  postalCode: "",
  paymentTermPreset: "net_30",
  paymentTermDaysCustom: "30",
  creditLimit: "",
  notes: "",
  isActive: true,
});

type Props = {
  value: CrmCompanyFormState;
  onChange: (patch: Partial<CrmCompanyFormState>) => void;
  idPrefix?: string;
};

export function CrmCompanyFormFields({ value, onChange, idPrefix = "crm-co" }: Props) {
  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor={`${idPrefix}-legal`}>Razão social</Label>
        <Input
          id={`${idPrefix}-legal`}
          value={value.legalName}
          onChange={(e) => onChange({ legalName: e.target.value })}
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label htmlFor={`${idPrefix}-trade`}>Nome fantasia</Label>
          <Input
            id={`${idPrefix}-trade`}
            value={value.tradeName}
            onChange={(e) => onChange({ tradeName: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-doc`}>CNPJ / CPF</Label>
          <Input
            id={`${idPrefix}-doc`}
            value={value.documentNumber}
            onChange={(e) => onChange({ documentNumber: e.target.value })}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label>Tipo de parceiro</Label>
          <Select value={value.partnerType} onValueChange={(v) => onChange({ partnerType: v })}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CRM_PARTNER_TYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-ie`}>Inscrição estadual</Label>
          <Input
            id={`${idPrefix}-ie`}
            value={value.stateRegistration}
            onChange={(e) => onChange({ stateRegistration: e.target.value })}
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-addr`}>Endereço</Label>
        <Input
          id={`${idPrefix}-addr`}
          value={value.address}
          onChange={(e) => onChange({ address: e.target.value })}
        />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <Label htmlFor={`${idPrefix}-city`}>Cidade</Label>
          <Input id={`${idPrefix}-city`} value={value.city} onChange={(e) => onChange({ city: e.target.value })} />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-uf`}>UF</Label>
          <Input id={`${idPrefix}-uf`} value={value.state} onChange={(e) => onChange({ state: e.target.value })} />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-cep`}>CEP</Label>
          <Input
            id={`${idPrefix}-cep`}
            value={value.postalCode}
            onChange={(e) => onChange({ postalCode: e.target.value })}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label htmlFor={`${idPrefix}-email`}>E-mail geral</Label>
          <Input id={`${idPrefix}-email`} value={value.email} onChange={(e) => onChange({ email: e.target.value })} />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-phone`}>Telefone</Label>
          <Input id={`${idPrefix}-phone`} value={value.phone} onChange={(e) => onChange({ phone: e.target.value })} />
        </div>
      </div>
      <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-3">
        <p className="text-sm font-medium text-slate-800">Faturamento (Reserva Faturada)</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor={`${idPrefix}-fin-contact`}>Contato financeiro</Label>
            <Input
              id={`${idPrefix}-fin-contact`}
              value={value.financialContactName}
              onChange={(e) => onChange({ financialContactName: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-bill-email`}>E-mail de cobrança</Label>
            <Input
              id={`${idPrefix}-bill-email`}
              type="email"
              value={value.billingEmail}
              onChange={(e) => onChange({ billingEmail: e.target.value })}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label>Condição de pagamento</Label>
            <Select
              value={value.paymentTermPreset}
              onValueChange={(v) => onChange({ paymentTermPreset: v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_TERM_PRESETS.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {value.paymentTermPreset === "custom" ? (
            <div>
              <Label htmlFor={`${idPrefix}-days`}>Prazo (dias)</Label>
              <Input
                id={`${idPrefix}-days`}
                type="number"
                min={0}
                value={value.paymentTermDaysCustom}
                onChange={(e) => onChange({ paymentTermDaysCustom: e.target.value })}
              />
            </div>
          ) : (
            <div>
              <Label htmlFor={`${idPrefix}-credit`}>Limite de crédito (R$)</Label>
              <Input
                id={`${idPrefix}-credit`}
                type="number"
                min={0}
                step="0.01"
                value={value.creditLimit}
                onChange={(e) => onChange({ creditLimit: e.target.value })}
              />
            </div>
          )}
        </div>
        {value.paymentTermPreset === "custom" ? (
          <div>
            <Label htmlFor={`${idPrefix}-credit2`}>Limite de crédito (R$)</Label>
            <Input
              id={`${idPrefix}-credit2`}
              type="number"
              min={0}
              step="0.01"
              value={value.creditLimit}
              onChange={(e) => onChange({ creditLimit: e.target.value })}
            />
          </div>
        ) : null}
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-owner`}>Responsável comercial</Label>
        <Input
          id={`${idPrefix}-owner`}
          value={value.commercialOwner}
          onChange={(e) => onChange({ commercialOwner: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-notes`}>Observações</Label>
        <Textarea
          id={`${idPrefix}-notes`}
          rows={3}
          value={value.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
        />
      </div>
      <div className="flex items-center justify-between rounded-md border p-3">
        <div>
          <p className="text-sm font-medium">Empresa ativa</p>
          <p className="text-xs text-muted-foreground">Inativa não aparece para novos faturamentos</p>
        </div>
        <Switch checked={value.isActive} onCheckedChange={(isActive) => onChange({ isActive })} />
      </div>
    </div>
  );
}