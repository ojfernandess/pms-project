import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { CrmFeatureGate } from "@/components/crm/CrmFeatureGate";
import { CrmCompanyBillingSheet } from "@/components/crm/CrmCompanyBillingSheet";
import {
  CrmCompanyFormFields,
  emptyCrmCompanyFormState,
} from "@/components/crm/CrmCompanyFormFields";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { listCrmB2bCompanies, upsertCrmB2bCompany } from "@/lib/crm/crmAdvanced";
import { buildCommercialTermsPayload, parseCommercialTerms, resolvePaymentTermDays } from "@/lib/billing/crmCompanyCommercialTerms";
import { toast } from "sonner";
import { Building2, Plus } from "lucide-react";

const CrmCompanies = () => {
  const { establishmentId } = useParams<{ establishmentId?: string }>();
  const { selectedEstablishment } = useEstablishment();
  const companyId = selectedEstablishment?.company_id;
  const base = `/${establishmentId || selectedEstablishment?.numeric_id}`;
  const queryClient = useQueryClient();

  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyCrmCompanyFormState);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const { data: companies = [], isLoading } = useQuery({
    queryKey: ["crm-b2b", companyId, q],
    queryFn: () => listCrmB2bCompanies(companyId!, q || undefined),
    enabled: !!companyId,
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const commercialTerms = buildCommercialTermsPayload({
        paymentTermPreset: form.paymentTermPreset,
        paymentTermDaysCustom: Number(form.paymentTermDaysCustom),
        creditLimit: form.creditLimit ? Number(form.creditLimit) : undefined,
        billingEmail: form.billingEmail,
        financialContactName: form.financialContactName,
        stateRegistration: form.stateRegistration,
        city: form.city,
        state: form.state,
        postalCode: form.postalCode,
      });
      return upsertCrmB2bCompany({
        companyId: companyId!,
        legalName: form.legalName.trim(),
        tradeName: form.tradeName || undefined,
        documentNumber: form.documentNumber || undefined,
        partnerType: form.partnerType,
        email: form.email || undefined,
        phone: form.phone || undefined,
        address: form.address || undefined,
        commercialOwner: form.commercialOwner || undefined,
        notes: form.notes || undefined,
        commercialTerms,
        isActive: form.isActive,
      });
    },
    onSuccess: () => {
      toast.success("Empresa cadastrada");
      setOpen(false);
      setForm(emptyCrmCompanyFormState());
      queryClient.invalidateQueries({ queryKey: ["crm-b2b", companyId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openDetail = (id: string) => {
    setDetailId(id);
    setDetailOpen(true);
  };

  return (
    <CrmFeatureGate>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-foreground">Empresas para faturamento</h1>
            <p className="text-muted-foreground">
              Parceiros B2B com condições de pagamento e vínculo ao cliente financeiro do estabelecimento
            </p>
          </div>
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={`${base}/crm`}>CRM</Link>
            </Button>
            <Button
              onClick={() => {
                setForm(emptyCrmCompanyFormState());
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4 mr-2" />
              Nova empresa
            </Button>
          </div>
        </div>

        <div className="flex gap-2 max-w-md">
          <Input
            placeholder="Buscar razão social, fantasia ou CNPJ…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <Card className="p-4">
          <div className="flex items-center gap-2 mb-4 text-muted-foreground">
            <Building2 className="h-4 w-4" />
            <span className="text-sm font-medium">{companies.length} empresas</span>
          </div>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : companies.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma empresa cadastrada.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Empresa</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Documento</TableHead>
                  <TableHead>Prazo</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {companies.map((c) => {
                  const terms = parseCommercialTerms(c.commercial_terms);
                  const days = resolvePaymentTermDays(terms);
                  return (
                    <TableRow
                      key={c.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => openDetail(c.id)}
                    >
                      <TableCell>
                        <div className="font-medium">{c.trade_name || c.legal_name}</div>
                        {c.trade_name ? (
                          <div className="text-xs text-muted-foreground">{c.legal_name}</div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{c.partner_type}</Badge>
                      </TableCell>
                      <TableCell className="text-sm">{c.document_number || "—"}</TableCell>
                      <TableCell className="text-sm">
                        {days === 0 ? "À vista" : `${days} dias`}
                      </TableCell>
                      <TableCell>
                        {c.is_active === false ? (
                          <Badge variant="outline">Inativa</Badge>
                        ) : (
                          <Badge className="bg-emerald-600 hover:bg-emerald-600">Ativa</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>

        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Nova empresa / parceiro</DialogTitle>
            </DialogHeader>
            <CrmCompanyFormFields value={form} onChange={(p) => setForm((s) => ({ ...s, ...p }))} />
            <Button
              className="w-full"
              disabled={!form.legalName.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              Salvar
            </Button>
          </DialogContent>
        </Dialog>

        <CrmCompanyBillingSheet
          crmCompanyId={detailId}
          open={detailOpen}
          onOpenChange={setDetailOpen}
          tenantCompanyId={companyId}
        />
      </div>
    </CrmFeatureGate>
  );
};

export default CrmCompanies;