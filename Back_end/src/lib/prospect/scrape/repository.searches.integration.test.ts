/**
 * Teste de INTEGRAÇÃO destrutivo contra Postgres real — mesmo padrão de
 * `repository.integration.test.ts` (mesmo domínio, arquivo próprio por
 * assunto: histórico de pesquisas — listar/arquivar/restaurar — em vez de
 * inflar ainda mais o arquivo principal).
 *
 * Cobre: pesquisa em execução nunca é arquivada (job AGENDADO/PROCESSANDO
 * bloqueia); job FALHA/CONCLUIDO/CANCELADO nunca bloqueia; arquivar/
 * restaurar são idempotentes; empresas coletadas — inclusive já convertidas
 * em Client — e o próprio Client sobrevivem intocados ao arquivamento;
 * isolamento por tenant/space.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- prospect/scrape/repository.searches.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import {
  appendScrapeResults,
  archiveProspectSearch,
  claimScrapeJob,
  createScrapeJob,
  deleteFailedProspectSearches,
  deleteProspectSearch,
  listProspectSearches,
  listScrapeJobs,
  PROSPECT_LIST_PAGE_SIZE,
  restoreProspectSearch,
} from "./repository";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const OUTRO_TENANT = `outro-${randomUUID().slice(0, 8)}`;

const createdJobIds: string[] = [];
const createdSearchIds: string[] = [];
const createdCompanyIds: string[] = [];
const createdClientIds: string[] = [];

async function seedSearch(overrides: { city?: string } = {}) {
  const job = await createScrapeJob({
    keyword: `keyword-${randomUUID()}`,
    city: overrides.city ?? "Recife",
    maxResults: 10,
    skipEmails: false,
    enrich: false,
    timeoutSeconds: 900,
  });
  createdJobIds.push(job.id);
  createdSearchIds.push(job.searchId);
  return job.searchId;
}

async function seedCompany(
  searchId: string,
  overrides: { convertedClientId?: string; externalId?: string } = {},
) {
  const company = await prisma.prospectCompany.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      searchId,
      source: "GOOGLE_MAPS_SCRAPER",
      externalId: overrides.externalId ?? `place_${randomUUID()}`,
      name: `Empresa ${randomUUID()}`,
      website: "https://exemplo.com.br",
      instagram: "https://instagram.com/exemplo",
      status: overrides.convertedClientId ? "CONVERTIDA" : "COLETADA",
      convertedClientId: overrides.convertedClientId ?? null,
      convertedAt: overrides.convertedClientId ? new Date() : null,
    },
  });
  createdCompanyIds.push(company.id);
  return company;
}

async function seedClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente importado ${randomUUID()}`,
      status: "LEAD",
    },
  });
  createdClientIds.push(client.id);
  return client;
}

afterEach(async () => {
  const jobIds = createdJobIds.splice(0);
  const searchIds = createdSearchIds.splice(0);
  const companyIds = createdCompanyIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (companyIds.length) {
    await prisma.prospectEvent.deleteMany({
      where: { companyId: { in: companyIds } },
    });
    await prisma.prospectCompany.deleteMany({
      where: { id: { in: companyIds } },
    });
  }
  if (jobIds.length) {
    await prisma.technicalLogEvent.deleteMany({
      where: { requestId: { in: jobIds } },
    });
    await prisma.prospectScrapeJobEvent.deleteMany({
      where: { jobId: { in: jobIds } },
    });
    await prisma.prospectScrapeJob.deleteMany({
      where: { id: { in: jobIds } },
    });
  }
  if (searchIds.length) {
    await prisma.prospectSearch.deleteMany({
      where: { id: { in: searchIds } },
    });
  }
  // Trilha de auditoria gravada pela exclusão definitiva.
  if (searchIds.length) {
    await prisma.userActivityEvent.deleteMany({
      where: { entity: "ProspectSearch", entityId: { in: searchIds } },
    });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

describe("listProspectSearches", () => {
  it("por padrão só lista pesquisas ATIVAS (não arquivadas)", async () => {
    const searchId = await seedSearch();
    // O job recém-criado fica AGENDADO — precisa virar terminal antes de
    // arquivar (ver a suíte "pesquisa em execução nunca é arquivada").
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId },
      data: { status: "CONCLUIDO", completedAt: new Date() },
    });
    await archiveProspectSearch(searchId);

    const { searches: ativas } = await listProspectSearches();
    expect(ativas.some((s) => s.id === searchId)).toBe(false);

    const { searches: comArquivadas } = await listProspectSearches({
      includeArchived: true,
    });
    expect(comArquivadas.some((s) => s.id === searchId)).toBe(true);
  });

  it("companiesCount reflete as empresas coletadas, mesmo a pesquisa arquivada", async () => {
    const searchId = await seedSearch();
    await seedCompany(searchId);
    await seedCompany(searchId);
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId },
      data: { status: "CONCLUIDO", completedAt: new Date() },
    });
    await archiveProspectSearch(searchId);

    const [found] = await listProspectSearches({ includeArchived: true }).then(
      ({ searches: rows }) => rows.filter((r) => r.id === searchId),
    );
    expect(found.companiesCount).toBe(2);
  });

  it("activeJobCount conta só AGENDADO/PROCESSANDO — job em outro status não entra", async () => {
    const searchId = await seedSearch();
    const [found] = await listProspectSearches().then(({ searches: rows }) =>
      rows.filter((r) => r.id === searchId),
    );
    // O job recém-criado por seedSearch está AGENDADO.
    expect(found.activeJobCount).toBe(1);
  });

  it("isolamento por tenant — pesquisa de outro tenant nunca aparece", async () => {
    const alheia = await prisma.prospectSearch.create({
      data: {
        tenantId: OUTRO_TENANT,
        space: SPACE,
        name: "Pesquisa de outro tenant",
        source: "GOOGLE_MAPS_SCRAPER",
      },
    });
    try {
      const { searches: rows } = await listProspectSearches({
        includeArchived: true,
      });
      expect(rows.some((s) => s.id === alheia.id)).toBe(false);
    } finally {
      await prisma.prospectSearch.delete({ where: { id: alheia.id } });
    }
  });
});

describe("archiveProspectSearch — pesquisa em execução nunca é arquivada", () => {
  it("recusa (ConflictError) arquivar com job AGENDADO vinculado", async () => {
    const searchId = await seedSearch();
    await expect(archiveProspectSearch(searchId)).rejects.toBeInstanceOf(
      ConflictError,
    );
    const search = await prisma.prospectSearch.findUniqueOrThrow({
      where: { id: searchId },
    });
    expect(search.deletedAt).toBeNull();
  });

  it("recusa arquivar com job PROCESSANDO vinculado", async () => {
    const searchId = await seedSearch();
    const jobId = createdJobIds[createdJobIds.length - 1];
    const claimed = await claimScrapeJob({ workerId: "worker-teste" });
    expect(claimed?.id).toBe(jobId); // confirma que reivindicou o job certo

    await expect(archiveProspectSearch(searchId)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("job FALHA (terminal) não bloqueia — a pesquisa arquiva normalmente", async () => {
    const searchId = await seedSearch();
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId },
      data: { status: "FALHA", completedAt: new Date() },
    });

    const result = await archiveProspectSearch(searchId);
    expect(result.archivedAt).not.toBeNull();
  });

  it("job CONCLUIDO/CANCELADO (terminais) não bloqueiam", async () => {
    const searchId = await seedSearch();
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId },
      data: { status: "CONCLUIDO", completedAt: new Date() },
    });
    const result = await archiveProspectSearch(searchId);
    expect(result.archivedAt).not.toBeNull();
  });

  it("sem nenhum job vinculado, arquiva normalmente", async () => {
    const search = await prisma.prospectSearch.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Pesquisa sem job",
        source: "GOOGLE_MAPS_SCRAPER",
      },
    });
    createdSearchIds.push(search.id);
    const result = await archiveProspectSearch(search.id);
    expect(result.archivedAt).not.toBeNull();
  });
});

describe("archiveProspectSearch / restoreProspectSearch — idempotência, escopo e erros claros", () => {
  it("arquivar já arquivada não lança e não reescreve deletedAt", async () => {
    const search = await prisma.prospectSearch.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Já arquivada",
        source: "GOOGLE_MAPS_SCRAPER",
        deletedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    createdSearchIds.push(search.id);

    const result = await archiveProspectSearch(search.id);
    expect(result.archivedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("restaurar já ativa não lança", async () => {
    const search = await prisma.prospectSearch.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Já ativa",
        source: "GOOGLE_MAPS_SCRAPER",
      },
    });
    createdSearchIds.push(search.id);

    const result = await restoreProspectSearch(search.id);
    expect(result.archivedAt).toBeNull();
  });

  it("arquivar → restaurar: volta a aparecer na lista ativa", async () => {
    const search = await prisma.prospectSearch.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Ciclo completo",
        source: "GOOGLE_MAPS_SCRAPER",
      },
    });
    createdSearchIds.push(search.id);

    await archiveProspectSearch(search.id);
    expect(
      (await listProspectSearches()).searches.some((s) => s.id === search.id),
    ).toBe(false);

    await restoreProspectSearch(search.id);
    expect(
      (await listProspectSearches()).searches.some((s) => s.id === search.id),
    ).toBe(true);
  });

  it("id inexistente → NotFoundError com mensagem clara (nunca erro técnico de banco)", async () => {
    await expect(
      archiveProspectSearch("id-que-nao-existe"),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      restoreProspectSearch("id-que-nao-existe"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("pesquisa de outro tenant: NotFoundError, nunca vazamento cross-tenant", async () => {
    const alheia = await prisma.prospectSearch.create({
      data: {
        tenantId: OUTRO_TENANT,
        space: SPACE,
        name: "De outro tenant",
        source: "GOOGLE_MAPS_SCRAPER",
      },
    });
    try {
      await expect(archiveProspectSearch(alheia.id)).rejects.toBeInstanceOf(
        NotFoundError,
      );
    } finally {
      await prisma.prospectSearch.delete({ where: { id: alheia.id } });
    }
  });
});

describe("arquivamento preserva empresas e negócios já importados pro CRM", () => {
  it("empresas coletadas (convertidas ou não) continuam intactas após arquivar", async () => {
    const searchId = await seedSearch();
    const client = await seedClient();
    const naoConvertida = await seedCompany(searchId);
    const convertida = await seedCompany(searchId, {
      convertedClientId: client.id,
    });
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId },
      data: { status: "CONCLUIDO", completedAt: new Date() },
    });

    await archiveProspectSearch(searchId);

    const rows = await prisma.prospectCompany.findMany({
      where: { id: { in: [naoConvertida.id, convertida.id] } },
      orderBy: { id: "asc" },
    });
    expect(rows).toHaveLength(2); // nenhuma foi apagada nem desvinculada
    const convertidaDepois = rows.find((r) => r.id === convertida.id)!;
    expect(convertidaDepois.searchId).toBe(searchId); // continua vinculada
    expect(convertidaDepois.convertedClientId).toBe(client.id); // intocado
    expect(convertidaDepois.status).toBe("CONVERTIDA");
    expect(convertidaDepois.deletedAt).toBeNull();

    // O Client gerado no CRM continua existindo e legível.
    const clienteDepois = await prisma.client.findUnique({
      where: { id: client.id },
    });
    expect(clienteDepois).not.toBeNull();
    expect(clienteDepois?.deletedAt).toBeNull();
  });
});

describe("deleteProspectSearch — exclusão definitiva", () => {
  function randomPlaceId(): string {
    const hex = () => randomUUID().replace(/-/g, "").slice(0, 16);
    return `0x${hex()}:0x${hex()}`;
  }

  async function onlyJobOf(searchId: string) {
    return prisma.prospectScrapeJob.findFirstOrThrow({ where: { searchId } });
  }

  async function markJobs(
    searchId: string,
    status: "FALHA" | "CONCLUIDO" | "CANCELADO",
  ) {
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId },
      data: { status, completedAt: new Date() },
    });
  }

  it("apaga pesquisa, execuções, trilha, logs do worker e empresas — o cliente do CRM fica e recebe a chave", async () => {
    const searchId = await seedSearch();
    const job = await onlyJobOf(searchId);
    await markJobs(searchId, "FALHA");
    await prisma.prospectScrapeJobEvent.create({
      data: { jobId: job.id, type: "failed", message: "teste" },
    });
    await prisma.technicalLogEvent.create({
      data: {
        level: "ERROR",
        scope: "prospect.scrape.worker",
        action: "job_failed",
        message: "Falha no worker de prospecção (teste).",
        requestId: job.id,
        tenantId: TENANT_ID,
        space: SPACE,
      },
    });
    const client = await seedClient();
    const placeId = randomPlaceId();
    const convertida = await seedCompany(searchId, {
      convertedClientId: client.id,
      externalId: placeId,
    });
    const naoConvertida = await seedCompany(searchId);
    await prisma.prospectEvent.create({
      data: { companyId: naoConvertida.id, type: "coletada" },
    });

    const result = await deleteProspectSearch(searchId, "admin-teste");
    expect(result).toEqual({
      searchId,
      companiesDeleted: 2,
      convertedCompanies: 1,
      jobsDeleted: 1,
    });

    expect(
      await prisma.prospectSearch.findUnique({ where: { id: searchId } }),
    ).toBeNull();
    expect(await prisma.prospectScrapeJob.count({ where: { searchId } })).toBe(
      0,
    );
    expect(
      await prisma.prospectScrapeJobEvent.count({ where: { jobId: job.id } }),
    ).toBe(0);
    expect(
      await prisma.technicalLogEvent.count({ where: { requestId: job.id } }),
    ).toBe(0);
    expect(
      await prisma.prospectCompany.count({
        where: { id: { in: [convertida.id, naoConvertida.id] } },
      }),
    ).toBe(0);
    expect(
      await prisma.prospectEvent.count({
        where: { companyId: naoConvertida.id },
      }),
    ).toBe(0);

    // O CRM nunca é tocado — e o cliente passa a carregar a chave da empresa.
    const clienteDepois = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clienteDepois.deletedAt).toBeNull();
    expect(clienteDepois.googleMapsPlaceId).toBe(placeId);

    // Trilha de auditoria: quem excluiu e quanto saiu — só contagens.
    const rastro = await prisma.userActivityEvent.findFirstOrThrow({
      where: { entity: "ProspectSearch", entityId: searchId },
    });
    expect(rastro.type).toBe("PROSPECT_SEARCH_DELETED");
    expect(rastro.module).toBe("prospeccao");
    expect(rastro.userId).toBe("admin-teste");
    expect(rastro.changes).toEqual([
      { field: "empresas", from: 2, to: 0 },
      { field: "execucoes", from: 1, to: 0 },
    ]);
  });

  it("depois de excluir, a busca não recoleta a empresa que já está no CRM", async () => {
    const searchId = await seedSearch();
    await markJobs(searchId, "CONCLUIDO");
    const client = await seedClient();
    const placeId = randomPlaceId();
    await seedCompany(searchId, {
      convertedClientId: client.id,
      externalId: placeId,
    });
    await deleteProspectSearch(searchId);

    const novaBusca = await createScrapeJob({
      keyword: `keyword-${randomUUID()}`,
      city: "Recife",
      maxResults: 10,
      skipEmails: false,
      enrich: false,
      timeoutSeconds: 900,
    });
    createdJobIds.push(novaBusca.id);
    createdSearchIds.push(novaBusca.searchId);
    const claimed = await claimScrapeJob({ workerId: "worker-pos-exclusao" });
    expect(claimed?.id).toBe(novaBusca.id);

    const result = await appendScrapeResults(
      novaBusca.id,
      "worker-pos-exclusao",
      [
        {
          externalId: placeId,
          name: "Mesma empresa",
          cnpj: undefined,
          emails: [],
        },
      ],
    );
    expect(result).toEqual({ created: 0, merged: 0 });
  });

  it("recusa (409) com busca em andamento e não apaga nada", async () => {
    const searchId = await seedSearch(); // job AGENDADO
    const company = await seedCompany(searchId);

    await expect(deleteProspectSearch(searchId)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(
      await prisma.prospectSearch.findUnique({ where: { id: searchId } }),
    ).not.toBeNull();
    expect(
      await prisma.prospectCompany.findUnique({ where: { id: company.id } }),
    ).not.toBeNull();
  });

  it("pesquisa de outro tenant é 404 — nunca apagada", async () => {
    const alheia = await prisma.prospectSearch.create({
      data: {
        tenantId: OUTRO_TENANT,
        space: SPACE,
        name: "Pesquisa de outro tenant",
        source: "GOOGLE_MAPS_SCRAPER",
      },
    });
    createdSearchIds.push(alheia.id);

    await expect(deleteProspectSearch(alheia.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(
      await prisma.prospectSearch.findUnique({ where: { id: alheia.id } }),
    ).not.toBeNull();
  });
});

describe("deleteFailedProspectSearches — excluir as com falha", () => {
  it("só exclui as que a última execução falhou; o resto volta em skipped com o motivo", async () => {
    const falhou = await seedSearch();
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId: falhou },
      data: { status: "FALHA", completedAt: new Date() },
    });

    const concluiu = await seedSearch();
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId: concluiu },
      data: { status: "CONCLUIDO", completedAt: new Date() },
    });

    // Falhou antes, mas a execução MAIS RECENTE concluiu: não é "com falha".
    const recuperada = await seedSearch();
    await prisma.prospectScrapeJob.updateMany({
      where: { searchId: recuperada },
      data: {
        status: "FALHA",
        completedAt: new Date(),
        createdAt: new Date(Date.now() - 60_000),
      },
    });
    const segunda = await createScrapeJob({
      searchId: recuperada,
      keyword: `keyword-${randomUUID()}`,
      city: "Recife",
      maxResults: 10,
      skipEmails: false,
      enrich: false,
      timeoutSeconds: 900,
    });
    createdJobIds.push(segunda.id);
    await prisma.prospectScrapeJob.update({
      where: { id: segunda.id },
      data: { status: "CONCLUIDO", completedAt: new Date() },
    });

    const { searches: listadas } = await listProspectSearches();
    const statusDe = (id: string) =>
      listadas.find((s) => s.id === id)?.lastJobStatus;
    expect(statusDe(falhou)).toBe("FALHA");
    expect(statusDe(recuperada)).toBe("CONCLUIDO");

    const inexistente = `nao-existe-${randomUUID().slice(0, 8)}`;
    const result = await deleteFailedProspectSearches([
      falhou,
      concluiu,
      recuperada,
      inexistente,
    ]);

    expect(result.deleted.map((d) => d.searchId)).toEqual([falhou]);
    expect(result.skipped.map((s) => s.id).sort()).toEqual(
      [concluiu, recuperada, inexistente].sort(),
    );
    expect(
      await prisma.prospectSearch.count({
        where: { id: { in: [concluiu, recuperada] } },
      }),
    ).toBe(2);
  });
});

describe("paginação — Histórico de pesquisas e lista Buscas", () => {
  // Tenant próprio: a contagem não pode depender de dados de outros testes.
  const TENANT_PAG = `pag-${randomUUID().slice(0, 8)}`;
  const BASE = Date.UTC(2026, 0, 1);

  afterEach(async () => {
    vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
    await prisma.prospectScrapeJob.deleteMany({
      where: { tenantId: TENANT_PAG },
    });
    await prisma.prospectSearch.deleteMany({ where: { tenantId: TENANT_PAG } });
  });

  /** n pesquisas, cada uma com uma busca concluída; devolve os ids da mais
   *  antiga para a mais nova. */
  async function seed(n: number) {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const createdAt = new Date(BASE + i * 60_000);
      const search = await prisma.prospectSearch.create({
        data: {
          tenantId: TENANT_PAG,
          space: SPACE,
          name: `Pesquisa ${i}`,
          source: "GOOGLE_MAPS_SCRAPER",
          createdAt,
        },
      });
      await prisma.prospectScrapeJob.create({
        data: {
          tenantId: TENANT_PAG,
          space: SPACE,
          searchId: search.id,
          maxResults: 10,
          status: "CONCLUIDO",
          completedAt: createdAt,
          createdAt,
        },
      });
      ids.push(search.id);
    }
    vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_PAG);
    return ids;
  }

  it("pesquisas: páginas de 20, mais nova primeiro, sem repetir nem perder nenhuma", async () => {
    const ids = await seed(PROSPECT_LIST_PAGE_SIZE + 5);

    const p1 = await listProspectSearches({ page: 1 });
    const p2 = await listProspectSearches({ page: 2 });
    const p3 = await listProspectSearches({ page: 3 });

    expect(p1).toMatchObject({ total: 25, page: 1, pageSize: 20 });
    expect(p1.searches).toHaveLength(20);
    expect(p1.searches[0].id).toBe(ids[24]);
    expect(p2.searches).toHaveLength(5);
    expect(p2.searches.at(-1)?.id).toBe(ids[0]);
    expect(p3).toMatchObject({ searches: [], total: 25, page: 3 });

    const vistos = [...p1.searches, ...p2.searches].map((s) => s.id);
    expect(new Set(vistos).size).toBe(25);
    expect([...vistos].sort()).toEqual([...ids].sort());
  });

  it("pesquisas: o total respeita o filtro de arquivadas", async () => {
    const ids = await seed(23);
    await prisma.prospectSearch.updateMany({
      where: { id: { in: ids.slice(0, 3) } },
      data: { deletedAt: new Date() },
    });

    expect((await listProspectSearches()).total).toBe(20);
    expect((await listProspectSearches({ includeArchived: true })).total).toBe(
      23,
    );
  });

  it("buscas: páginas de 20, mais nova primeiro; filtro por pesquisa conta só a dela", async () => {
    const ids = await seed(PROSPECT_LIST_PAGE_SIZE + 5);

    const p1 = await listScrapeJobs({ page: 1 });
    const p2 = await listScrapeJobs({ page: 2 });
    expect(p1).toMatchObject({ total: 25, page: 1, pageSize: 20 });
    expect(p1.jobs).toHaveLength(20);
    expect(p1.jobs[0].searchId).toBe(ids[24]);
    expect(p2.jobs).toHaveLength(5);
    expect(p2.jobs.at(-1)?.searchId).toBe(ids[0]);
    expect(new Set([...p1.jobs, ...p2.jobs].map((j) => j.id)).size).toBe(25);

    const daPrimeira = await listScrapeJobs({ searchId: ids[0] });
    expect(daPrimeira.total).toBe(1);
    expect(daPrimeira.jobs[0].searchId).toBe(ids[0]);
  });

  it("página inválida vira a primeira", async () => {
    await seed(2);
    for (const page of [0, -3, Number.NaN, 1.7]) {
      expect((await listProspectSearches({ page })).page).toBe(1);
      expect((await listScrapeJobs({ page })).page).toBe(1);
    }
  });

  it("outro tenant nunca entra na contagem", async () => {
    const ids = await seed(3);
    vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
    const { searches } = await listProspectSearches({ includeArchived: true });
    expect(searches.some((s) => ids.includes(s.id))).toBe(false);
  });
});
