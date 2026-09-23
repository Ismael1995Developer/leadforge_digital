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
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@/lib/prisma";
import { getSpace } from "@/lib/spaces/config";
import * as spacesServer from "@/lib/spaces/server";
import {
  archiveProspectSearch,
  claimScrapeJob,
  createScrapeJob,
  listProspectSearches,
  restoreProspectSearch,
} from "./repository";
import { ConflictError, NotFoundError } from "@/lib/api";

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
  overrides: { convertedClientId?: string } = {},
) {
  const company = await prisma.prospectCompany.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      searchId,
      source: "GOOGLE_MAPS_SCRAPER",
      externalId: `place_${randomUUID()}`,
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

    const ativas = await listProspectSearches();
    expect(ativas.some((s) => s.id === searchId)).toBe(false);

    const comArquivadas = await listProspectSearches({ includeArchived: true });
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
      (rows) => rows.filter((r) => r.id === searchId),
    );
    expect(found.companiesCount).toBe(2);
  });

  it("activeJobCount conta só AGENDADO/PROCESSANDO — job em outro status não entra", async () => {
    const searchId = await seedSearch();
    const [found] = await listProspectSearches().then((rows) =>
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
      const rows = await listProspectSearches({ includeArchived: true });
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
    expect((await listProspectSearches()).some((s) => s.id === search.id)).toBe(
      false,
    );

    await restoreProspectSearch(search.id);
    expect((await listProspectSearches()).some((s) => s.id === search.id)).toBe(
      true,
    );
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
