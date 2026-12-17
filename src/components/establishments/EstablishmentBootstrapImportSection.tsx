import { useCallback, useEffect, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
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
import { toast } from "sonner";
import { FileUp, Loader2 } from "lucide-react";
import {
  type BootstrapAutoCreateSelection,
  type BootstrapCatalogRow,
  previewEstablishmentBootstrap,
} from "@/lib/reservationImportApi";

export type EstablishmentBootstrapImportState = {
  payload: Record<string, unknown>;
  autoCreate: BootstrapAutoCreateSelection;
  reservationCount: number;
};

type Props = {
  companyId: string;
  enabled: boolean;
  value: EstablishmentBootstrapImportState | null;
  onChange: (value: EstablishmentBootstrapImportState | null) => void;
};

const kindLabel: Record<BootstrapCatalogRow["kind"], string> = {
  building: "Prédio",
  category: "Categoria",
  room: "Quarto",
  pricing_plan: "Tarifário",
};

export function EstablishmentBootstrapImportSection({ companyId, enabled, value, onChange }: Props) {
  const [active, setActive] = useState(!!value);
  const [jsonText, setJsonText] = useState("");
  const [catalog, setCatalog] = useState<BootstrapCatalogRow[]>([]);
  const [reservationCount, setReservationCount] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [parsedPayload, setParsedPayload] = useState<Record<string, unknown> | null>(value?.payload ?? null);

  const selectedKey = (row: BootstrapCatalogRow) => `${row.kind}:${row.external_code}`;

  const autoCreate = useMemo((): BootstrapAutoCreateSelection => {
    const buildings: string[] = [];
    const categories: string[] = [];
    const rooms: string[] = [];
    const pricing_plans: string[] = [];
    for (const row of catalog) {
      if (!selected.has(selectedKey(row))) continue;
      if (row.kind === "building") buildings.push(row.external_code);
      if (row.kind === "category") categories.push(row.external_code);
      if (row.kind === "room") rooms.push(row.external_code);
      if (row.kind === "pricing_plan") pricing_plans.push(row.external_code);
    }
    return { buildings, categories, rooms, pricing_plans };
  }, [catalog, selected]);

  useEffect(() => {
    if (!active || !parsedPayload) {
      if (!active) onChange(null);
      return;
    }
    onChange({
      payload: parsedPayload,
      autoCreate,
      reservationCount,
    });
  }, [active, parsedPayload, autoCreate, reservationCount, onChange]);

  const parseAndPreview = useCallback(
    async (text: string) => {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(text);
      } catch {
        toast.error("JSON inválido");
        onChange(null);
        setParsedPayload(null);
        return;
      }
      setLoading(true);
      try {
        const preview = await previewEstablishmentBootstrap({ companyId, payload });
        setParsedPayload(payload);
        setCatalog(preview.catalog);
        setReservationCount(preview.reservation_count);
        const defaults = new Set(
          preview.catalog
            .filter((row) => !row.exists_in_establishment)
            .map((row) => selectedKey(row)),
        );
        setSelected(defaults);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        toast.error(message || "Falha ao ler JSON");
        onChange(null);
      } finally {
        setLoading(false);
      }
    },
    [companyId, onChange],
  );

  const handleFile = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setJsonText(text);
    await parseAndPreview(text);
  };

  if (!enabled) return null;

  return (
    <div className="rounded-lg border border-dashed p-4 space-y-3 bg-muted/30">
      <div className="flex items-start gap-3">
        <Checkbox
          id="bootstrap_import_active"
          checked={active}
          onCheckedChange={(v) => {
            const on = v === true;
            setActive(on);
            if (!on) {
              setJsonText("");
              setCatalog([]);
              setParsedPayload(null);
              onChange(null);
            }
          }}
        />
        <div className="space-y-1 flex-1">
          <Label htmlFor="bootstrap_import_active" className="font-medium">
            Importar configuração e reservas (JSON)
          </Label>
          <p className="text-xs text-muted-foreground">
            Usa o mesmo formato da exportação de reservas (de-para por códigos externos). Itens sem cadastro
            podem ser criados automaticamente antes de importar as reservas.
          </p>
        </div>
      </div>

      {active && (
        <>
          <div className="flex flex-wrap gap-2 items-center">
            <Label
              htmlFor="bootstrap_json_file"
              className="inline-flex items-center gap-2 cursor-pointer text-sm font-medium"
            >
              <FileUp className="h-4 w-4" />
              Anexar JSON
            </Label>
            <input
              id="bootstrap_json_file"
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void handleFile(e.target.files?.[0] ?? null)}
            />
            {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            {reservationCount > 0 && (
              <Badge variant="secondary">{reservationCount} reserva(s) no arquivo</Badge>
            )}
          </div>

          <Textarea
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder='Cole o JSON com "inventory" (opcional) e "reservations"...'
            rows={5}
            className="font-mono text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!jsonText.trim() || loading}
            onClick={() => void parseAndPreview(jsonText)}
          >
            Analisar JSON
          </Button>

          {catalog.length > 0 && (
            <div className="rounded-md border bg-background overflow-auto max-h-64">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10" />
                    <TableHead>Tipo</TableHead>
                    <TableHead>Código externo</TableHead>
                    <TableHead>Nome sugerido</TableHead>
                    <TableHead className="text-right">Reservas</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {catalog.map((row) => {
                    const key = selectedKey(row);
                    const exists = row.exists_in_establishment;
                    return (
                      <TableRow key={key}>
                        <TableCell>
                          <Checkbox
                            checked={selected.has(key)}
                            disabled={exists}
                            onCheckedChange={(v) => {
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (v === true) next.add(key);
                                else next.delete(key);
                                return next;
                              });
                            }}
                          />
                        </TableCell>
                        <TableCell>{kindLabel[row.kind]}</TableCell>
                        <TableCell className="font-mono text-xs">{row.external_code}</TableCell>
                        <TableCell>
                          {row.suggested_name}
                          {exists && (
                            <span className="text-xs text-muted-foreground ml-2">(já existe)</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">{row.reservation_count}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </div>
  );
}