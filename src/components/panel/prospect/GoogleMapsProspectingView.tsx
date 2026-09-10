"use client";

/**
 * Prospecção > Google Maps — cria jobs de scraping (worker Python reivindica
 * via /api/internal/prospect/scrape-jobs/claim), acompanha status/cancela, e
 * permite selecionar resultados coletados pra importar no CRM (reusa as
 * regras existentes de dedup — ver src/lib/prospect/scrape/import.ts).
 *
 * Sem componente de "tabela com seleção múltipla" pronto no projeto — a
 * seleção é um Set<string> local + coluna de checkbox no DataTable
 * existente (mesmo padrão de coluna de ações de UsuariosView), não um
 * componente novo de tabela.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Loader2, X, Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { DataTable } from "@/components/ui/DataTable";

interface ScrapeJobDTO {
  id: string;
  searchId: string;
  status: "AGENDADO" | "PROCESSANDO" | "CONCLUIDO" | "FALHA" | "CANCELADO";
  maxResults: number;
  resultCount: number;
  lastErrorMessage: string | null;
  cancelRequestedAt: string | null;
  createdAt: string;
}

interface ScrapeCompanyDTO {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  emails: string[];
  website: string | null;
  status: string;
  convertedClientId: string | null;
}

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

const initialForm = {
  keyword: "",
  city: "",
  state: "",
  maxResults: 60,
  skipEmails: false,
};

export function GoogleMapsProspectingView() {
  const [jobs, setJobs] = useState<ScrapeJobDTO[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [form, setForm] = useState(initialForm);
  const [creating, setCreating] = useState(false);

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [companies, setCompanies] = useState<ScrapeCompanyDTO[]>([]);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [selectedCompanyIds, setSelectedCompanyIds] = useState<Set<string>>(
    new Set(),
  );
  const [importing, setImporting] = useState(false);

  const firstLoad = useRef(true);

  const loadJobs = useCallback(() => {
    if (firstLoad.current) {
      setLoadingJobs(true);
      firstLoad.current = false;
    }
    fetch("/api/painel/prospect/scrape-jobs")
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => setJobs(payload?.jobs ?? []))
      .finally(() => setLoadingJobs(false));
  }, []);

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
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => setCompanies(payload?.companies ?? []))
      .finally(() => setLoadingCompanies(false));
  }, []);

  const selectJob = useCallback(
    (job: ScrapeJobDTO) => {
      setSelectedJobId(job.id);
      loadCompanies(job.id);
    },
    [loadCompanies],
  );

  const createJob = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!form.keyword.trim() || !form.city.trim()) {
        toast.error("Informe palavra-chave e cidade.");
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
        loadJobs();
      } finally {
        setCreating(false);
      }
    },
    [form, loadJobs],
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
        results: { alreadyConverted: boolean }[];
      };
      const created = payload.results.filter((r) => !r.alreadyConverted).length;
      toast.success(
        `${created} empresa(s) importada(s) para o CRM (Cliente + Negócio).`,
      );
      if (selectedJobId) loadCompanies(selectedJobId);
    } finally {
      setImporting(false);
    }
  }, [selectedCompanyIds, selectedJobId, loadCompanies]);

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
        cell: ({ row }) =>
          row.original.website ? (
            <a
              href={row.original.website}
              target="_blank"
              rel="noreferrer noopener"
              className="text-xs text-orange-400 hover:underline"
            >
              {row.original.website.replace(/^https?:\/\//, "")}
            </a>
          ) : (
            <span className="text-xs text-navy-100/30">—</span>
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
        className="grid gap-4 rounded-2xl border border-white/10 bg-white/5 p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end"
      >
        <div className="lg:col-span-2">
          <Label htmlFor="keyword">Palavra-chave</Label>
          <Input
            id="keyword"
            placeholder="ex.: pizzaria"
            value={form.keyword}
            onChange={(e) => setForm({ ...form, keyword: e.target.value })}
            maxLength={120}
            required
          />
        </div>
        <div className="lg:col-span-2">
          <Label htmlFor="city">Cidade</Label>
          <Input
            id="city"
            placeholder="ex.: Recife"
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
            maxLength={120}
            required
          />
        </div>
        <div>
          <Label htmlFor="maxResults">Máx. resultados</Label>
          <Input
            id="maxResults"
            type="number"
            min={1}
            max={200}
            value={form.maxResults}
            onChange={(e) =>
              setForm({ ...form, maxResults: Number(e.target.value) || 1 })
            }
          />
        </div>
        <div className="flex items-center gap-2 lg:col-span-4">
          <input
            id="skipEmails"
            type="checkbox"
            checked={form.skipEmails}
            onChange={(e) => setForm({ ...form, skipEmails: e.target.checked })}
            className="h-4 w-4 rounded border-white/20 bg-transparent"
          />
          <Label htmlFor="skipEmails" className="!mb-0">
            Não extrair e-mails dos sites (mais rápido)
          </Label>
        </div>
        <Button type="submit" disabled={creating} className="lg:col-span-1">
          {creating ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            "Buscar"
          )}
        </Button>
      </form>

      <div>
        <h2 className="mb-3 text-lg font-semibold text-white">Buscas</h2>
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
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => selectJob(job)}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                    selectedJobId === job.id
                      ? "border-orange-400/50 bg-orange-500/10"
                      : "border-white/10 bg-white/5 hover:bg-white/10"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Badge variant={badge.variant} size="sm">
                      {job.status === "PROCESSANDO" && (
                        <Loader2
                          className="mr-1 h-3 w-3 animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      {badge.label}
                    </Badge>
                    <span className="text-sm text-white">
                      {job.resultCount} empresa(s) coletada(s)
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
                </button>
              );
            })}
          </div>
        )}
      </div>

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
    </div>
  );
}
