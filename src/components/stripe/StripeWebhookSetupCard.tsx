import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Check, Copy, Info } from "lucide-react";
import { toast } from "sonner";
import {
  STRIPE_WEBHOOK_EVENT_TYPES,
  stripeWebhookEndpointUrl,
} from "@/lib/stripeWebhook";

type StripeWebhookSetupCardProps = {
  /** Quando true, orienta a colar o whsec_ deste estabelecimento (conta Stripe própria). */
  establishmentMode?: boolean;
};

export function StripeWebhookSetupCard({ establishmentMode = false }: StripeWebhookSetupCardProps) {
  const webhookUrl = stripeWebhookEndpointUrl();
  const [copied, setCopied] = useState(false);

  const copyUrl = async () => {
    if (!webhookUrl) {
      toast.error("URL da API não configurada (VITE_PMS_API_URL)");
      return;
    }
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopied(true);
      toast.success("URL do webhook copiada");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Não foi possível copiar");
    }
  };

  return (
    <div className="rounded-lg border bg-muted/30 p-4 space-y-4">
      <div className="flex gap-2 items-start">
        <Info className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
        <div className="space-y-2 text-sm">
          <p className="font-medium">Webhook Stripe (obrigatório para confirmar pagamentos)</p>
          <p className="text-muted-foreground leading-relaxed">
            O PMS usa <strong>um único endpoint</strong> para todos os estabelecimentos. Não há conflito:
            cada evento é roteado pelo <code className="text-xs">payment_intent</code> gravado em{" "}
            <code className="text-xs">stripe_payments</code> e pelos metadados{" "}
            <code className="text-xs">establishment_id</code>. Configure o mesmo URL no Dashboard
            Stripe de cada conta (ou na conta global da plataforma).
          </p>
          {establishmentMode ? (
            <p className="text-muted-foreground leading-relaxed">
              Se este hotel usa <strong>chaves próprias</strong> (outra conta Stripe), crie o endpoint
              no Dashboard dessa conta e cole o <code className="text-xs">whsec_</code> abaixo. O
              Super Admin também pode centralizar o secret na configuração global.
            </p>
          ) : (
            <p className="text-muted-foreground leading-relaxed">
              Em instalações com várias contas Stripe, cada estabelecimento pode informar seu{" "}
              <code className="text-xs">whsec_</code>; o servidor tenta validar a assinatura com o
              secret global e, em seguida, com os secrets dos estabelecimentos.
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label>URL do endpoint</Label>
        <div className="flex gap-2">
          <Input
            readOnly
            value={webhookUrl ?? "Configure VITE_PMS_API_URL no ambiente"}
            className="font-mono text-xs"
          />
          <Button type="button" variant="outline" onClick={copyUrl} disabled={!webhookUrl}>
            {copied ? (
              <>
                <Check className="h-4 w-4 mr-2" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 mr-2" />
                Copiar
              </>
            )}
          </Button>
        </div>
      </div>

      <div className="space-y-1">
        <Label className="text-muted-foreground">Eventos a assinar no Stripe</Label>
        <ul className="text-xs text-muted-foreground list-disc list-inside space-y-0.5">
          {STRIPE_WEBHOOK_EVENT_TYPES.map((ev) => (
            <li key={ev}>
              <code>{ev}</code>
            </li>
          ))}
        </ul>
      </div>

      {!webhookUrl && (
        <Alert variant="destructive">
          <AlertDescription>
            Defina a URL da API do PMS para exibir o link correto do webhook em produção.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}