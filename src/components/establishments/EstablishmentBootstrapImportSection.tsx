import { useCallback, useEffect, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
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
import {
  BOOTSTRAP_ANALYZE_STEP_COUNT,
  bootstrapRowKey,
  localBootstrapAnalyzeStats,
  mergeBootstrapDisplayNamesIntoPayload,
} from "@/lib/establishmentBootstrapPayload";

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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type AnalyzePhase = { step: number; label: string; detail: string };

export function EstablishmentBootstrapImportSection({ companyId, enabled, value, onChange }: Props) {
  const [active, setActive] = useState(!!value);
  const [jsonText, setJsonText] = useState("");
  const [catalog, setCatalog] = useState<BootstrapCatalogRow[]>([]);
  const [reservationCount, setReservationCount] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [analyzePhase, setAnalyzePhase] = useState<AnalyzePhase | null>(null);
  const [parsedPayload, setParsedPayload] = useState<Record<string, unknown> | null>(value?.payload ?? null);
  const [displayNames, setDisplayNames] = useState<Record<string, string>>({});

  const selectedKey = (row: BootstrapCatalogRow) => bootstrapRowKey(row.kind, row.external_code);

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

  const payloadForApply = useMemo(() => {
    if (!parsedPayload) return null;
    return mergeBootstrapDisplayNamesIntoPayload(parsedPayload, displayNames, catalog);
  }, [parsedPayload, displayNames, catalog]);

  useEffect(() => {
    if (!active || !payloadForApply) {
      if (!active) onChange(null);
      return;
    }
    onChange({
      payload: payloadForApply,
      autoCreate,
      reservationCount,
    });
  }, [active, payloadForApply, autoCreate, reservationCount, onChange]);

  const setDisplayName = (row: BootstrapCatalogRow, name: string) => {
    const key = selectedKey(row);
    setDisplayNames((prev) => ({ ...prev, [key]: name }));
  };

  const displayNameFor = (row: BootstrapCatalogRow) =>
    displayNames[selectedKey(row)] ?? row.suggested_name;

  const parseAndPreview = useCallback(
    async (text: string) => {
      setAnalyzePhase(null);
      let payload: Record<string, unknown>;
      try {
        setLoading(true);
        setAnalyzePhase({
          step: 1,
          label: "Validando estrutura do JSON",
          detail: "Verificando sintaxe e objeto raiz…",
        });
        await sleep(120);
        payload = JSON.parse(text);
      } catch {
        toast.error("JSON inválido");
        onChange(null);
        setParsedPayload(null);
        setLoading(false);
        setAnalyzePhase(null);
        return;
      }

      try {
        const stats = localBootstrapAnalyzeStats(payload);
        setAnalyzePhase({
          step: 2,
          label: "Lendo inventário",
          detail: `Bloco inventory: ${stats.inventory_counts.categories} categoria(s), ${stats.inventory_counts.pricing_plans} tarifário(s), ${stats.inventory_counts.rooms} quarto(s) declarados`,
        });
        await sleep(150);

        setAnalyzePhase({
          step: 3,
          label: "Lendo reservas e de-para",
          detail: `${stats.reservation_count} reserva(s); códigos únicos — categorias: ${stats.mapping_counts.categories}, tarifários: ${stats.mapping_counts.pricing_plans}, quartos: ${stats.mapping_counts.rooms}`,
        });
        await sleep(150);

        setAnalyzePhase({
          step: 4,
          label: "Conferindo cadastro no servidor",
          detail: "Comparando códigos externos com o estabelecimento (se já existir)…",
        });
        const preview = await previewEstablishmentBootstrap({ companyId, payload });

        setAnalyzePhase({
          step: 5,
          label: "Montando relatório",
          detail: `${preview.catalog.length} item(ns) no catálogo; ${preview.reservation_count} reserva(s) prontas para importação`,
        });
        await sleep(100);

        setParsedPayload(payload);
        setCatalog(preview.catalog);
        setReservationCount(preview.reservation_count);
        const names: Record<string, string> = {};
        for (const row of preview.catalog) {
          names[selectedKey(row)] = row.suggested_name;
        }
        setDisplayNames(names);
        const defaults = new Set(
          preview.catalog
            .filter((row) => !row.exists_in_establishment)
            .map((row) => selectedKey(row)),
        );
        setSelected(defaults);
        setAnalyzePhase({
          step: BOOTSTRAP_ANALYZE_STEP_COUNT,
          label: "Análise concluída",
          detail: "Revise os nomes das categorias e tarifários antes de criar o estabelecimento.",
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        toast.error(message || "Falha ao ler JSON");
        onChange(null);
        setAnalyzePhase(null);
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

  const analyzeProgressPct = analyzePhase
    ? Math.round((analyzePhase.step / BOOTSTRAP_ANALYZE_STEP_COUNT) * 100)
    : 0;

  const nameColumnEditable = (row: BootstrapCatalogRow) =>
    row.kind === "category" || row.kind === "pricing_plan";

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
              setDisplayNames({});
              setAnalyzePhase(null);
              onChange(null);
            }
          }}
        />
        <div className="space-y-1 flex-1">
          <Label htmlFor="bootstrap_import_active" className="font-medium">
            Importar configuração e reservas (JSON)
          </Label>
          <p className="text-xs text-muted-foreground">
            Usa o mesmo formato da exportação de reservas. Após analisar, edite os{" "}
            <strong>nomes das categorias e tarifários</strong> na tabela (também pode vir no bloco{" "}
            <code className="text-[10px]">inventory</code> do JSON).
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
            {reservationCount > 0 && !loading && (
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
            {loading ? "Analisando…" : "Analisar JSON"}
          </Button>

          {(loading || analyzePhase) && (
            <div className="rounded-md border bg-background p-3 space-y-2" role="status" aria-live="polite">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  {analyzePhase?.label ?? "Preparando análise…"}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  Etapa {analyzePhase?.step ?? 0} de {BOOTSTRAP_ANALYZE_STEP_COUNT}
                </span>
              </div>
              <Progress value={analyzeProgressPct} className="h-2" />
              {analyzePhase?.detail && (
                <p className="text-xs text-muted-foreground">{analyzePhase.detail}</p>
              )}
            </div>
          )}

          {catalog.length > 0 && (
            <div className="rounded-md border bg-background overflow-auto max-h-72">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10" />
                    <TableHead>Tipo</TableHead>
                    <TableHead>Código externo</TableHead>
                    <TableHead>Nome no PMS</TableHead>
                    <TableHead className="text-right">Reservas</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {catalog.map((row) => {
                    const key = selectedKey(row);
                    const exists = row.exists_in_establishment;
                    const editable = nameColumnEditable(row) && selected.has(key) && !exists;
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
                          {editable ? (
                            <Input
                              value={displayNameFor(row)}
                              onChange={(e) => setDisplayName(row, e.target.value)}
                              className="h-8 text-sm"
                              placeholder={row.suggested_name}
                              aria-label={`Nome para ${kindLabel[row.kind]} ${row.external_code}`}
                            />
                          ) : (
                            <span className="text-sm">
                              {displayNameFor(row)}
                              {exists && (
                                <span className="text-xs text-muted-foreground ml-2">(já existe)</span>
                              )}
                              {!nameColumnEditable(row) && !exists && (
                                <span className="text-xs text-muted-foreground ml-2">(nome sugerido)</span>
                              )}
                            </span>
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