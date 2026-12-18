import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, useParams } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Copy, Download, Loader2, Upload } from "lucide-react";
import { useReservationImportExportFeature } from "@/hooks/useReservationImportExportFeature";
import {
  createReservationImportJob,
  exportReservationsJson,
  fetchReservationImportExample,
  getActiveReservationImportJob,
  getReservationImportJob,
  type ReservationImportDuplicateStrategy,
  type ReservationImportJob,
} from "@/lib/reservationImportApi";
import {
  clearPendingReservationImportJob,
  peekPendingReservationImportJob,
  setPendingReservationImportJob,
} from "@/lib/reservationImportPendingJob";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

type ReservationImportExportProps = {
  /** Quando true, omite redirect/título de página (uso em Configurações). */
  embedded?: boolean;
};

export function ReservationImportExportPanel({ embedded = false }: ReservationImportExportProps) {
  const { establishmentId: routeEstId } = useParams();
  const { enabled, establishmentId } = useReservationImportExportFeature();
  const queryClient = useQueryClient();
  const [checkinFrom, setCheckinFrom] = useState("");
  const [checkinTo, setCheckinTo] = useState("");
  const [status, setStatus] = useState("all");
  const [batchSize, setBatchSize] = useState(25);
  const [duplicateStrategy, setDuplicateStrategy] = useState<ReservationImportDuplicateStrategy>("upsert");
  const [jsonText, setJsonText] = useState("");
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [job, setJob] = useState<ReservationImportJob | null>(null);
  const [recoveringJob, setRecoveringJob] = useState(true);

  const pollActive = job && (job.status === "pending" || job.status === "running");

  const finishJobTracking = useCallback(
    async (next: ReservationImportJob) => {
      if (next.status === "completed") {
        clearPendingReservationImportJob();
        await queryClient.invalidateQueries({ queryKey: ["reservations"] });
        await queryClient.invalidateQueries({ queryKey: ["occupancy_map_rooms"] });
        await queryClient.refetchQueries({ queryKey: ["reservations"] });
        await queryClient.refetchQueries({ queryKey: ["occupancy_map_rooms"] });
        const skipped = next.skipped_count ?? 0;
        toast.success(
          `Importação concluída: ${next.created_count} criadas, ${next.updated_count} atualizadas` +
            (skipped ? `, ${skipped} ignoradas` : "") +
            `, ${next.error_count} erros (${next.processed}/${next.total})`,
        );
      } else if (next.status === "failed") {
        clearPendingReservationImportJob();
        toast.error("Importação falhou");
      }
    },
    [queryClient],
  );

  useEffect(() => {
    if (!establishmentId) {
      setRecoveringJob(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const pending = peekPendingReservationImportJob(establishmentId);
        if (pending?.jobId) {
          const fromStore = await getReservationImportJob(pending.jobId, establishmentId);
          if (!cancelled) {
            setJob(fromStore);
            setImporting(fromStore.status === "pending" || fromStore.status === "running");
            if (fromStore.status === "completed" || fromStore.status === "failed") {
              await finishJobTracking(fromStore);
            }
            setRecoveringJob(false);
            return;
          }
        }
        const active = await getActiveReservationImportJob(establishmentId);
        if (!cancelled && active?.id) {
          setJob(active);
          setImporting(active.status === "pending" || active.status === "running");
          setPendingReservationImportJob(establishmentId, active.id);
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (!cancelled) setRecoveringJob(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [establishmentId, finishJobTracking]);

  useEffect(() => {
    if (!pollActive || !job?.id || !establishmentId) return;
    const timer = setInterval(async () => {
      try {
        const next = await getReservationImportJob(job.id, establishmentId);
        setJob(next);
        if (next.status === "completed" || next.status === "failed") {
          setImporting(false);
          await finishJobTracking(next);
        }
      } catch (err: any) {
        console.error(err);
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [pollActive, job?.id, establishmentId, finishJobTracking]);

  const handleCopyExample = useCallback(async () => {
    try {
      const example = await fetchReservationImportExample();
      const text = JSON.stringify(example, null, 2);
      setJsonText(text);
      await navigator.clipboard.writeText(text);
      toast.success("Exemplo JSON copiado");
    } catch (err: any) {
      toast.error(err?.message || "Falha ao obter exemplo");
    }
  }, []);

  const handleExport = useCallback(async () => {
    if (!establishmentId) return;
    setExporting(true);
    try {
      const data = await exportReservationsJson({
        establishmentId,
        checkinFrom: checkinFrom || undefined,
        checkinTo: checkinTo || undefined,
        status: status === "all" ? undefined : status,
      });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `reservas-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Exportação concluída");
    } catch (err: any) {
      toast.error(err?.message || "Falha na exportação");
    } finally {
      setExporting(false);
    }
  }, [establishmentId, checkinFrom, checkinTo, status]);

  const handleFile = useCallback(async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setJsonText(text);
  }, []);

  const handleImport = useCallback(async () => {
    if (!establishmentId) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(jsonText);
    } catch {
      toast.error("JSON inválido");
      return;
    }
    setImporting(true);
    setJob(null);
    try {
      const created = await createReservationImportJob({
        establishmentId,
        batchSize,
        duplicateStrategy,
        payload,
      });
      setJob(created);
      setPendingReservationImportJob(establishmentId, created.id);
      toast.success("Job de importação iniciado");
    } catch (err: any) {
      setImporting(false);
      toast.error(err?.message || "Falha ao iniciar importação");
    }
  }, [establishmentId, jsonText, batchSize, duplicateStrategy]);

  const progressPct = useMemo(() => job?.progress_pct ?? 0, [job]);

  if (!enabled) {
    if (embedded) return null;
    return <Navigate to={`/${routeEstId || ""}`} replace />;
  }

  return (
    <div className={embedded ? "space-y-6 max-w-5xl" : "space-y-6 p-6 max-w-5xl mx-auto"}>
      <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950">
        <p className="font-semibold">Modo importação e exportação ativo</p>
        <p className="text-sm text-amber-900/80">
          Configure os códigos de-para em Unidades e Planos antes de importar.
        </p>
      </div>

      {!embedded && (
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Importação e exportação de reservas</h1>
          <p className="text-sm text-muted-foreground mt-1">
            JSON com hóspede, responsável financeiro,{" "}
            <code className="text-xs">created_at</code> (ISO 8601), datas, valores e pagamentos.
          </p>
        </div>
      )}

      <Card className="p-5 space-y-4">
        <h2 className="text-lg font-medium">Exportar</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label>Check-in de</Label>
            <Input type="date" value={checkinFrom} onChange={(e) => setCheckinFrom(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Check-in até</Label>
            <Input type="date" value={checkinTo} onChange={(e) => setCheckinTo(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="confirmed">confirmed</SelectItem>
                <SelectItem value="checked_in">checked_in</SelectItem>
                <SelectItem value="checked_out">checked_out</SelectItem>
                <SelectItem value="cancelled">cancelled</SelectItem>
                <SelectItem value="pending">pending</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <Button onClick={handleExport} disabled={exporting}>
          {exporting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
          Baixar JSON
        </Button>
      </Card>

      {(recoveringJob || pollActive) && (
        <Card className="p-4 border-primary/30 bg-primary/5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            {recoveringJob
              ? "Verificando importação de reservas em andamento…"
              : `Importando reservas… ${job?.processed ?? 0} de ${job?.total ?? 0} (${progressPct}%)`}
          </div>
          {!recoveringJob && job && (
            <Progress value={progressPct} className="h-2" />
          )}
          <p className="text-xs text-muted-foreground">
            Você pode sair desta tela; o processamento continua no servidor. Volte aqui para acompanhar o progresso.
          </p>
        </Card>
      )}

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-medium">Importar</h2>
          <Button variant="outline" onClick={handleCopyExample}>
            <Copy className="h-4 w-4 mr-2" />
            Copiar exemplo JSON
          </Button>
        </div>

        <div className="space-y-2">
          <Label>Arquivo JSON</Label>
          <Input
            type="file"
            accept="application/json,.json"
            onChange={(e) => handleFile(e.target.files?.[0] || null)}
          />
        </div>

        <div className="space-y-2">
          <Label>JSON</Label>
          <Textarea
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            className="min-h-[220px] font-mono text-xs"
            placeholder='Cole o JSON ou use "Copiar exemplo JSON"'
          />
        </div>

        <div className="space-y-2 max-w-xs">
          <Label>Tamanho do lote (batchSize): {batchSize}</Label>
          <Input
            type="range"
            min={1}
            max={100}
            value={batchSize}
            onChange={(e) => setBatchSize(Number(e.target.value))}
          />
        </div>

        <div className="space-y-3">
          <Label>Reservas duplicadas (mesmo código / localizador / nº identificação)</Label>
          <RadioGroup
            value={duplicateStrategy}
            onValueChange={(v) => setDuplicateStrategy(v as ReservationImportDuplicateStrategy)}
            className="grid gap-2 sm:grid-cols-2"
          >
            <label className="flex items-start gap-2 rounded-md border p-3 cursor-pointer has-[:checked]:border-primary">
              <RadioGroupItem value="upsert" className="mt-0.5" />
              <span className="text-sm">
                <strong>Atualizar</strong>
                <span className="block text-muted-foreground text-xs">Mescla dados na reserva existente (padrão)</span>
              </span>
            </label>
            <label className="flex items-start gap-2 rounded-md border p-3 cursor-pointer has-[:checked]:border-primary">
              <RadioGroupItem value="replace" className="mt-0.5" />
              <span className="text-sm">
                <strong>Substituir</strong>
                <span className="block text-muted-foreground text-xs">Exclui a reserva antiga e importa de novo</span>
              </span>
            </label>
            <label className="flex items-start gap-2 rounded-md border p-3 cursor-pointer has-[:checked]:border-primary">
              <RadioGroupItem value="skip" className="mt-0.5" />
              <span className="text-sm">
                <strong>Ignorar</strong>
                <span className="block text-muted-foreground text-xs">Não importa se já existir (evita duplicata)</span>
              </span>
            </label>
            <label className="flex items-start gap-2 rounded-md border p-3 cursor-pointer has-[:checked]:border-primary">
              <RadioGroupItem value="reject" className="mt-0.5" />
              <span className="text-sm">
                <strong>Recusar</strong>
                <span className="block text-muted-foreground text-xs">Marca erro em cada duplicata</span>
              </span>
            </label>
          </RadioGroup>
        </div>

        <Button onClick={handleImport} disabled={importing || recoveringJob || !jsonText.trim()}>
          {importing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
          Iniciar importação
        </Button>

        {job && (
          <div className="space-y-3 pt-2 border-t">
            <div className="flex flex-wrap gap-4 text-sm">
              <span>Status: <strong>{job.status}</strong></span>
              <span>
                {job.processed}/{job.total} processadas
              </span>
              <span>{job.created_count} criadas</span>
              <span>{job.updated_count} atualizadas</span>
              {(job.skipped_count ?? 0) > 0 && <span>{job.skipped_count} ignoradas</span>}
              <span>{job.error_count} erros</span>
            </div>
            <Progress value={progressPct} className="h-2" />
            <p className="text-xs text-muted-foreground">{progressPct}%</p>

            {Array.isArray(job.errors) && job.errors.length > 0 && (
              <div className="rounded-md border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reserva</TableHead>
                      <TableHead>Hóspede</TableHead>
                      <TableHead>Mapeamento</TableHead>
                      <TableHead>Mensagem</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {job.errors.slice(0, 100).map((err, idx) => (
                      <TableRow key={`${err.code}-${idx}`}>
                        <TableCell className="font-mono text-xs">{err.reservation_code || "—"}</TableCell>
                        <TableCell>{err.guest_name || "—"}</TableCell>
                        <TableCell className="text-xs">
                          {err.mapping_field
                            ? `${err.mapping_field}: ${err.external_code || "—"}`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-sm">{err.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function ReservationImportExport() {
  return <ReservationImportExportPanel />;
}
