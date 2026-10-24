"use client";

/**
 * Prospecção > Google Maps — cria jobs de scraping (worker Python reivindica
 * via /api/internal/prospect/scrape-jobs/claim), acompanha status/cancela, e
 * permite selecionar resultados coletados pra importar no CRM (reusa as
 * regras existentes de dedup — ver Back_end/src/lib/prospect/scrape/import.ts).
 * "Importar todos" na linha da busca importa tudo dela de uma vez; a lista
 * de empresas é montada no servidor.
 *
 * Sem componente de "tabela com seleção múltipla" pronto no projeto — a
 * seleção é um Set<string> local + coluna de checkbox no DataTable
 * existente (mesmo padrão de coluna de ações de UsuariosView), não um
 * componente novo de tabela.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Loader2, X, Download, RefreshCw, Eye } from "lucide-react";
import { toast } from "sonner";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@frontend/components/ui/Button";
import { Badge } from "@frontend/components/ui/Badge";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import { DataTable } from "@frontend/components/ui/DataTable";
import { LocationField, LocationManualToggle } from "./LocationField";
import {
  CompanyDetailsModal,
  normalizeWebsiteHref,
  type ScrapeCompanyDetailDTO,
} from "./CompanyDetailsModal";
import { SearchHistoryPanel } from "./SearchHistoryPanel";
import { Pager } from "@frontend/components/panel/clientes/comercial/Pager";

interface ScrapeJobDTO {
  id: string;
  keyword: string;
  city: string;
  state: string | null;
  status: "AGENDADO" | "PROCESSANDO" | "CONCLUIDO" | "FALHA" | "CANCELADO";
  maxResults: number;
  resultCount: number;
  metrics: {
    requested: number;
    discoveredCount: number;
    processedCount: number;
    validCount: number;
    skippedCount: number;
    failedCount: number;
    duplicateCount: number;
    persistedCount: number;
    createdCount: number;
    mergedCount: number;
    terminationReason:
      | "TARGET_REACHED"
      | "END_OF_RESULTS"
      | "TIMEOUT"
      | "CANCELLED"
      | "NO_RESULTS"
      | "ATTEMPT_LIMIT";
    elapsedSeconds: number;
  } | null;
  lastErrorMessage: string | null;
  cancelRequestedAt: string | null;
  createdAt: string;
  completedAt: string | null;
}

type ScrapeCompanyDTO = ScrapeCompanyDetailDTO & {
  status: string;
  convertedClientId: string | null;
};

const STATUS_BADGE: Record<
  ScrapeJobDTO["status"],
  { label: string; variant: "default" | "warning" | "success" | "error" }
> = {
  AGENDADO: { label: "Agendado", variant: "default" },
  PROCESSANDO: { label: "Processando", variant: "warning" },
  CONCLUIDO: { label: "Concluído", variant: "success" },
  FALHA: { label: "Falha", variant: "error" },
  CANCELADO: { label: "Cancelado", variant: "default" },
};

const IN_FLIGHT = new Set(["AGENDADO", "PROCESSANDO"]);

const TERMINATION_LABEL: Record<
  NonNullable<ScrapeJobDTO["metrics"]>["terminationReason"],
  string
> = {
  TARGET_REACHED: "Meta de empresas válidas alcançada.",
  END_OF_RESULTS: "Fim dos resultados disponíveis no Google Maps.",
  TIMEOUT: "Tempo máximo da busca atingido.",
  CANCELLED: "Busca cancelada pelo usuário.",
  NO_RESULTS: "Nenhum resultado encontrado no Google Maps.",
  ATTEMPT_LIMIT: "Limite seguro de tentativas atingido.",
};

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Valor de `importingAllJobId` quando a importação é a de todas as buscas. */
const ALL_JOBS = "__all__";

interface ImportResultRow {
  companyName: string;
  alreadyConverted: boolean;
  error?: string;
}

/** Resumo da importação em avisos — o mesmo para os selecionados e para o
 *  "Importar todos" de uma busca. */
function announceImportResults(results: ImportResultRow[]): void {
  // Nunca conta "não alreadyConverted" como sucesso — isso incluiria
  // quem falhou. As 3 categorias são mutuamente exclusivas: falhou
  // (error presente) > já estava convertida > importada agora.
  const failed = results.filter((r) => r.error);
  const alreadyConverted = results.filter(
    (r) => !r.error && r.alreadyConverted,
  );
  const imported = results.filter((r) => !r.error && !r.alreadyConverted);

  if (imported.length > 0) {
    toast.success(
      `${imported.length} empresa(s) importada(s) para o CRM (Cliente + Negócio).`,
    );
  }
  if (alreadyConverted.length > 0) {
    toast.info(`${alreadyConverted.length} empresa(s) já estavam importadas.`);
  }
  if (failed.length > 0) {
    // Motivo da primeira falha ajuda sem virar uma parede de texto —
    // o usuário pode conferir cada uma em "Ver detalhes"/no histórico.
    toast.error(
      `${failed.length} empresa(s) não foram importadas: ${failed[0].error}` +
        (failed.length > 1 ? ` (e mais ${failed.length - 1}).` : "."),
    );
  }
}

const initialForm = {
  keyword: "",
  city: "",
  state: null as string | null,
  maxResults: 60,
  skipEmails: false,
  enrich: false,
};

export function GoogleMapsProspectingView({
  isAdmin = false,
}: {
  /** Só para exibir a exclusão definitiva; a rota exige requireAdmin. */
  isAdmin?: boolean;
}) {
  const [jobs, setJobs] = useState<ScrapeJobDTO[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [form, setForm] = useState(initialForm);
  const [manual, setManual] = useState(false);
  const [creating, setCreating] = useState(false);

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [companies, setCompanies] = useState<ScrapeCompanyDTO[]>([]);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [selectedCompanyIds, setSelectedCompanyIds] = useState<Set<string>>(
    new Set(),
  );
  const [importing, setImporting] = useState(false);
  const [importingAllJobId, setImportingAllJobId] = useState<string | null>(
    null,
  );
  const [detailsCompany, setDetailsCompany] = useState<ScrapeCompanyDTO | null>(
    null,
  );

  const [jobsPage, setJobsPage] = useState(1);
  const [jobsTotal, setJobsTotal] = useState(0);
  const [jobsPageSize, setJobsPageSize] = useState(20);
  // A busca selecionada continua com as métricas na tela mesmo quando o
  // usuário vai para outra página da lista.
  const [selectedJobSnapshot, setSelectedJobSnapshot] =
    useState<ScrapeJobDTO | null>(null);

  const firstLoad = useRef(true);
  // Só a resposta da última consulta vale (cliques rápidos ou o polling).
  const lastJobsRequest = useRef(0);
  const selectedJob =
    jobs.find((job) => job.id === selectedJobId) ?? selectedJobSnapshot;

  const loadJobs = useCallback(() => {
    const request = ++lastJobsRequest.current;
    if (firstLoad.current) {
      setLoadingJobs(true);
      firstLoad.current = false;
    }
    fetch(`/api/painel/prospect/scrape-jobs?page=${jobsPage}`)
      .then(async (r) => {
        if (!r.ok) {
          const payload = await r.json().catch(() => null);
          toast.error(payload?.error || "Não foi possível carregar as buscas.");
          return null;
        }
        return r.json();
      })
      .then((payload) => {
        if (request !== lastJobsRequest.current) return;
        const rows: ScrapeJobDTO[] = payload?.jobs ?? [];
        // A página ficou vazia (ex.: pesquisas excluídas): volta uma.
        if (rows.length === 0 && jobsPage > 1) {
          setJobsPage(jobsPage - 1);
          return;
        }
        setJobs(rows);
        setJobsTotal(payload?.total ?? rows.length);
        if (payload?.pageSize) setJobsPageSize(payload.pageSize);
      })
      .catch(() => toast.error("Não foi possível carregar as buscas."))
      .finally(() => setLoadingJobs(false));
  }, [jobsPage]);

  /** Busca nova aparece no topo: volta para a primeira página. */
  const showFirstJobsPage = useCallback(() => {
    if (jobsPage === 1) loadJobs();
    else setJobsPage(1);
  }, [jobsPage, loadJobs]);

  useEffect(() => loadJobs(), [loadJobs]);

  // Enquanto houver job AGENDADO/PROCESSANDO, reconsulta a cada 5s — é como
  // a UI acompanha o worker (assíncrono, sem WebSocket/SSE no projeto).
  useEffect(() => {
    if (!jobs.some((j) => IN_FLIGHT.has(j.status))) return;
    const t = setInterval(loadJobs, 5000);
    return () => clearInterval(t);
  }, [jobs, loadJobs]);

  const loadCompanies = useCallback((jobId: string) => {
    setLoadingCompanies(true);
    setSelectedCompanyIds(new Set());
    fetch(`/api/painel/prospect/companies?jobId=${jobId}`)
      .then(async (r) => {
        if (!r.ok) {
          const payload = await r.json().catch(() => null);
          toast.error(
            payload?.error ||
              "Não foi possível carregar as empresas coletadas.",
          );
          return null;
        }
        return r.json();
      })
      .then((payload) => setCompanies(payload?.companies ?? []))
      .catch(() =>
        toast.error("Não foi possível carregar as empresas coletadas."),
      )
      .finally(() => setLoadingCompanies(false));
  }, []);

  const selectJob = useCallback(
    (job: ScrapeJobDTO) => {
      setSelectedJobId(job.id);
      setSelectedJobSnapshot(job);
      loadCompanies(job.id);
    },
    [loadCompanies],
  );

  const formValid =
    form.keyword.trim().length >= 2 && form.city.trim().length >= 2;

  const createJob = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!formValid) {
        toast.error("Informe palavra-chave e localização (cidade).");
        return;
      }
      setCreating(true);
      try {
        const response = await fetch("/api/painel/prospect/scrape-jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          toast.error(payload?.error || "Não foi possível criar o job.");
          return;
        }
        toast.success("Busca enfileirada — o worker vai processá-la.");
        setForm(initialForm);
        setManual(false);
        showFirstJobsPage();
      } finally {
        setCreating(false);
      }
    },
    [form, formValid, showFirstJobsPage],
  );

  const cancelJob = useCallback(
    async (job: ScrapeJobDTO) => {
      const response = await fetch(
        `/api/painel/prospect/scrape-jobs/${job.id}/cancel`,
        { method: "POST" },
      );
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        toast.error(payload?.error || "Não foi possível cancelar o job.");
        return;
      }
      toast.success("Cancelamento solicitado.");
      loadJobs();
    },
    [loadJobs],
  );

  const toggleCompany = useCallback((id: string) => {
    setSelectedCompanyIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const importableCompanies = useMemo(
    () => companies.filter((c) => c.status !== "CONVERTIDA"),
    [companies],
  );

  const toggleAll = useCallback(() => {
    setSelectedCompanyIds((prev) =>
      prev.size === importableCompanies.length
        ? new Set()
        : new Set(importableCompanies.map((c) => c.id)),
    );
  }, [importableCompanies]);

  const importSelected = useCallback(async () => {
    if (selectedCompanyIds.size === 0) return;
    setImporting(true);
    try {
      const response = await fetch("/api/painel/prospect/companies/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyIds: Array.from(selectedCompanyIds) }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        toast.error(payload?.error || "Não foi possível importar.");
        return;
      }
      const payload = (await response.json()) as {
        results: ImportResultRow[];
      };
      announceImportResults(payload.results);
      if (selectedJobId) loadCompanies(selectedJobId);
    } finally {
      setImporting(false);
    }
  }, [selectedCompanyIds, selectedJobId, loadCompanies]);

  /** "Importar todos" de uma busca (`job`) ou de todas as buscas (`null`): o
   *  servidor monta a lista (pula as já importadas e as descartadas). Um por
   *  vez — clique duplo não reenvia. */
  const importAll = useCallback(
    async (job: ScrapeJobDTO | null) => {
      if (importingAllJobId) return;
      const consequence =
        "Cada uma vira Cliente + Negócio no funil. As já importadas e as descartadas são puladas.";
      if (
        !window.confirm(
          job
            ? `Importar para o CRM todas as empresas encontradas em "${job.keyword}" (${job.resultCount})?\n\n${consequence}`
            : `Importar para o CRM todas as empresas de TODAS as buscas já terminadas?\n\n${consequence}\n\nBuscas ainda em andamento ficam de fora.`,
        )
      ) {
        return;
      }
      setImportingAllJobId(job ? job.id : ALL_JOBS);
      try {
        const response = await fetch("/api/painel/prospect/companies/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(job ? { jobId: job.id } : { all: true }),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          toast.error(payload?.error || "Não foi possível importar.");
          return;
        }
        const payload = (await response.json()) as {
          results: ImportResultRow[];
        };
        if (payload.results.length === 0) {
          toast.info(
            job
              ? "Nada a importar: as empresas desta busca já estão no CRM ou foram descartadas."
              : "Nada a importar: as empresas das buscas já estão no CRM ou foram descartadas.",
          );
        } else {
          announceImportResults(payload.results);
        }
        if (selectedJobId && (!job || selectedJobId === job.id)) {
          loadCompanies(selectedJobId);
        }
      } catch {
        toast.error("Não foi possível importar.");
      } finally {
        setImportingAllJobId(null);
      }
    },
    [importingAllJobId, selectedJobId, loadCompanies],
  );

  const columns = useMemo<ColumnDef<ScrapeCompanyDTO>[]>(
    () => [
      {
        id: "select",
        enableSorting: false,
        header: () => (
          <input
            type="checkbox"
            aria-label="Selecionar todos"
            checked={
              importableCompanies.length > 0 &&
              selectedCompanyIds.size === importableCompanies.length
            }
            onChange={toggleAll}
            className="h-4 w-4 rounded border-white/20 bg-transparent"
          />
        ),
        cell: ({ row }) =>
          row.original.status === "CONVERTIDA" ? (
            <Badge variant="success" size="sm">
              Importada
            </Badge>
          ) : (
            <input
              type="checkbox"
              aria-label={`Selecionar ${row.original.name}`}
              checked={selectedCompanyIds.has(row.original.id)}
              onChange={() => toggleCompany(row.original.id)}
              className="h-4 w-4 rounded border-white/20 bg-transparent"
            />
          ),
      },
      {
        accessorKey: "name",
        header: "Empresa",
        cell: ({ row }) => (
          <div>
            <p className="font-medium text-white">{row.original.name}</p>
            <p className="text-xs text-navy-100/40">
              {row.original.address ?? "Endereço não coletado"}
            </p>
            {(row.original.city || row.original.state) && (
              <p className="text-xs text-navy-100/40">
                {[row.original.city, row.original.state]
                  .filter(Boolean)
                  .join(" - ")}
              </p>
            )}
          </div>
        ),
      },
      {
        id: "contato",
        header: "Contato",
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-xs text-navy-100/60">
            {row.original.phone && <p>{row.original.phone}</p>}
            {row.original.email && <p>{row.original.email}</p>}
            {!row.original.phone && !row.original.email && (
              <span className="text-navy-100/30">Sem contato coletado</span>
            )}
          </div>
        ),
      },
      {
        accessorKey: "website",
        header: "Site",
        cell: ({ row }) => {
          const href = normalizeWebsiteHref(row.original.website);
          return href ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-xs text-orange-400 hover:underline"
            >
              {row.original.website!.replace(/^https?:\/\//, "")}
            </a>
          ) : (
            <span className="text-xs text-navy-100/30">—</span>
          );
        },
      },
      {
        id: "origem",
        header: "Origem",
        enableSorting: false,
        cell: () => (
          <Badge variant="default" size="sm">
            Google Maps
          </Badge>
        ),
      },
      {
        id: "detalhes",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => setDetailsCompany(row.original)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-navy-100/50 hover:bg-white/10 hover:text-white"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            Ver detalhes
          </button>
        ),
      },
    ],
    [importableCompanies, selectedCompanyIds, toggleAll, toggleCompany],
  );

  return (
    <div className="flex min-h-[calc(100dvh-3.25rem)] flex-col gap-6 p-4 sm:p-6 lg:min-h-screen lg:p-8">
      <div className="flex items-center gap-3">
        <MapPin className="h-6 w-6 text-orange-400" aria-hidden="true" />
        <div>
          <h1 className="text-2xl font-bold text-white">
            Prospecção — Google Maps
          </h1>
          <p className="text-sm text-navy-100/50">
            Busque empresas por palavra-chave e cidade; o worker coleta em
            segundo plano.
          </p>
        </div>
      </div>

      <form
        onSubmit={createJob}
        className="rounded-2xl border border-white/10 bg-white/5 p-4"
      >
        {/* Linha principal: Palavra-chave | Estado | Cidade | Máx. | Buscar —
            larguras proporcionais via grid-template-columns explícito (não
            dá pra fazer isso só com col-span quando o modo manual funde
            Estado+Cidade num único campo mais largo). */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_2fr_0.8fr_auto] lg:items-end">
          <div>
            <Label htmlFor="keyword">Palavra-chave</Label>
            <Input
              id="keyword"
              placeholder="ex.: pizzaria"
              value={form.keyword}
              disabled={creating}
              onChange={(e) => setForm({ ...form, keyword: e.target.value })}
              maxLength={120}
              required
            />
          </div>

          {manual ? (
            <div className="sm:col-span-2 lg:col-span-2">
              <LocationField
                value={{ city: form.city, state: form.state }}
                onChange={({ city, state }) =>
                  setForm({ ...form, city, state })
                }
                manual={manual}
                disabled={creating}
              />
            </div>
          ) : (
            <LocationField
              value={{ city: form.city, state: form.state }}
              onChange={({ city, state }) => setForm({ ...form, city, state })}
              manual={manual}
              disabled={creating}
            />
          )}

          <div>
            <Label htmlFor="maxResults">Máx. resultados</Label>
            <Input
              id="maxResults"
              type="number"
              min={1}
              max={200}
              value={form.maxResults}
              disabled={creating}
              onChange={(e) =>
                setForm({ ...form, maxResults: Number(e.target.value) || 1 })
              }
            />
          </div>

          <Button type="submit" disabled={creating || !formValid}>
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              "Buscar"
            )}
          </Button>
        </div>

        {/* Linha inferior: checkbox de e-mails + alternância de localização
            manual, lado a lado (mesma linha, alinhados verticalmente). */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <input
                id="skipEmails"
                type="checkbox"
                checked={form.skipEmails}
                disabled={creating}
                onChange={(e) =>
                  setForm({ ...form, skipEmails: e.target.checked })
                }
                className="h-4 w-4 rounded border-white/20 bg-transparent"
              />
              <Label htmlFor="skipEmails" className="!mb-0">
                Não extrair e-mails dos sites (mais rápido)
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="enrich"
                type="checkbox"
                checked={form.enrich}
                disabled={creating}
                onChange={(e) => setForm({ ...form, enrich: e.target.checked })}
                className="h-4 w-4 rounded border-white/20 bg-transparent"
              />
              <Label
                htmlFor="enrich"
                className="!mb-0"
                title="Visita o site já coletado pra buscar CNPJ, redes sociais e WhatsApp confirmado — mesma visita da extração de e-mail, um pouco mais lenta por empresa."
              >
                Enriquecer dados da empresa (CNPJ, redes sociais, WhatsApp)
              </Label>
            </div>
          </div>
          <LocationManualToggle
            manual={manual}
            disabled={creating}
            onToggle={(next) => {
              setManual(next);
              setForm((f) => ({ ...f, city: "", state: null }));
            }}
          />
        </div>
      </form>

      <SearchHistoryPanel isAdmin={isAdmin} />

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-white">Buscas</h2>
          {jobs.length > 0 && (
            <Button
              type="button"
              size="sm"
              disabled={importingAllJobId !== null}
              onClick={() => void importAll(null)}
            >
              {importingAllJobId === ALL_JOBS ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              {importingAllJobId === ALL_JOBS
                ? "Importando…"
                : "Importar todas as buscas"}
            </Button>
          )}
        </div>
        {loadingJobs ? (
          <p className="text-sm text-navy-100/40">Carregando…</p>
        ) : jobs.length === 0 ? (
          <p className="text-sm text-navy-100/40">
            Nenhuma busca ainda — crie a primeira acima.
          </p>
        ) : (
          <div className="grid gap-2">
            {jobs.map((job) => {
              const badge = STATUS_BADGE[job.status];
              const location = job.state
                ? `${job.city} - ${job.state}`
                : job.city;
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => selectJob(job)}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                    selectedJobId === job.id
                      ? "border-orange-400/50 bg-orange-500/10"
                      : "border-white/10 bg-white/5 hover:bg-white/10"
                  }`}
                >
                  <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <Badge variant={badge.variant} size="sm">
                      {job.status === "PROCESSANDO" && (
                        <Loader2
                          className="mr-1 h-3 w-3 animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      {badge.label}
                    </Badge>
                    <span className="text-sm font-medium text-white">
                      {job.keyword || "—"}
                      {location && (
                        <span className="font-normal text-navy-100/50">
                          {" "}
                          em {location}
                        </span>
                      )}
                    </span>
                    <span className="text-sm text-navy-100/70">
                      {job.resultCount} de até {job.maxResults} empresa(s)
                    </span>
                    <span className="text-xs text-navy-100/40">
                      {fmtDateTime(job.createdAt)}
                    </span>
                    {job.lastErrorMessage && (
                      <span className="text-xs text-red-300">
                        {job.lastErrorMessage}
                      </span>
                    )}
                  </div>
                  {IN_FLIGHT.has(job.status) && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        void cancelJob(job);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.stopPropagation();
                          void cancelJob(job);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-navy-100/50 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      {job.cancelRequestedAt ? "Cancelando…" : "Cancelar"}
                    </span>
                  )}
                  {!IN_FLIGHT.has(job.status) && job.resultCount > 0 && (
                    <span
                      role="button"
                      tabIndex={0}
                      aria-disabled={importingAllJobId !== null}
                      onClick={(e) => {
                        e.stopPropagation();
                        void importAll(job);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.stopPropagation();
                          void importAll(job);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-orange-400/30 px-2 py-1 text-xs font-medium text-orange-300 hover:bg-orange-500/10 hover:text-orange-200 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                    >
                      {importingAllJobId === job.id ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {importingAllJobId === job.id
                        ? "Importando…"
                        : "Importar todos"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        <Pager
          page={jobsPage}
          pageSize={jobsPageSize}
          total={jobsTotal}
          onChange={setJobsPage}
        />
      </div>

      {selectedJob?.metrics && (
        <details className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-navy-100/70">
          <summary className="cursor-pointer font-medium text-white">
            Detalhes da execução
          </summary>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <span>Descobertas: {selectedJob.metrics.discoveredCount}</span>
            <span>Processadas: {selectedJob.metrics.processedCount}</span>
            <span>Válidas: {selectedJob.metrics.validCount}</span>
            <span>Persistidas: {selectedJob.metrics.persistedCount}</span>
            <span>Novas: {selectedJob.metrics.createdCount}</span>
            <span>Já conhecidas: {selectedJob.metrics.mergedCount}</span>
            <span>Ignoradas: {selectedJob.metrics.skippedCount}</span>
            <span>Falharam: {selectedJob.metrics.failedCount}</span>
            <span>Duplicadas no job: {selectedJob.metrics.duplicateCount}</span>
            <span>Tempo: {selectedJob.metrics.elapsedSeconds.toFixed(1)}s</span>
          </div>
          <p className="mt-3 text-navy-100/50">
            Motivo: {TERMINATION_LABEL[selectedJob.metrics.terminationReason]}
          </p>
        </details>
      )}

      {selectedJobId && (
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-white">Resultados</h2>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => loadCompanies(selectedJobId)}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Atualizar
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={selectedCompanyIds.size === 0 || importing}
                onClick={() => void importSelected()}
              >
                {importing ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                Importar{" "}
                {selectedCompanyIds.size > 0 && selectedCompanyIds.size} para o
                CRM
              </Button>
            </div>
          </div>
          {loadingCompanies ? (
            <p className="text-sm text-navy-100/40">Carregando resultados…</p>
          ) : (
            <DataTable
              columns={columns}
              data={companies}
              getRowId={(c) => c.id}
              emptyMessage="Nenhum resultado ainda — o worker ainda está coletando ou não achou nada."
              className="border-white/10 bg-white/5 text-white"
            />
          )}
        </div>
      )}

      {detailsCompany && (
        <CompanyDetailsModal
          company={detailsCompany}
          onClose={() => setDetailsCompany(null)}
        />
      )}
    </div>
  );
}
