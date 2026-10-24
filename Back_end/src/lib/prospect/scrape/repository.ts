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
import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { NotFoundError, ConflictError, ForbiddenError } from "@backend/lib/api";
import { logError } from "@backend/lib/observability/logger";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { canTransitionScrapeJobStatus } from "./status";
import {
  canonicalPhoneDigits,
  googleMapsPlaceId,
  normalizeDomain,
} from "./company-identity";
import {
  getTenantScrapePolicy,
  countTenantJobsThisMonth,
  countTenantScrapedCompaniesThisMonth,
} from "./policy";
import {
  scrapeMetricsSchema,
  type CreateScrapeJobInput,
  type ScrapeMetrics,
  type ScrapeResultInput,
} from "./validation";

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
  enrich: boolean;
  timeoutSeconds: number;
  claimedAt: string | null;
  claimedBy: string | null;
  cancelRequestedAt: string | null;
  cancelledAt: string | null;
  resultCount: number;
  metrics: ScrapeMetrics | null;
  lastErrorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  requestedById: string | null;
  createdAt: string;
  updatedAt: string;
}

function metricsFromPayload(payload: Prisma.JsonValue | null | undefined) {
  const parsed = scrapeMetricsSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

function toScrapeJobDTO(
  job: ProspectScrapeJob,
  metrics: ScrapeMetrics | null = null,
): ScrapeJobDTO {
  return {
    id: job.id,
    tenantId: job.tenantId,
    space: job.space,
    searchId: job.searchId,
    status: job.status,
    maxResults: job.maxResults,
    skipEmails: job.skipEmails,
    enrich: job.enrich,
    timeoutSeconds: job.timeoutSeconds,
    claimedAt: job.claimedAt?.toISOString() ?? null,
    claimedBy: job.claimedBy,
    cancelRequestedAt: job.cancelRequestedAt?.toISOString() ?? null,
    cancelledAt: job.cancelledAt?.toISOString() ?? null,
    resultCount: job.resultCount,
    metrics,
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
      enrich: input.enrich,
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

/** Campos que participam de proveniência (seção 3 do plano) — os únicos
 *  nomes que `appendScrapeResults` reconhece; uma chave desconhecida em
 *  `empresa.sources` (o worker manda um payload não confiado cegamente) é
 *  simplesmente ignorada, nunca rejeita o lote. */
const PROVENANCE_FIELDS = [
  "name",
  "address",
  "mapsUrl",
  "website",
  "phone",
  "email",
  "whatsapp",
  "cnpj",
  "instagram",
  "facebook",
  "linkedin",
  "youtube",
  "legalName",
  "tradeName",
  "description",
  "category",
  "rating",
  "reviewCount",
  "openingHours",
  "latitude",
  "longitude",
  "street",
  "number",
  "neighborhood",
  "city",
  "state",
  "zipCode",
] as const;

/**
 * Proveniência por campo pro `ProspectEvent.payload.sources` — só inclui um
 * campo quando ele: (a) tem valor final não-vazio (nunca grava source pra
 * campo null); e (b) mudou de ausente pra presente NESTA operação — numa
 * criação, `previous` é `null` então qualquer campo preenchido conta; num
 * merge, só conta se `previous[field]` estava vazio (nunca reatribui
 * proveniência de um dado que já existia e não foi sobrescrito, mesmo que
 * o worker tenha mandado uma origem pra ele).
 */
function provenanceFromSources(
  finalValues: Record<string, unknown>,
  previousValues: Record<string, unknown> | null,
  sources: Record<string, string> | undefined,
): Record<string, string> {
  if (!sources) return {};
  const result: Record<string, string> = {};
  for (const field of PROVENANCE_FIELDS) {
    const hasFinalValue = Boolean(finalValues[field]);
    const isNew = previousValues ? !previousValues[field] : true;
    if (hasFinalValue && isNew && sources[field]) {
      result[field] = sources[field];
    }
  }
  return result;
}

function scrapeEvidencePayload(
  sources: Record<string, string>,
  checked: ScrapeResultInput["checked"],
): Prisma.InputJsonObject | undefined {
  const hasSources = Object.keys(sources).length > 0;
  const hasChecked = Boolean(checked && Object.keys(checked).length > 0);
  if (!hasSources && !hasChecked) return undefined;
  return {
    ...(hasSources ? { sources } : {}),
    ...(hasChecked ? { checked: checked! } : {}),
  };
}

/** Telefone sem máscara e sem DDI 55, calculado no banco — o CRM grava
 *  telefone com máscara ou texto livre. Mesma regra de
 *  `canonicalPhoneDigits`. `column` é sempre um nome fixo deste arquivo,
 *  nunca entrada externa. */
function canonicalPhoneSql(column: string): Prisma.Sql {
  const d = `regexp_replace(coalesce(${column}, ''), '[^0-9]', '', 'g')`;
  return Prisma.raw(
    `(CASE WHEN length(${d}) IN (12, 13) AND left(${d}, 2) = '55' THEN substr(${d}, 3) ELSE ${d} END)`,
  );
}

/** Host do site gravado no CRM (sem protocolo/`www`), calculado no banco. */
const CLIENT_DOMAIN_SQL = Prisma.raw(
  `substring(lower(coalesce("website", '')) from '^(?:[a-z][a-z0-9+.-]*://)?(?:www[.])?([^/:?#[:space:]]+)')`,
);

/**
 * Camada 0 da deduplicação: a empresa já está no CRM? Procura Client e
 * CrmContact (que pode existir sem empresa) do mesmo tenant+espaço, não
 * excluídos, por qualquer sinal forte — ID do lugar no Maps, CNPJ, e-mail,
 * telefone/WhatsApp ou domínio do site próprio. Sinais compartilhados
 * (rede social, 0800) já chegam aqui como ausentes. Devolve o id
 * encontrado (cliente, ou contato sem cliente) ou `null`.
 */
async function findCrmMatch(
  tenantId: string,
  space: string,
  empresa: ScrapeResultInput,
): Promise<string | null> {
  const placeId = googleMapsPlaceId(empresa.externalId);
  const cnpj = onlyDigits(empresa.cnpj);
  const domain = normalizeDomain(empresa.website);
  const emails = [
    ...new Set(
      [empresa.email, ...(empresa.emails ?? [])]
        .map((e) => normalizeEmail(e))
        .filter((e): e is string => Boolean(e)),
    ),
  ];
  const phones = [
    ...new Set(
      [empresa.phone, empresa.whatsapp]
        .map((p) => canonicalPhoneDigits(p))
        .filter((p): p is string => Boolean(p)),
    ),
  ];

  const clientConds: Prisma.Sql[] = [];
  const contactConds: Prisma.Sql[] = [];
  if (placeId) clientConds.push(Prisma.sql`"googleMapsPlaceId" = ${placeId}`);
  if (cnpj) {
    clientConds.push(
      Prisma.sql`regexp_replace(coalesce("cpfCnpj", ''), '[^0-9]', '', 'g') = ${cnpj}`,
    );
  }
  if (domain) clientConds.push(Prisma.sql`${CLIENT_DOMAIN_SQL} = ${domain}`);
  if (emails.length > 0) {
    clientConds.push(Prisma.sql`lower("email") = ANY(${emails}::text[])`);
    contactConds.push(Prisma.sql`lower("email") = ANY(${emails}::text[])`);
  }
  if (phones.length > 0) {
    for (const column of [`"phone"`, `"whatsapp"`]) {
      clientConds.push(
        Prisma.sql`${canonicalPhoneSql(column)} = ANY(${phones}::text[])`,
      );
    }
    for (const column of [`"phone"`, `"phoneSecondary"`, `"whatsapp"`]) {
      contactConds.push(
        Prisma.sql`${canonicalPhoneSql(column)} = ANY(${phones}::text[])`,
      );
    }
  }

  const queries: Prisma.Sql[] = [];
  if (clientConds.length > 0) {
    queries.push(Prisma.sql`
      SELECT "id" FROM "Client"
      WHERE "tenantId" = ${tenantId} AND "space" = ${space}
        AND "deletedAt" IS NULL
        AND (${Prisma.join(clientConds, " OR ")})`);
  }
  if (contactConds.length > 0) {
    queries.push(Prisma.sql`
      SELECT coalesce("clientId", "id") AS "id" FROM "CrmContact"
      WHERE "tenantId" = ${tenantId} AND "space" = ${space}
        AND "deletedAt" IS NULL
        AND (${Prisma.join(contactConds, " OR ")})`);
  }
  if (queries.length === 0) return null;

  const rows = await prisma.$queryRaw<{ id: string }[]>(
    Prisma.sql`${Prisma.join(queries, " UNION ALL ")} LIMIT 1`,
  );
  return rows[0]?.id ?? null;
}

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
  const companyIds: string[] = [];
  // Já no CRM: não vira prospecção nem conta para maxResults — o worker
  // trata `created + merged = 0` como repetida e segue para a próxima.
  const crmMatchIds: string[] = [];
  // Dois place ids podem cair na mesma identidade de negócio por domínio,
  // CNPJ, telefone ou e-mail. Só a primeira associação dentro deste job
  // conta para maxResults/resultCount.
  const previousResultEvents = await prisma.prospectScrapeJobEvent.findMany({
    where: { jobId: job.id, type: "results_appended" },
    select: { payload: true },
  });
  const knownJobCompanyIds = new Set(
    previousResultEvents.flatMap((event) => {
      if (!event.payload || typeof event.payload !== "object") return [];
      const value = (event.payload as Record<string, unknown>).companyIds;
      return Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string")
        : [];
    }),
  );

  // Campos opcionais que a validação descartou por formato inválido — só o
  // nome e quantas vezes, nunca o valor (ver `appendScrapeResultsSchema`).
  const droppedFields: Record<string, number> = {};
  for (const empresa of empresas) {
    for (const field of empresa.droppedFields ?? []) {
      droppedFields[field] = (droppedFields[field] ?? 0) + 1;
    }
  }

  for (const empresa of empresas) {
    // Camada 0 — a empresa já é cliente/contato no CRM.
    const crmMatch = await findCrmMatch(job.tenantId, job.space, empresa);
    if (crmMatch) {
      crmMatchIds.push(crmMatch);
      continue;
    }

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
      // 0800 e número sem DDD são de rede/franquia inteira, não de uma empresa.
      if (phone && canonicalPhoneDigits(phone)) or.push({ phone });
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
      const updated = await prisma.prospectCompany.update({
        where: { id: existing.id },
        data: {
          // Só complementa campos vazios — nunca sobrescreve dado já
          // presente (mesmo espírito de findOrCreatePublicClient).
          legalName: existing.legalName ?? empresa.legalName ?? undefined,
          tradeName: existing.tradeName ?? empresa.tradeName ?? undefined,
          cnpj: existing.cnpj ?? cnpj ?? undefined,
          category: existing.category ?? empresa.category ?? undefined,
          description: existing.description ?? empresa.description ?? undefined,
          mapsUrl: existing.mapsUrl ?? empresa.mapsUrl ?? undefined,
          address: existing.address ?? empresa.address ?? undefined,
          street: existing.street ?? empresa.street ?? undefined,
          number: existing.number ?? empresa.number ?? undefined,
          complement: existing.complement ?? empresa.complement ?? undefined,
          neighborhood:
            existing.neighborhood ?? empresa.neighborhood ?? undefined,
          city: existing.city ?? empresa.city ?? undefined,
          state: existing.state ?? empresa.state ?? undefined,
          zipCode: existing.zipCode ?? empresa.zipCode ?? undefined,
          latitude: existing.latitude ?? empresa.latitude ?? undefined,
          longitude: existing.longitude ?? empresa.longitude ?? undefined,
          phone: existing.phone ?? phone ?? undefined,
          // whatsapp só vem preenchido do worker quando confirmado (link
          // wa.me) — o mesmo "não sobrescreve" vale aqui.
          whatsapp: existing.whatsapp ?? empresa.whatsapp ?? undefined,
          email: existing.email ?? email ?? undefined,
          website: existing.website ?? empresa.website ?? undefined,
          domain: existing.domain ?? domain ?? undefined,
          instagram: existing.instagram ?? empresa.instagram ?? undefined,
          facebook: existing.facebook ?? empresa.facebook ?? undefined,
          linkedin: existing.linkedin ?? empresa.linkedin ?? undefined,
          youtube: existing.youtube ?? empresa.youtube ?? undefined,
          rating: existing.rating ?? empresa.rating ?? undefined,
          reviewCount: existing.reviewCount ?? empresa.reviewCount ?? undefined,
          openingHours: existing.openingHours
            ? undefined
            : ((empresa.openingHours ?? undefined) as
                | Prisma.InputJsonValue
                | undefined),
          emails: {
            set: mergeEmails(existing.emails, email, empresa.emails ?? []),
          },
        },
      });
      const mergeProvenance = provenanceFromSources(
        updated,
        existing,
        empresa.sources,
      );
      await logCompanyEvent({
        companyId: existing.id,
        type: "scrape_merged",
        message: `Encontrada novamente via job de scraping ${job.id}.`,
        payload: scrapeEvidencePayload(mergeProvenance, empresa.checked),
      });
      if (!knownJobCompanyIds.has(existing.id)) {
        knownJobCompanyIds.add(existing.id);
        companyIds.push(existing.id);
        merged += 1;
      }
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
          description: empresa.description ?? null,
          mapsUrl: empresa.mapsUrl ?? null,
          address: empresa.address ?? null,
          street: empresa.street ?? null,
          number: empresa.number ?? null,
          complement: empresa.complement ?? null,
          neighborhood: empresa.neighborhood ?? null,
          city: empresa.city ?? null,
          state: empresa.state ?? null,
          zipCode: empresa.zipCode ?? null,
          latitude: empresa.latitude ?? null,
          longitude: empresa.longitude ?? null,
          phone,
          whatsapp: empresa.whatsapp ?? null,
          email,
          emails: mergeEmails([], email, empresa.emails ?? []),
          website: empresa.website ?? null,
          domain,
          instagram: empresa.instagram ?? null,
          facebook: empresa.facebook ?? null,
          linkedin: empresa.linkedin ?? null,
          youtube: empresa.youtube ?? null,
          rating: empresa.rating ?? null,
          reviewCount: empresa.reviewCount ?? null,
          openingHours: (empresa.openingHours ?? undefined) as
            | Prisma.InputJsonValue
            | undefined,
          status: "COLETADA",
        },
      });
      const createProvenance = provenanceFromSources(
        company,
        null,
        empresa.sources,
      );
      await logCompanyEvent({
        companyId: company.id,
        type: "coletada",
        message: `Coletada via Google Maps (job ${job.id}).`,
        payload: scrapeEvidencePayload(createProvenance, empresa.checked),
      });
      companyIds.push(company.id);
      knownJobCompanyIds.add(company.id);
      created += 1;
    }
  }

  if (created + merged > 0) {
    await prisma.prospectScrapeJob.update({
      where: { id: job.id },
      data: { resultCount: { increment: created + merged } },
    });
  }
  await logJobEvent({
    jobId: job.id,
    type: "results_appended",
    message:
      crmMatchIds.length > 0
        ? `${created} nova(s), ${merged} já conhecida(s), ${crmMatchIds.length} já no CRM.`
        : `${created} nova(s), ${merged} já conhecida(s).`,
    payload: {
      created,
      merged,
      companyIds,
      ...(crmMatchIds.length > 0 ? { crmMatchIds } : {}),
      ...(Object.keys(droppedFields).length > 0 ? { droppedFields } : {}),
    },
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
  metrics?: ScrapeMetrics,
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
  await logJobEvent({ jobId: job.id, type: "completed", payload: metrics });
  return toScrapeJobDTO(updated, metrics ?? null);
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
  await logError({
    scope: "prospect.scrape.worker",
    action: "job_failed",
    message: `Falha no worker de prospecção: ${message}`,
    requestId: job.id,
    tenantId: job.tenantId,
    space: job.space,
    metadata: {
      jobId: job.id,
      searchId: job.searchId,
      resultCount: updated.resultCount,
    },
  });
  return toScrapeJobDTO(updated);
}

/** O worker confirma que interrompeu a coleta por causa de um cancelRequested. */
export async function acknowledgeCancelScrapeJob(
  jobId: string,
  workerId: string,
  metrics?: ScrapeMetrics,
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
  await logJobEvent({ jobId: job.id, type: "cancelled", payload: metrics });
  return toScrapeJobDTO(updated, metrics ?? null);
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
    include: {
      events: {
        where: { type: { in: ["completed", "cancelled"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { payload: true },
      },
    },
  });
  return job
    ? toScrapeJobDTO(job, metricsFromPayload(job.events[0]?.payload))
    : null;
}

/** DTO da listagem (painel) — inclui keyword/cidade/UF da ProspectSearch via
 *  join, pra lista de buscas não mostrar só status + contagem (a pesquisa em
 *  si não muda depois de criada, então isto é sempre a mesma que gerou o job). */
export interface ScrapeJobListItemDTO extends ScrapeJobDTO {
  keyword: string;
  city: string;
  state: string | null;
}

/** Itens por página nas listagens do painel (Buscas e Histórico de pesquisas).
 *  Antes havia só um teto fixo (50 buscas / 100 pesquisas) e as mais antigas
 *  sumiam da tela sem como chegar nelas. */
export const PROSPECT_LIST_PAGE_SIZE = 20;

/** Página pedida (1, 2, …); valor inválido vira 1. */
function listPage(page: number | undefined): number {
  return Math.max(1, Math.floor(page ?? 1) || 1);
}

export interface ScrapeJobListPage {
  jobs: ScrapeJobListItemDTO[];
  total: number;
  page: number;
  pageSize: number;
}

export async function listScrapeJobs(
  filters: {
    searchId?: string;
    page?: number;
  } = {},
): Promise<ScrapeJobListPage> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const page = listPage(filters.page);
  const where = {
    tenantId,
    space,
    ...(filters.searchId ? { searchId: filters.searchId } : {}),
  };
  const [total, jobs] = await Promise.all([
    prisma.prospectScrapeJob.count({ where }),
    prisma.prospectScrapeJob.findMany({
      where,
      // `id` desempata buscas criadas no mesmo instante: sem isso a mesma
      // busca poderia aparecer em duas páginas (ou em nenhuma).
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PROSPECT_LIST_PAGE_SIZE,
      take: PROSPECT_LIST_PAGE_SIZE,
      include: {
        search: { select: { keyword: true, city: true, state: true } },
        events: {
          where: { type: { in: ["completed", "cancelled"] } },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { payload: true },
        },
      },
    }),
  ]);
  return {
    jobs: jobs.map((job) => ({
      ...toScrapeJobDTO(job, metricsFromPayload(job.events[0]?.payload)),
      keyword: job.search.keyword ?? "",
      city: job.search.city ?? "",
      state: job.search.state,
    })),
    total,
    page,
    pageSize: PROSPECT_LIST_PAGE_SIZE,
  };
}

// ---------------------------------------------------------------------------
// Resultados coletados (painel) — listagem pra seleção/importação pro CRM.
// ---------------------------------------------------------------------------

export interface ScrapeCompanyDTO {
  id: string;
  searchId: string | null;
  name: string;
  legalName: string | null;
  tradeName: string | null;
  cnpj: string | null;
  category: string | null;
  description: string | null;
  mapsUrl: string | null;
  address: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  /** Só preenchido quando confirmado (link wa.me) — ver import.ts. */
  whatsapp: string | null;
  email: string | null;
  emails: string[];
  website: string | null;
  instagram: string | null;
  facebook: string | null;
  linkedin: string | null;
  youtube: string | null;
  rating: number | null;
  reviewCount: number | null;
  openingHours: unknown;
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
  let jobCompanyIds: string[] | null = null;
  if (filters.jobId) {
    const job = await prisma.prospectScrapeJob.findFirst({
      where: { id: filters.jobId, tenantId, space },
      select: { searchId: true },
    });
    if (!job) throw new NotFoundError("Job não encontrado.");
    searchId = job.searchId;

    const events = await prisma.prospectScrapeJobEvent.findMany({
      where: { jobId: filters.jobId, type: "results_appended" },
      orderBy: { createdAt: "asc" },
      select: { payload: true },
    });
    const ids = events.flatMap((event) => {
      if (!event.payload || typeof event.payload !== "object") return [];
      const value = (event.payload as Record<string, unknown>).companyIds;
      return Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string")
        : [];
    });
    if (ids.length > 0) jobCompanyIds = Array.from(new Set(ids));
  }

  const companies = await prisma.prospectCompany.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      source: "GOOGLE_MAPS_SCRAPER",
      ...(jobCompanyIds
        ? { id: { in: jobCompanyIds } }
        : searchId
          ? { searchId }
          : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  return companies.map((c) => ({
    id: c.id,
    searchId: c.searchId,
    name: c.name,
    legalName: c.legalName,
    tradeName: c.tradeName,
    cnpj: c.cnpj,
    category: c.category,
    description: c.description,
    mapsUrl: c.mapsUrl,
    address: c.address,
    street: c.street,
    number: c.number,
    complement: c.complement,
    neighborhood: c.neighborhood,
    city: c.city,
    state: c.state,
    zipCode: c.zipCode,
    latitude: c.latitude ? Number(c.latitude) : null,
    longitude: c.longitude ? Number(c.longitude) : null,
    phone: c.phone,
    whatsapp: c.whatsapp,
    email: c.email,
    emails: c.emails,
    website: c.website,
    instagram: c.instagram,
    facebook: c.facebook,
    linkedin: c.linkedin,
    youtube: c.youtube,
    rating: c.rating ? Number(c.rating) : null,
    reviewCount: c.reviewCount,
    openingHours: c.openingHours,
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
      tenantId: string;
      space: string;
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
    RETURNING id, "searchId", "tenantId", "space", "resultCount", "cancelRequestedAt"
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
    if (!row.cancelRequestedAt) {
      await logError({
        scope: "prospect.scrape.worker",
        action: "job_stale",
        message:
          "Worker de prospecção deixou de responder dentro do timeout configurado.",
        requestId: row.id,
        tenantId: row.tenantId,
        space: row.space,
        metadata: {
          jobId: row.id,
          searchId: row.searchId,
          resultCount: row.resultCount,
        },
      });
    }
  }
  return rows.length;
}

// ---------------------------------------------------------------------------
// Histórico de pesquisas (painel) — listar, arquivar, restaurar e excluir.
//
// ARQUIVAR (soft delete via `deletedAt`) é reversível e nunca apaga nada —
// qualquer usuário do espaço. EXCLUIR é definitivo e só para admin
// (decisão do proprietário, 2026-10-06, ver docs/architecture.md): depois
// que a empresa foi para o CRM, a prospecção é redundante. A exclusão leva
// junto, numa transação, tudo o que a pesquisa gerou:
//
//   - as empresas coletadas por ela (`ProspectCompany.searchId`), com
//     enriquecimento, análises e trilha (cascade). Client/Deal no CRM NUNCA
//     são tocados — antes de apagar, a chave da empresa convertida
//     (`Client.googleMapsPlaceId`) é garantida no cliente, para a camada 0
//     de `appendScrapeResults` não recoletá-la depois;
//   - as execuções (`ProspectScrapeJob.searchId` é obrigatório e sem
//     cascade — por isso os jobs saem explicitamente antes da pesquisa), com
//     a trilha delas (cascade) e os logs técnicos do worker (`requestId`).
//
// Empresa coletada e NÃO importada volta a aparecer numa busca futura —
// é o comportamento esperado, não há lista de bloqueio.
// ---------------------------------------------------------------------------

/** Status de `ProspectScrapeJob` que ainda podem rodar/já estão rodando —
 *  mesmo critério que `IN_FLIGHT` usa no painel (GoogleMapsProspectingView). */
const ACTIVE_JOB_STATUSES = ["AGENDADO", "PROCESSANDO"] as const;

export interface ProspectSearchListItemDTO {
  id: string;
  name: string;
  keyword: string | null;
  city: string | null;
  state: string | null;
  segment: string | null;
  category: string | null;
  source: string;
  lastRunAt: string | null;
  lastRunCount: number;
  createdAt: string;
  /** `null` = ativa. Presente = arquivada nesta data. */
  archivedAt: string | null;
  /** Total de empresas coletadas por esta pesquisa (mesmo já arquivada —
   *  arquivar nunca esconde nem desvincula o que já foi coletado). */
  companiesCount: number;
  /** Jobs AGENDADO/PROCESSANDO agora — > 0 impede arquivar. */
  activeJobCount: number;
  /** Status da execução mais recente (`null` = nunca rodou) — base do
   *  "Excluir as com falha" do painel. */
  lastJobStatus: ProspectScrapeJobStatus | null;
}

/** Status da execução mais recente de cada pesquisa — uma consulta só. */
async function lastJobStatusBySearch(
  searchIds: string[],
): Promise<Map<string, ProspectScrapeJobStatus>> {
  if (searchIds.length === 0) return new Map();
  const jobs = await prisma.prospectScrapeJob.findMany({
    where: { searchId: { in: searchIds } },
    orderBy: { createdAt: "desc" },
    distinct: ["searchId"],
    select: { searchId: true, status: true },
  });
  return new Map(jobs.map((j) => [j.searchId, j.status]));
}

function toSearchListItemDTO(
  search: {
    id: string;
    name: string;
    keyword: string | null;
    city: string | null;
    state: string | null;
    segment: string | null;
    category: string | null;
    source: string;
    lastRunAt: Date | null;
    lastRunCount: number;
    createdAt: Date;
    deletedAt: Date | null;
    _count: { companies: number };
  },
  activeJobCount: number,
  lastJobStatus: ProspectScrapeJobStatus | null,
): ProspectSearchListItemDTO {
  return {
    id: search.id,
    name: search.name,
    keyword: search.keyword,
    city: search.city,
    state: search.state,
    segment: search.segment,
    category: search.category,
    source: search.source,
    lastRunAt: search.lastRunAt ? search.lastRunAt.toISOString() : null,
    lastRunCount: search.lastRunCount,
    createdAt: search.createdAt.toISOString(),
    archivedAt: search.deletedAt ? search.deletedAt.toISOString() : null,
    companiesCount: search._count.companies,
    activeJobCount,
    lastJobStatus,
  };
}

/** DTO de UMA pesquisa (arquivar/restaurar), com o status da última execução. */
async function searchItemWithStatus(
  search: Parameters<typeof toSearchListItemDTO>[0],
  activeJobCount: number,
): Promise<ProspectSearchListItemDTO> {
  const statuses = await lastJobStatusBySearch([search.id]);
  return toSearchListItemDTO(
    search,
    activeJobCount,
    statuses.get(search.id) ?? null,
  );
}

/**
 * Lista as pesquisas do espaço ativo — por padrão só as ATIVAS
 * (`deletedAt: null`); `includeArchived` também traz as arquivadas, mais
 * antigas por último (a UI usa isso pra uma aba "Arquivadas" separada).
 * Paginada (`PROSPECT_LIST_PAGE_SIZE` por página), com o total para a UI.
 */
export interface ProspectSearchListPage {
  searches: ProspectSearchListItemDTO[];
  total: number;
  page: number;
  pageSize: number;
}

export async function listProspectSearches(
  filters: { includeArchived?: boolean; page?: number } = {},
): Promise<ProspectSearchListPage> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const page = listPage(filters.page);
  const where = {
    tenantId,
    space,
    ...(filters.includeArchived ? {} : { deletedAt: null }),
  };

  const [total, searches] = await Promise.all([
    prisma.prospectSearch.count({ where }),
    prisma.prospectSearch.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PROSPECT_LIST_PAGE_SIZE,
      take: PROSPECT_LIST_PAGE_SIZE,
      include: { _count: { select: { companies: true } } },
    }),
  ]);
  const result = { total, page, pageSize: PROSPECT_LIST_PAGE_SIZE };
  if (searches.length === 0) return { searches: [], ...result };

  // Uma consulta agregada pra todos os jobs ativos das pesquisas listadas —
  // nunca N consultas (uma por pesquisa) numa página da lista.
  const activeCounts = await prisma.prospectScrapeJob.groupBy({
    by: ["searchId"],
    where: {
      searchId: { in: searches.map((s) => s.id) },
      status: { in: [...ACTIVE_JOB_STATUSES] },
    },
    _count: { _all: true },
  });
  const activeBySearch = new Map(
    activeCounts.map((c) => [c.searchId, c._count._all]),
  );
  const lastStatusBySearch = await lastJobStatusBySearch(
    searches.map((s) => s.id),
  );

  return {
    searches: searches.map((s) =>
      toSearchListItemDTO(
        s,
        activeBySearch.get(s.id) ?? 0,
        lastStatusBySearch.get(s.id) ?? null,
      ),
    ),
    ...result,
  };
}

/**
 * Arquiva uma pesquisa (soft delete) — recusa com `ConflictError` (409) se
 * houver job AGENDADO/PROCESSANDO vinculado, pra nunca arquivar uma busca
 * que ainda está rodando de verdade (ver o cabeçalho da seção). Idempotente:
 * arquivar uma pesquisa já arquivada apenas devolve o estado atual, sem
 * tocar `deletedAt` de novo.
 */
export async function archiveProspectSearch(
  id: string,
): Promise<ProspectSearchListItemDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();

  const search = await prisma.prospectSearch.findFirst({
    where: { id, tenantId, space },
    include: { _count: { select: { companies: true } } },
  });
  if (!search) throw new NotFoundError("Pesquisa não encontrada.");

  if (search.deletedAt) {
    return searchItemWithStatus(search, 0);
  }

  const activeJobs = await prisma.prospectScrapeJob.count({
    where: { searchId: id, status: { in: [...ACTIVE_JOB_STATUSES] } },
  });
  if (activeJobs > 0) {
    throw new ConflictError(
      "Esta pesquisa tem uma busca em andamento. Aguarde concluir ou cancele antes de arquivar.",
    );
  }

  const updated = await prisma.prospectSearch.update({
    where: { id },
    data: { deletedAt: new Date() },
    include: { _count: { select: { companies: true } } },
  });
  return searchItemWithStatus(updated, 0);
}

/** Restaura (desarquiva) uma pesquisa — só limpa `deletedAt`. Idempotente. */
export async function restoreProspectSearch(
  id: string,
): Promise<ProspectSearchListItemDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();

  const search = await prisma.prospectSearch.findFirst({
    where: { id, tenantId, space },
    include: { _count: { select: { companies: true } } },
  });
  if (!search) throw new NotFoundError("Pesquisa não encontrada.");

  if (!search.deletedAt) {
    return searchItemWithStatus(search, 0);
  }

  const updated = await prisma.prospectSearch.update({
    where: { id },
    data: { deletedAt: null },
    include: { _count: { select: { companies: true } } },
  });
  const activeJobs = await prisma.prospectScrapeJob.count({
    where: { searchId: id, status: { in: [...ACTIVE_JOB_STATUSES] } },
  });
  return searchItemWithStatus(updated, activeJobs);
}

export interface DeleteProspectSearchResult {
  searchId: string;
  companiesDeleted: number;
  /** Destas, quantas já tinham ido para o CRM — o cliente/negócio fica lá. */
  convertedCompanies: number;
  jobsDeleted: number;
}

/**
 * Exclui DEFINITIVAMENTE uma pesquisa e tudo o que ela gerou (ver o
 * cabeçalho da seção). Tudo-ou-nada numa transação; recusa com
 * `ConflictError` (409) enquanto houver busca AGENDADA/PROCESSANDO — o
 * worker ainda gravaria resultado num job que sumiu. A checagem roda dentro
 * da transação, junto com a exclusão.
 */
export async function deleteProspectSearch(
  id: string,
  deletedById?: string,
): Promise<DeleteProspectSearchResult> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();

  const result = await prisma.$transaction(
    async (tx) => {
      const search = await tx.prospectSearch.findFirst({
        where: { id, tenantId, space },
        select: { id: true },
      });
      if (!search) throw new NotFoundError("Pesquisa não encontrada.");

      const activeJobs = await tx.prospectScrapeJob.count({
        where: { searchId: id, status: { in: [...ACTIVE_JOB_STATUSES] } },
      });
      if (activeJobs > 0) {
        throw new ConflictError(
          "Esta pesquisa tem uma busca em andamento. Aguarde concluir ou cancele antes de excluir.",
        );
      }

      const companies = await tx.prospectCompany.findMany({
        where: { searchId: id, tenantId, space },
        select: {
          id: true,
          source: true,
          externalId: true,
          convertedClientId: true,
        },
      });

      // Empresa que já virou cliente: a chave dela fica no Client antes de
      // a prospecção sumir — sem isso, a próxima busca a recoletaria.
      let convertedCompanies = 0;
      for (const company of companies) {
        if (!company.convertedClientId) continue;
        convertedCompanies += 1;
        const placeId =
          company.source === "GOOGLE_MAPS_SCRAPER"
            ? googleMapsPlaceId(company.externalId)
            : null;
        if (placeId) {
          await tx.client.updateMany({
            where: {
              id: company.convertedClientId,
              tenantId,
              space,
              googleMapsPlaceId: null,
            },
            data: { googleMapsPlaceId: placeId },
          });
        }
      }

      const { count: companiesDeleted } = await tx.prospectCompany.deleteMany({
        where: { id: { in: companies.map((c) => c.id) } },
      });

      const jobs = await tx.prospectScrapeJob.findMany({
        where: { searchId: id },
        select: { id: true },
      });
      const jobIds = jobs.map((j) => j.id);
      if (jobIds.length > 0) {
        await tx.technicalLogEvent.deleteMany({
          where: {
            requestId: { in: jobIds },
            scope: { startsWith: "prospect.scrape" },
          },
        });
      }
      const { count: jobsDeleted } = await tx.prospectScrapeJob.deleteMany({
        where: { searchId: id },
      });

      await tx.prospectSearch.delete({ where: { id } });
      return {
        searchId: id,
        companiesDeleted,
        convertedCompanies,
        jobsDeleted,
      };
    },
    { timeout: 30_000 },
  );

  // Trilha de auditoria: quem excluiu e quanto saiu — só contagens, nunca
  // dado da empresa. `recordActivity` engole a própria falha: a exclusão já
  // foi confirmada e não é desfeita por causa do registro.
  await recordActivity({
    tenantId,
    userId: deletedById ?? null,
    space,
    type: "PROSPECT_SEARCH_DELETED",
    module: "prospeccao",
    entity: "ProspectSearch",
    entityId: id,
    changes: [
      { field: "empresas", from: result.companiesDeleted, to: 0 },
      { field: "execucoes", from: result.jobsDeleted, to: 0 },
    ],
  });
  return result;
}

/**
 * "Excluir as com falha": exclui, uma a uma, as pesquisas cuja execução
 * mais recente terminou em FALHA. Os ids vêm da tela, mas o critério é
 * reconferido aqui — id que não se qualifica (outra pesquisa, busca em
 * andamento, última execução sem falha) é pulado com o motivo, nunca
 * excluído.
 */
export async function deleteFailedProspectSearches(
  ids: string[],
  deletedById?: string,
): Promise<{
  deleted: DeleteProspectSearchResult[];
  skipped: { id: string; reason: string }[];
}> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const uniqueIds = [...new Set(ids)];

  const owned = await prisma.prospectSearch.findMany({
    where: { id: { in: uniqueIds }, tenantId, space },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((s) => s.id));
  const lastStatus = await lastJobStatusBySearch([...ownedIds]);

  const deleted: DeleteProspectSearchResult[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const id of uniqueIds) {
    if (!ownedIds.has(id)) {
      skipped.push({ id, reason: "Pesquisa não encontrada." });
      continue;
    }
    if (lastStatus.get(id) !== "FALHA") {
      skipped.push({ id, reason: "A última busca desta pesquisa não falhou." });
      continue;
    }
    try {
      deleted.push(await deleteProspectSearch(id, deletedById));
    } catch (err) {
      if (err instanceof ConflictError || err instanceof NotFoundError) {
        skipped.push({ id, reason: err.message });
        continue;
      }
      throw err;
    }
  }
  return { deleted, skipped };
}
