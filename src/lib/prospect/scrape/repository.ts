/**
 * Repositório do job de scraping (Prospecção > Google Maps) — persistência no
 * PostgreSQL (Prisma). Claim atômico via `$queryRaw` + `FOR UPDATE SKIP
 * LOCKED`/compare-and-swap no WHERE, mesmo padrão de
 * `social-publications/repository.ts` (`claimDueJobs`/`claimOneJob`) — aqui
 * com um teto extra de concorrência PROCESSANDO por tenant dentro da própria
 * query de claim.
 *
 * O worker Python nunca fala com este arquivo nem com o Postgres — só chama
 * as rotas `api/internal/prospect/scrape-jobs/*`, que chamam estas funções.
 * Validação e deduplicação ficam aqui, em TypeScript: "backend é a
 * autoridade" também vale para o conteúdo que o worker devolve, que é
 * conteúdo de página de terceiro, não dado confiável por definição.
 */

import { Prisma } from "@prisma/client";
import type {
  ProspectCompany,
  ProspectScrapeJob,
  ProspectScrapeJobStatus,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { NotFoundError, ConflictError, ForbiddenError } from "@/lib/api";
import { canTransitionScrapeJobStatus } from "./status";
import {
  getTenantScrapePolicy,
  countTenantJobsThisMonth,
  countTenantScrapedCompaniesThisMonth,
} from "./policy";
import type { CreateScrapeJobInput, ScrapeResultInput } from "./validation";

const MAX_CONCURRENT_JOBS_PER_TENANT = Math.max(
  1,
  Number(process.env.PROSPECT_SCRAPE_MAX_CONCURRENT_PER_TENANT ?? 1),
);

// ---------------------------------------------------------------------------
// Helpers de normalização (locais ao arquivo, mesmo padrão de onlyDigits em
// crm/contacts/repository.ts e clientes/repository.ts — cada repositório tem
// o seu, não existe um util compartilhado no projeto).
// ---------------------------------------------------------------------------

function onlyDigits(v: string | null | undefined): string | null {
  if (!v) return null;
  const d = v.replace(/\D/g, "");
  return d.length ? d : null;
}

function normalizeEmail(v: string | null | undefined): string | null {
  const e = v?.trim().toLowerCase();
  return e ? e : null;
}

/** Host normalizado do site (sem protocolo/www) — chave de dedup, ver
 *  comentário de ProspectCompany.domain no schema. */
function normalizeDomain(website: string | null | undefined): string | null {
  if (!website?.trim()) return null;
  try {
    const withScheme = /^https?:\/\//i.test(website)
      ? website
      : `https://${website}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    return host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

function mergeEmails(
  existing: string[],
  primary: string | null,
  extra: string[],
): string[] {
  const set = new Set(existing);
  if (primary) set.add(primary);
  for (const e of extra) if (e) set.add(e.toLowerCase());
  return Array.from(set);
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface ScrapeJobDTO {
  id: string;
  tenantId: string;
  space: string;
  searchId: string;
  status: ProspectScrapeJobStatus;
  maxResults: number;
  skipEmails: boolean;
  timeoutSeconds: number;
  claimedAt: string | null;
  claimedBy: string | null;
  cancelRequestedAt: string | null;
  cancelledAt: string | null;
  resultCount: number;
  lastErrorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  requestedById: string | null;
  createdAt: string;
  updatedAt: string;
}

function toScrapeJobDTO(job: ProspectScrapeJob): ScrapeJobDTO {
  return {
    id: job.id,
    tenantId: job.tenantId,
    space: job.space,
    searchId: job.searchId,
    status: job.status,
    maxResults: job.maxResults,
    skipEmails: job.skipEmails,
    timeoutSeconds: job.timeoutSeconds,
    claimedAt: job.claimedAt?.toISOString() ?? null,
    claimedBy: job.claimedBy,
    cancelRequestedAt: job.cancelRequestedAt?.toISOString() ?? null,
    cancelledAt: job.cancelledAt?.toISOString() ?? null,
    resultCount: job.resultCount,
    lastErrorMessage: job.lastErrorMessage,
    startedAt: job.startedAt?.toISOString() ?? null,
    completedAt: job.completedAt?.toISOString() ?? null,
    requestedById: job.requestedById,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

/** O que o worker recebe ao reivindicar um job — job + filtros da pesquisa. */
export interface ScrapeJobClaimDTO extends ScrapeJobDTO {
  keyword: string;
  city: string;
  state: string | null;
  segment: string | null;
  category: string | null;
}

async function logJobEvent(input: {
  jobId: string;
  type: string;
  message?: string | null;
  payload?: unknown;
}): Promise<void> {
  await prisma.prospectScrapeJobEvent.create({
    data: {
      jobId: input.jobId,
      type: input.type,
      message: input.message ?? null,
      payload:
        input.payload === undefined
          ? Prisma.JsonNull
          : ((input.payload as Prisma.InputJsonValue) ?? Prisma.JsonNull),
    },
  });
}

async function logCompanyEvent(input: {
  companyId: string;
  type: string;
  message?: string | null;
  payload?: unknown;
}): Promise<void> {
  await prisma.prospectEvent.create({
    data: {
      companyId: input.companyId,
      type: input.type,
      message: input.message ?? null,
      payload:
        input.payload === undefined
          ? Prisma.JsonNull
          : ((input.payload as Prisma.InputJsonValue) ?? Prisma.JsonNull),
    },
  });
}

// ---------------------------------------------------------------------------
// Criação (painel, sessão) — cria/reusa a ProspectSearch e enfileira o job.
// ---------------------------------------------------------------------------

export async function createScrapeJob(
  input: CreateScrapeJobInput,
  userId?: string,
): Promise<ScrapeJobDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();

  const policy = await getTenantScrapePolicy(tenantId);
  if (!policy.enabled) {
    throw new ForbiddenError(
      "Prospecção por scraping está desativada para este tenant.",
    );
  }
  if (policy.monthlyJobLimit != null) {
    const used = await countTenantJobsThisMonth(tenantId);
    if (used >= policy.monthlyJobLimit) {
      throw new ForbiddenError(
        "Limite mensal de buscas de prospecção atingido.",
      );
    }
  }

  let maxResults = input.maxResults;
  if (policy.monthlyCompanyLimit != null) {
    const used = await countTenantScrapedCompaniesThisMonth(tenantId);
    const remaining = policy.monthlyCompanyLimit - used;
    if (remaining <= 0) {
      throw new ForbiddenError(
        "Limite mensal de empresas coletadas por scraping atingido.",
      );
    }
    maxResults = Math.min(maxResults, remaining);
  }

  const search = input.searchId
    ? await prisma.prospectSearch.findFirst({
        where: {
          id: input.searchId,
          tenantId,
          space,
          deletedAt: null,
        },
      })
    : null;
  if (input.searchId && !search) {
    throw new NotFoundError("Pesquisa não encontrada.");
  }

  const resolvedSearch =
    search ??
    (await prisma.prospectSearch.create({
      data: {
        tenantId,
        space,
        name: `${input.keyword} — ${input.city}`,
        keyword: input.keyword,
        city: input.city,
        state: input.state ?? null,
        segment: input.segment ?? null,
        category: input.category ?? null,
        source: "GOOGLE_MAPS_SCRAPER",
        createdById: userId ?? null,
      },
    }));

  const job = await prisma.prospectScrapeJob.create({
    data: {
      tenantId,
      space,
      searchId: resolvedSearch.id,
      maxResults,
      skipEmails: input.skipEmails,
      timeoutSeconds: input.timeoutSeconds,
      requestedById: userId ?? null,
    },
  });
  await logJobEvent({
    jobId: job.id,
    type: "created",
    message: `Job criado para "${resolvedSearch.keyword}" em ${resolvedSearch.city}.`,
  });
  return toScrapeJobDTO(job);
}

// ---------------------------------------------------------------------------
// Claim atômico — worker reivindica via /api/internal/prospect/scrape-jobs/claim
// ---------------------------------------------------------------------------

/**
 * Reivindica UM job AGENDADO, respeitando o teto de jobs PROCESSANDO
 * simultâneos por tenant (subquery HAVING COUNT). `FOR UPDATE SKIP LOCKED`
 * evita duas reivindicações concorrentes pegarem o mesmo job; o teto por
 * tenant é uma checagem best-effort sob claims sequenciais (o volume
 * esperado — um worker de cada vez — não justifica lock consultivo extra).
 */
export async function claimScrapeJob(input: {
  workerId: string;
}): Promise<ScrapeJobClaimDTO | null> {
  const rows = await prisma.$queryRaw<ProspectScrapeJob[]>(Prisma.sql`
    UPDATE "ProspectScrapeJob"
    SET status = 'PROCESSANDO',
        "claimedAt" = now(),
        "claimedBy" = ${input.workerId},
        "startedAt" = now(),
        "updatedAt" = now()
    WHERE id = (
      SELECT id FROM "ProspectScrapeJob"
      WHERE status = 'AGENDADO'
      AND "tenantId" NOT IN (
        SELECT "tenantId" FROM "ProspectScrapeJob"
        WHERE status = 'PROCESSANDO'
        GROUP BY "tenantId"
        HAVING COUNT(*) >= ${MAX_CONCURRENT_JOBS_PER_TENANT}
      )
      ORDER BY "createdAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *
  `);
  const job = rows[0];
  if (!job) return null;

  const search = await prisma.prospectSearch.findUniqueOrThrow({
    where: { id: job.searchId },
    select: {
      keyword: true,
      city: true,
      state: true,
      segment: true,
      category: true,
    },
  });

  // Cidade + UF na mesma string evita ambiguidade na busca (há cidade
  // homônima em mais de um estado) — só quando veio do seletor estruturado.
  // Modo manual (state null, ex.: busca fora do Brasil) e pesquisas antigas
  // sem state mantêm exatamente o comportamento de sempre: só a cidade.
  // Composto aqui (não em worker.py/scraper.py) para não tocar a lógica do
  // scraper nem a mecânica da fila — só o valor de um campo do DTO.
  const cityForQuery = search.state
    ? `${search.city ?? ""} - ${search.state}`
    : (search.city ?? "");

  // Loga a query real (útil pra diagnosticar "job roda mas não acha nada"
  // sem precisar ir atrás do log stdout do worker) — nunca contém segredo,
  // só palavra-chave/cidade que o próprio usuário digitou no formulário.
  await logJobEvent({
    jobId: job.id,
    type: "claimed",
    message: `Reivindicado por ${input.workerId} — query: "${search.keyword} ${cityForQuery}".`,
    payload: {
      workerId: input.workerId,
      keyword: search.keyword,
      city: cityForQuery,
    },
  });

  return {
    ...toScrapeJobDTO(job),
    keyword: search.keyword ?? "",
    city: cityForQuery,
    state: search.state,
    segment: search.segment,
    category: search.category,
  };
}

async function requireClaimedJob(
  jobId: string,
  workerId: string,
): Promise<ProspectScrapeJob> {
  const job = await prisma.prospectScrapeJob.findUnique({
    where: { id: jobId },
  });
  if (!job) throw new NotFoundError("Job não encontrado.");
  if (job.status === "PROCESSANDO" && job.claimedBy !== workerId) {
    // Job pertence a outra instância/tentativa de worker (ex.: reaper já
    // devolveu este job pra fila e outro worker reivindicou de novo).
    throw new ConflictError(
      "Job reivindicado por outro worker — descarte este lote.",
    );
  }
  return job;
}

// ---------------------------------------------------------------------------
// Resultados — worker envia em lote via .../scrape-jobs/:id/results
// ---------------------------------------------------------------------------

export async function appendScrapeResults(
  jobId: string,
  workerId: string,
  empresas: ScrapeResultInput[],
): Promise<{ created: number; merged: number }> {
  const job = await requireClaimedJob(jobId, workerId);
  if (job.status !== "PROCESSANDO") {
    throw new ConflictError("Job não está em processamento.");
  }

  let created = 0;
  let merged = 0;

  for (const empresa of empresas) {
    const domain = normalizeDomain(empresa.website);
    const phone = onlyDigits(empresa.phone);
    const email = normalizeEmail(empresa.email);
    const cnpj = onlyDigits(empresa.cnpj);

    // Camada 1 — mesmo conector já trouxe este place id antes (@@unique).
    let existing: ProspectCompany | null =
      await prisma.prospectCompany.findUnique({
        where: {
          tenantId_source_externalId: {
            tenantId: job.tenantId,
            source: "GOOGLE_MAPS_SCRAPER",
            externalId: empresa.externalId,
          },
        },
      });

    // Camada 2 — mesma empresa vinda de outra origem/pesquisa: CNPJ, domínio,
    // telefone ou e-mail já cadastrados no tenant+espaço (decisão 7 do doc).
    if (!existing) {
      const or: Prisma.ProspectCompanyWhereInput[] = [];
      if (cnpj) or.push({ cnpj });
      if (domain) or.push({ domain });
      if (phone) or.push({ phone });
      if (email) or.push({ email });
      if (or.length > 0) {
        existing = await prisma.prospectCompany.findFirst({
          where: {
            tenantId: job.tenantId,
            space: job.space,
            deletedAt: null,
            OR: or,
          },
        });
      }
    }

    if (existing) {
      await prisma.prospectCompany.update({
        where: { id: existing.id },
        data: {
          // Só complementa campos vazios — nunca sobrescreve dado já
          // presente (mesmo espírito de findOrCreatePublicClient).
          address: existing.address ?? empresa.address ?? undefined,
          city: existing.city ?? empresa.city ?? undefined,
          state: existing.state ?? empresa.state ?? undefined,
          zipCode: existing.zipCode ?? empresa.zipCode ?? undefined,
          phone: existing.phone ?? phone ?? undefined,
          email: existing.email ?? email ?? undefined,
          website: existing.website ?? empresa.website ?? undefined,
          domain: existing.domain ?? domain ?? undefined,
          rating: existing.rating ?? empresa.rating ?? undefined,
          reviewCount: existing.reviewCount ?? empresa.reviewCount ?? undefined,
          emails: {
            set: mergeEmails(existing.emails, email, empresa.emails ?? []),
          },
        },
      });
      await logCompanyEvent({
        companyId: existing.id,
        type: "scrape_merged",
        message: `Encontrada novamente via job de scraping ${job.id}.`,
      });
      merged += 1;
    } else {
      const company = await prisma.prospectCompany.create({
        data: {
          tenantId: job.tenantId,
          space: job.space,
          searchId: job.searchId,
          source: "GOOGLE_MAPS_SCRAPER",
          externalId: empresa.externalId,
          name: empresa.name,
          legalName: empresa.legalName ?? null,
          tradeName: empresa.tradeName ?? null,
          cnpj: cnpj,
          category: empresa.category ?? null,
          address: empresa.address ?? null,
          city: empresa.city ?? null,
          state: empresa.state ?? null,
          zipCode: empresa.zipCode ?? null,
          latitude: empresa.latitude ?? null,
          longitude: empresa.longitude ?? null,
          phone,
          email,
          emails: mergeEmails([], email, empresa.emails ?? []),
          website: empresa.website ?? null,
          domain,
          rating: empresa.rating ?? null,
          reviewCount: empresa.reviewCount ?? null,
          openingHours: (empresa.openingHours ?? undefined) as
            | Prisma.InputJsonValue
            | undefined,
          status: "COLETADA",
        },
      });
      await logCompanyEvent({
        companyId: company.id,
        type: "coletada",
        message: `Coletada via Google Maps (job ${job.id}).`,
      });
      created += 1;
    }
  }

  await prisma.prospectScrapeJob.update({
    where: { id: job.id },
    data: { resultCount: { increment: created + merged } },
  });
  await logJobEvent({
    jobId: job.id,
    type: "results_appended",
    message: `${created} nova(s), ${merged} já conhecida(s).`,
    payload: { created, merged },
  });

  return { created, merged };
}

// ---------------------------------------------------------------------------
// Heartbeat — worker chama entre empresas; resposta diz se deve parar.
// ---------------------------------------------------------------------------

export async function heartbeatScrapeJob(
  jobId: string,
  workerId: string,
): Promise<{ cancelRequested: boolean }> {
  const job = await requireClaimedJob(jobId, workerId);
  if (job.status !== "PROCESSANDO") {
    throw new ConflictError("Job não está em processamento.");
  }
  await logJobEvent({ jobId: job.id, type: "heartbeat" });
  return { cancelRequested: job.cancelRequestedAt != null };
}

// ---------------------------------------------------------------------------
// Callbacks do worker — complete / failed / cancelled
// ---------------------------------------------------------------------------

async function finishSearchStats(searchId: string, resultCount: number) {
  await prisma.prospectSearch.update({
    where: { id: searchId },
    data: { lastRunAt: new Date(), lastRunCount: resultCount },
  });
}

export async function completeScrapeJob(
  jobId: string,
  workerId: string,
): Promise<ScrapeJobDTO> {
  const job = await requireClaimedJob(jobId, workerId);
  if (!canTransitionScrapeJobStatus(job.status, "complete")) {
    throw new ConflictError("Job não está em processamento.");
  }
  const updated = await prisma.prospectScrapeJob.update({
    where: { id: job.id },
    data: { status: "CONCLUIDO", completedAt: new Date() },
  });
  await finishSearchStats(job.searchId, updated.resultCount);
  await logJobEvent({ jobId: job.id, type: "completed" });
  return toScrapeJobDTO(updated);
}

export async function failScrapeJob(
  jobId: string,
  workerId: string,
  message: string,
): Promise<ScrapeJobDTO> {
  const job = await requireClaimedJob(jobId, workerId);
  if (!canTransitionScrapeJobStatus(job.status, "fail")) {
    throw new ConflictError("Job não está em processamento.");
  }
  const updated = await prisma.prospectScrapeJob.update({
    where: { id: job.id },
    data: {
      status: "FALHA",
      completedAt: new Date(),
      lastErrorMessage: message.slice(0, 2000),
    },
  });
  await logJobEvent({ jobId: job.id, type: "failed", message });
  return toScrapeJobDTO(updated);
}

/** O worker confirma que interrompeu a coleta por causa de um cancelRequested. */
export async function acknowledgeCancelScrapeJob(
  jobId: string,
  workerId: string,
): Promise<ScrapeJobDTO> {
  const job = await requireClaimedJob(jobId, workerId);
  if (!canTransitionScrapeJobStatus(job.status, "cancel")) {
    throw new ConflictError("Job não pode mais ser cancelado.");
  }
  const updated = await prisma.prospectScrapeJob.update({
    where: { id: job.id },
    data: {
      status: "CANCELADO",
      cancelledAt: new Date(),
      completedAt: new Date(),
    },
  });
  await finishSearchStats(job.searchId, updated.resultCount);
  await logJobEvent({ jobId: job.id, type: "cancelled" });
  return toScrapeJobDTO(updated);
}

// ---------------------------------------------------------------------------
// Cancelamento pedido pelo usuário (painel, sessão)
// ---------------------------------------------------------------------------

export async function requestCancelScrapeJob(
  jobId: string,
  userId?: string,
): Promise<ScrapeJobDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const job = await prisma.prospectScrapeJob.findFirst({
    where: { id: jobId, tenantId, space },
  });
  if (!job) throw new NotFoundError("Job não encontrado.");
  if (!canTransitionScrapeJobStatus(job.status, "cancel")) {
    throw new ConflictError("Job já foi concluído, falhou ou foi cancelado.");
  }

  // Nunca foi reivindicado — cancela na hora, sem esperar o worker.
  if (job.status === "AGENDADO") {
    const updated = await prisma.prospectScrapeJob.update({
      where: { id: job.id },
      data: {
        status: "CANCELADO",
        cancelRequestedAt: new Date(),
        cancelledAt: new Date(),
        completedAt: new Date(),
      },
    });
    await logJobEvent({
      jobId: job.id,
      type: "cancelled",
      message: `Cancelado antes de iniciar por ${userId ?? "usuário"}.`,
    });
    return toScrapeJobDTO(updated);
  }

  // Em processamento — só sinaliza; o worker confere no próximo heartbeat e
  // chama acknowledgeCancelScrapeJob quando efetivamente parar.
  const updated = await prisma.prospectScrapeJob.update({
    where: { id: job.id },
    data: { cancelRequestedAt: new Date() },
  });
  await logJobEvent({
    jobId: job.id,
    type: "cancel_requested",
    message: `Cancelamento pedido por ${userId ?? "usuário"}.`,
  });
  return toScrapeJobDTO(updated);
}

// ---------------------------------------------------------------------------
// Leitura (painel)
// ---------------------------------------------------------------------------

export async function getScrapeJob(id: string): Promise<ScrapeJobDTO | null> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const job = await prisma.prospectScrapeJob.findFirst({
    where: { id, tenantId, space },
  });
  return job ? toScrapeJobDTO(job) : null;
}

/** DTO da listagem (painel) — inclui keyword/cidade/UF da ProspectSearch via
 *  join, pra lista de buscas não mostrar só status + contagem (a pesquisa em
 *  si não muda depois de criada, então isto é sempre a mesma que gerou o job). */
export interface ScrapeJobListItemDTO extends ScrapeJobDTO {
  keyword: string;
  city: string;
  state: string | null;
}

export async function listScrapeJobs(
  filters: {
    searchId?: string;
  } = {},
): Promise<ScrapeJobListItemDTO[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const jobs = await prisma.prospectScrapeJob.findMany({
    where: {
      tenantId,
      space,
      ...(filters.searchId ? { searchId: filters.searchId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      search: { select: { keyword: true, city: true, state: true } },
    },
  });
  return jobs.map((job) => ({
    ...toScrapeJobDTO(job),
    keyword: job.search.keyword ?? "",
    city: job.search.city ?? "",
    state: job.search.state,
  }));
}

// ---------------------------------------------------------------------------
// Resultados coletados (painel) — listagem pra seleção/importação pro CRM.
// ---------------------------------------------------------------------------

export interface ScrapeCompanyDTO {
  id: string;
  searchId: string | null;
  name: string;
  cnpj: string | null;
  category: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  emails: string[];
  website: string | null;
  rating: number | null;
  reviewCount: number | null;
  status: string;
  convertedClientId: string | null;
  createdAt: string;
}

export async function listScrapeCompanies(filters: {
  jobId?: string;
  searchId?: string;
}): Promise<ScrapeCompanyDTO[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();

  let searchId = filters.searchId;
  if (filters.jobId) {
    const job = await prisma.prospectScrapeJob.findFirst({
      where: { id: filters.jobId, tenantId, space },
      select: { searchId: true },
    });
    if (!job) throw new NotFoundError("Job não encontrado.");
    searchId = job.searchId;
  }

  const companies = await prisma.prospectCompany.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      source: "GOOGLE_MAPS_SCRAPER",
      ...(searchId ? { searchId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  return companies.map((c) => ({
    id: c.id,
    searchId: c.searchId,
    name: c.name,
    cnpj: c.cnpj,
    category: c.category,
    address: c.address,
    city: c.city,
    state: c.state,
    phone: c.phone,
    email: c.email,
    emails: c.emails,
    website: c.website,
    rating: c.rating ? Number(c.rating) : null,
    reviewCount: c.reviewCount,
    status: c.status,
    convertedClientId: c.convertedClientId,
    createdAt: c.createdAt.toISOString(),
  }));
}

// ---------------------------------------------------------------------------
// Reaper — cron (api/cron/prospect-scrape-reaper), x-cron-secret
// ---------------------------------------------------------------------------

/**
 * Jobs PROCESSANDO cujo worker não respondeu (crash, container morto) além
 * do timeout combinado + margem de segurança são liberados — nunca ficam
 * PROCESSANDO pra sempre bloqueando o teto de concorrência do tenant. Um job
 * que já tinha cancelamento pedido (`cancelRequestedAt`) mas cujo worker
 * morreu antes de confirmar vira CANCELADO, não FALHA — o pedido do usuário
 * é a causa real do término, não um erro do worker.
 */
export async function reapStaleScrapeJobs(graceSeconds = 60): Promise<number> {
  const rows = await prisma.$queryRaw<
    {
      id: string;
      searchId: string;
      resultCount: number;
      cancelRequestedAt: Date | null;
    }[]
  >(Prisma.sql`
    UPDATE "ProspectScrapeJob"
    SET status = (CASE WHEN "cancelRequestedAt" IS NOT NULL THEN 'CANCELADO' ELSE 'FALHA' END)::"ProspectScrapeJobStatus",
        "cancelledAt" = CASE WHEN "cancelRequestedAt" IS NOT NULL THEN now() ELSE "cancelledAt" END,
        "completedAt" = now(),
        "lastErrorMessage" = CASE
          WHEN "cancelRequestedAt" IS NULL
          THEN 'Job expirou: worker não respondeu dentro do timeout configurado.'
          ELSE "lastErrorMessage"
        END,
        "updatedAt" = now()
    WHERE status = 'PROCESSANDO'
      AND "claimedAt" IS NOT NULL
      AND "claimedAt" + ("timeoutSeconds" + ${graceSeconds}) * interval '1 second' < now()
    RETURNING id, "searchId", "resultCount", "cancelRequestedAt"
  `);
  for (const row of rows) {
    await finishSearchStats(row.searchId, row.resultCount);
    await logJobEvent({
      jobId: row.id,
      type: row.cancelRequestedAt ? "cancelled" : "failed",
      message: row.cancelRequestedAt
        ? "Reaper: cancelamento confirmado (worker não respondeu)."
        : "Reaper: timeout.",
    });
  }
  return rows.length;
}
