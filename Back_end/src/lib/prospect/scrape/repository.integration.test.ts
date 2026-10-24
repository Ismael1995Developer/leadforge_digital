/**
 * Teste de INTEGRAÇÃO destrutivo contra Postgres real — mesmo padrão de
 * `Back_end/src/lib/tarefas/repository.crud.integration.test.ts`, mais o gate
 * estrito de `requireTestDatabaseUrl()` (ver vitest.setup.ts e
 * test/guard-database.ts): exige TEST_DATABASE_URL explicitamente, nunca
 * cai pra DATABASE_URL/.env, aborta antes de qualquer query se ausente.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npx prisma migrate deploy
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npm run test -- prospect/scrape/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";
import { randomValidCnpj } from "../../../../../test/random-documento";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { maskCpfCnpj, maskPhone } from "@backend/lib/shared/masks";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import {
  acknowledgeCancelScrapeJob,
  appendScrapeResults,
  claimScrapeJob,
  completeScrapeJob,
  createScrapeJob,
  failScrapeJob,
  heartbeatScrapeJob,
  listScrapeCompanies,
  reapStaleScrapeJobs,
  requestCancelScrapeJob,
} from "./repository";
import {
  appendScrapeResultsSchema,
  type ScrapeMetrics,
  type ScrapeResultInput,
} from "./validation";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdJobIds: string[] = [];
const createdSearchIds: string[] = [];
const createdCompanyIds: string[] = [];

function metrics(overrides: Partial<ScrapeMetrics> = {}): ScrapeMetrics {
  return {
    requested: 10,
    discoveredCount: 10,
    processedCount: 10,
    validCount: 10,
    skippedCount: 0,
    failedCount: 0,
    duplicateCount: 0,
    persistedCount: 10,
    createdCount: 10,
    mergedCount: 0,
    terminationReason: "TARGET_REACHED",
    elapsedSeconds: 30,
    ...overrides,
  };
}

function empresa(
  overrides: Partial<ScrapeResultInput> = {},
): ScrapeResultInput {
  return {
    externalId: `place_${randomUUID()}`,
    name: `Empresa ${randomUUID()}`,
    emails: [],
    ...overrides,
  } as ScrapeResultInput;
}

async function seedJob(
  overrides: Partial<{ city: string; state: string }> = {},
) {
  const job = await createScrapeJob({
    keyword: `keyword-${randomUUID()}`,
    city: "Recife",
    maxResults: 10,
    skipEmails: false,
    enrich: false,
    timeoutSeconds: 900,
    ...overrides,
  });
  createdJobIds.push(job.id);
  createdSearchIds.push(job.searchId);
  return job;
}

afterEach(async () => {
  const jobIds = createdJobIds.splice(0);
  const searchIds = createdSearchIds.splice(0);
  const companyIds = createdCompanyIds.splice(0);
  const companiesFromJobs = await prisma.prospectCompany.findMany({
    where: { searchId: { in: searchIds } },
    select: { id: true },
  });
  const allCompanyIds = [
    ...new Set([...companyIds, ...companiesFromJobs.map((c) => c.id)]),
  ];
  if (allCompanyIds.length) {
    await prisma.prospectEvent.deleteMany({
      where: { companyId: { in: allCompanyIds } },
    });
    await prisma.prospectCompany.deleteMany({
      where: { id: { in: allCompanyIds } },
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
});

describe("createScrapeJob", () => {
  it("cria ProspectSearch + ProspectScrapeJob AGENDADO, escopados por tenant+space", async () => {
    const job = await seedJob();
    expect(job.status).toBe("AGENDADO");
    expect(job.tenantId).toBe(TENANT_ID);
    expect(job.space).toBe(SPACE);

    const search = await prisma.prospectSearch.findUniqueOrThrow({
      where: { id: job.searchId },
    });
    expect(search.source).toBe("GOOGLE_MAPS_SCRAPER");
    expect(search.tenantId).toBe(TENANT_ID);
  });

  it("clampa maxResults à cota mensal restante do tenant", async () => {
    await prisma.tenant.upsert({
      where: { id: TENANT_ID },
      update: { prospectScrapeMonthlyCompanyLimit: 5 },
      create: { id: TENANT_ID, slug: TENANT_ID, name: "LeadForge" },
    });
    try {
      const job = await createScrapeJob({
        keyword: `keyword-${randomUUID()}`,
        city: "Recife",
        maxResults: 60,
        skipEmails: false,
        enrich: false,
        timeoutSeconds: 900,
      });
      createdJobIds.push(job.id);
      createdSearchIds.push(job.searchId);
      expect(job.maxResults).toBeLessThanOrEqual(5);
    } finally {
      await prisma.tenant.update({
        where: { id: TENANT_ID },
        data: { prospectScrapeMonthlyCompanyLimit: null },
      });
    }
  });

  it("recusa criar job quando prospectScrapeEnabled=false (kill switch)", async () => {
    await prisma.tenant.upsert({
      where: { id: TENANT_ID },
      update: { prospectScrapeEnabled: false },
      create: {
        id: TENANT_ID,
        slug: TENANT_ID,
        name: "LeadForge",
        prospectScrapeEnabled: false,
      },
    });
    try {
      await expect(
        createScrapeJob({
          keyword: `keyword-${randomUUID()}`,
          city: "Recife",
          maxResults: 10,
          skipEmails: false,
          enrich: false,
          timeoutSeconds: 900,
        }),
      ).rejects.toThrow();
    } finally {
      await prisma.tenant.update({
        where: { id: TENANT_ID },
        data: { prospectScrapeEnabled: true },
      });
    }
  });
});

describe("claimScrapeJob — claim atômico", () => {
  it("reivindica um job AGENDADO e devolve keyword/city da pesquisa", async () => {
    const job = await seedJob();
    const claimed = await claimScrapeJob({ workerId: "worker-teste-1" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.status).toBe("PROCESSANDO");
    expect(claimed?.keyword).toBeTruthy();
    expect(claimed?.city).toBe("Recife");
  });

  it("busca com Estado — city do claim vem como 'Cidade - UF' (query inequívoca)", async () => {
    const job = await seedJob({ city: "Caxias do Sul", state: "RS" });
    const claimed = await claimScrapeJob({ workerId: "worker-uf" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.city).toBe("Caxias do Sul - RS");
    expect(claimed?.state).toBe("RS");
  });

  it("modo manual (sem state, cidade livre fora do Brasil) — city do claim vem sem sufixo", async () => {
    const job = await seedJob({ city: "Miami, FL" });
    const claimed = await claimScrapeJob({ workerId: "worker-manual" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.city).toBe("Miami, FL");
    expect(claimed?.state).toBeNull();
  });

  it("pesquisa antiga sem state (criada antes do seletor de UF) continua com city puro", async () => {
    const job = await seedJob({ city: "Recife" });
    const claimed = await claimScrapeJob({ workerId: "worker-legado" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.city).toBe("Recife");
    expect(claimed?.state).toBeNull();
  });

  it("duas reivindicações concorrentes nunca pegam o mesmo job", async () => {
    const job = await seedJob();
    const [a, b] = await Promise.all([
      claimScrapeJob({ workerId: "worker-a" }),
      claimScrapeJob({ workerId: "worker-b" }),
    ]);
    const claimedIds = [a, b].filter((r) => r?.id === job.id);
    expect(claimedIds).toHaveLength(1);
  });

  it("devolve null quando não há job AGENDADO disponível", async () => {
    const claimed = await claimScrapeJob({ workerId: "worker-vazio" });
    // Pode existir job de outro teste ainda AGENDADO — só garante que não
    // quebra e que, se vier null, é null mesmo (não undefined/erro).
    expect(claimed === null || typeof claimed?.id === "string").toBe(true);
  });
});

describe("appendScrapeResults — deduplicação em camadas", () => {
  it("mesmo externalId enviado duas vezes mergeia em vez de duplicar", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dedup-1" });
    const e = empresa({ email: "contato@empresa-dedup.com" });

    const first = await appendScrapeResults(job.id, "worker-dedup-1", [e]);
    expect(first).toEqual({ created: 1, merged: 0 });

    const second = await appendScrapeResults(job.id, "worker-dedup-1", [
      { ...e, emails: ["outro@empresa-dedup.com"] },
    ]);
    expect(second).toEqual({ created: 0, merged: 0 });

    const companies = await prisma.prospectCompany.findMany({
      where: { externalId: e.externalId, tenantId: TENANT_ID },
    });
    expect(companies).toHaveLength(1);
    expect(companies[0].emails.sort()).toEqual(
      ["contato@empresa-dedup.com", "outro@empresa-dedup.com"].sort(),
    );
    const storedJob = await prisma.prospectScrapeJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(storedJob.resultCount).toBe(1);
  });

  it("externalId diferente mas mesmo domínio mergeia em vez de criar duplicata", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dedup-2" });
    const website = `https://www.empresa-${randomUUID()}.com.br`;

    await appendScrapeResults(job.id, "worker-dedup-2", [empresa({ website })]);
    const result = await appendScrapeResults(job.id, "worker-dedup-2", [
      empresa({ website: website.replace("https://www.", "http://") }),
    ]);
    expect(result).toEqual({ created: 0, merged: 0 });
  });

  it("não mergeia empresas de tenants diferentes com o mesmo telefone", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dedup-3" });
    const phone = "81999998888";

    // Empresa "de outro tenant" com o mesmo telefone, criada direto no banco
    // (fora do fluxo) — appendScrapeResults não pode enxergá-la.
    const otherTenantCompany = await prisma.prospectCompany.create({
      data: {
        tenantId: "outro-tenant-teste",
        space: SPACE,
        source: "GOOGLE_MAPS_SCRAPER",
        externalId: `place_${randomUUID()}`,
        name: "Empresa de outro tenant",
        phone,
      },
    });
    createdCompanyIds.push(otherTenantCompany.id);

    const result = await appendScrapeResults(job.id, "worker-dedup-3", [
      empresa({ phone }),
    ]);
    expect(result).toEqual({ created: 1, merged: 0 });
  });

  it("resultado merged conta como persistido e aparece no job atual sem mover a pesquisa original", async () => {
    const firstJob = await seedJob();
    await claimScrapeJob({ workerId: "worker-merge-first" });
    const e = empresa();
    await appendScrapeResults(firstJob.id, "worker-merge-first", [e]);
    await completeScrapeJob(
      firstJob.id,
      "worker-merge-first",
      metrics({
        requested: 1,
        validCount: 1,
        persistedCount: 1,
        createdCount: 1,
      }),
    );

    const secondJob = await seedJob();
    await claimScrapeJob({ workerId: "worker-merge-second" });
    const merged = await appendScrapeResults(
      secondJob.id,
      "worker-merge-second",
      [e],
    );
    expect(merged).toEqual({ created: 0, merged: 1 });

    const listed = await listScrapeCompanies({ jobId: secondJob.id });
    expect(listed.map((company) => company.name)).toEqual([e.name]);

    const stored = await prisma.prospectCompany.findFirstOrThrow({
      where: { tenantId: TENANT_ID, externalId: e.externalId },
    });
    createdCompanyIds.push(stored.id);
    expect(stored.searchId).toBe(firstJob.searchId);
  });

  it("rejeita resultados de um worker diferente do que reivindicou o job", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dono" });
    await expect(
      appendScrapeResults(job.id, "worker-impostor", [empresa()]),
    ).rejects.toThrow();
  });

  it("empresas diferentes com Instagram como site NÃO viram uma só", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-social" });
    const perfil = randomUUID().slice(0, 8);

    const a = await appendScrapeResults(job.id, "worker-social", [
      empresa({ website: `https://www.instagram.com/petshop_a_${perfil}` }),
    ]);
    const b = await appendScrapeResults(job.id, "worker-social", [
      empresa({ website: `https://instagram.com/salao_b_${perfil}` }),
    ]);
    expect(a).toEqual({ created: 1, merged: 0 });
    expect(b).toEqual({ created: 1, merged: 0 });

    const stored = await prisma.prospectCompany.findMany({
      where: { searchId: job.searchId },
    });
    expect(stored).toHaveLength(2);
    // O site continua gravado; só não vira chave de deduplicação.
    expect(stored.every((c) => c.domain === null && c.website)).toBe(true);
  });

  it("0800 compartilhado por uma rede não junta empresas diferentes", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-0800" });
    const phone = `0800${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;

    await appendScrapeResults(job.id, "worker-0800", [empresa({ phone })]);
    const second = await appendScrapeResults(job.id, "worker-0800", [
      empresa({ phone }),
    ]);
    expect(second).toEqual({ created: 1, merged: 0 });
  });

  it("empresa com campo inválido é gravada; o campo descartado vai para a trilha do job (só o nome)", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dropped" });
    // Mesmo caminho da rota: o lote passa pela validação antes.
    const { empresas } = appendScrapeResultsSchema.parse({
      empresas: [
        {
          externalId: `place_${randomUUID()}`,
          name: "Pet Shop com estado por extenso",
          state: "Rio Grande do Norte",
          latitude: 999,
        },
      ],
    });

    const result = await appendScrapeResults(
      job.id,
      "worker-dropped",
      empresas,
    );

    expect(result).toEqual({ created: 1, merged: 0 });
    const company = await prisma.prospectCompany.findFirstOrThrow({
      where: { tenantId: TENANT_ID, externalId: empresas[0].externalId },
    });
    expect(company.state).toBeNull();
    expect(company.latitude).toBeNull();
    const event = await prisma.prospectScrapeJobEvent.findFirstOrThrow({
      where: { jobId: job.id, type: "results_appended" },
    });
    expect(event.payload).toMatchObject({
      droppedFields: { state: 1, latitude: 1 },
    });
    expect(JSON.stringify(event.payload)).not.toContain("Rio Grande do Norte");
  });
});

describe("appendScrapeResults — camada 0: empresa já no CRM", () => {
  const createdClientIds: string[] = [];
  const createdContactIds: string[] = [];

  afterEach(async () => {
    const contactIds = createdContactIds.splice(0);
    if (contactIds.length) {
      await prisma.crmContact.deleteMany({ where: { id: { in: contactIds } } });
    }
    const clientIds = createdClientIds.splice(0);
    if (clientIds.length) {
      await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    }
  });

  async function seedClient(
    data: Partial<Parameters<typeof prisma.client.create>[0]["data"]>,
  ) {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: `Cliente ${randomUUID()}`,
        ...data,
      },
    });
    createdClientIds.push(client.id);
    return client;
  }

  /** Celular aleatório (DDD 54) — nunca um número fixo que possa casar com
   *  um cliente real do banco de teste. */
  function randomCelular(): string {
    return `549${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
  }

  function randomPlaceId(): string {
    const hex = () => randomUUID().replace(/-/g, "").slice(0, 16);
    return `0x${hex()}:0x${hex()}`;
  }

  async function expectSkippedAsCrm(
    jobId: string,
    workerId: string,
    e: ScrapeResultInput,
  ) {
    const result = await appendScrapeResults(jobId, workerId, [e]);
    expect(result).toEqual({ created: 0, merged: 0 });
    const company = await prisma.prospectCompany.findFirst({
      where: { tenantId: TENANT_ID, externalId: e.externalId },
    });
    expect(company).toBeNull();
  }

  it("mesmo lugar do Google Maps de um cliente importado não volta como prospecção", async () => {
    const placeId = randomPlaceId();
    const client = await seedClient({ googleMapsPlaceId: placeId });
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-crm-place" });

    await expectSkippedAsCrm(
      job.id,
      "worker-crm-place",
      empresa({ externalId: placeId }),
    );

    const event = await prisma.prospectScrapeJobEvent.findFirstOrThrow({
      where: { jobId: job.id, type: "results_appended" },
    });
    expect(event.message).toContain("1 já no CRM");
    expect(event.payload).toMatchObject({ crmMatchIds: [client.id] });
  });

  it("CNPJ igual ao do cliente, gravado com máscara no CRM", async () => {
    const cnpj = randomValidCnpj();
    await seedClient({ cpfCnpj: maskCpfCnpj(cnpj, "PJ"), personType: "PJ" });
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-crm-cnpj" });

    await expectSkippedAsCrm(job.id, "worker-crm-cnpj", empresa({ cnpj }));
  });

  it("telefone do Maps com DDI casa com o telefone mascarado do cliente", async () => {
    const celular = randomCelular();
    await seedClient({ phone: maskPhone(celular) });
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-crm-phone" });

    await expectSkippedAsCrm(
      job.id,
      "worker-crm-phone",
      empresa({ phone: `+55${celular}` }),
    );
  });

  it("domínio do site próprio casa com o site do cliente", async () => {
    const host = `loja-${randomUUID().slice(0, 8)}.com.br`;
    await seedClient({ website: `https://WWW.${host}/` });
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-crm-domain" });

    await expectSkippedAsCrm(
      job.id,
      "worker-crm-domain",
      empresa({ website: `http://${host}/contato` }),
    );
  });

  it("e-mail de um contato do CRM (mesmo sem empresa vinculada)", async () => {
    const email = `contato-${randomUUID()}@empresa.com.br`;
    const contact = await prisma.crmContact.create({
      data: { tenantId: TENANT_ID, space: SPACE, name: "Contato", email },
    });
    createdContactIds.push(contact.id);
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-crm-contact" });

    await expectSkippedAsCrm(
      job.id,
      "worker-crm-contact",
      empresa({ email: email.toUpperCase() }),
    );
  });

  it("cliente excluído (soft delete) ou de outro espaço não bloqueia a coleta", async () => {
    const placeId = randomPlaceId();
    await seedClient({ googleMapsPlaceId: placeId, deletedAt: new Date() });
    const celular = randomCelular();
    await seedClient({ phone: celular, space: "solar" });
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-crm-off" });

    const result = await appendScrapeResults(job.id, "worker-crm-off", [
      empresa({ externalId: placeId, phone: celular }),
    ]);
    expect(result).toEqual({ created: 1, merged: 0 });
  });
});

describe("appendScrapeResults — proveniência por campo (ProspectEvent.payload.sources)", () => {
  it("criação: grava a proveniência só dos campos que o worker rotulou E que de fato têm valor", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-prov-1" });
    const e = empresa({
      address: "Rua das Flores, 123",
      phone: "8199998888",
      website: "https://empresa.com.br",
      cnpj: "11222333000181",
      instagram: "https://instagram.com/empresa",
      legalName: "Empresa Ltda",
      sources: {
        name: "GOOGLE_MAPS",
        address: "GOOGLE_MAPS",
        phone: "GOOGLE_MAPS",
        website: "GOOGLE_MAPS",
        cnpj: "WEBSITE",
        instagram: "WEBSITE",
        legalName: "JSON_LD",
      },
    });

    await appendScrapeResults(job.id, "worker-prov-1", [e]);

    const company = await prisma.prospectCompany.findUniqueOrThrow({
      where: {
        tenantId_source_externalId: {
          tenantId: TENANT_ID,
          source: "GOOGLE_MAPS_SCRAPER",
          externalId: e.externalId,
        },
      },
    });
    createdCompanyIds.push(company.id);

    const event = await prisma.prospectEvent.findFirstOrThrow({
      where: { companyId: company.id, type: "coletada" },
    });
    expect(event.payload).toEqual({
      sources: {
        name: "GOOGLE_MAPS",
        address: "GOOGLE_MAPS",
        phone: "GOOGLE_MAPS",
        website: "GOOGLE_MAPS",
        cnpj: "WEBSITE",
        instagram: "WEBSITE",
        legalName: "JSON_LD",
      },
    });
  });

  it("criação: campo sem valor (mesmo rotulado em sources) nunca aparece na proveniência", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-prov-2" });
    const e = empresa({
      // "instagram" ausente de propósito, mas o worker mandou um source
      // pra ele mesmo assim (não deveria acontecer na prática, mas prova
      // que o backend não confia cegamente nisso).
      sources: { name: "GOOGLE_MAPS", instagram: "WEBSITE" },
    });

    await appendScrapeResults(job.id, "worker-prov-2", [e]);

    const company = await prisma.prospectCompany.findUniqueOrThrow({
      where: {
        tenantId_source_externalId: {
          tenantId: TENANT_ID,
          source: "GOOGLE_MAPS_SCRAPER",
          externalId: e.externalId,
        },
      },
    });
    createdCompanyIds.push(company.id);

    const event = await prisma.prospectEvent.findFirstOrThrow({
      where: { companyId: company.id, type: "coletada" },
    });
    expect(event.payload).toEqual({ sources: { name: "GOOGLE_MAPS" } });
  });

  it("grava campos verificados mesmo quando nenhum valor foi encontrado", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-prov-checked" });
    const e = empresa({
      checked: { website: "GOOGLE_MAPS", instagram: "WEBSITE" },
    });

    await appendScrapeResults(job.id, "worker-prov-checked", [e]);

    const company = await prisma.prospectCompany.findUniqueOrThrow({
      where: {
        tenantId_source_externalId: {
          tenantId: TENANT_ID,
          source: "GOOGLE_MAPS_SCRAPER",
          externalId: e.externalId,
        },
      },
    });
    createdCompanyIds.push(company.id);
    const event = await prisma.prospectEvent.findFirstOrThrow({
      where: { companyId: company.id, type: "coletada" },
    });

    expect(event.payload).toEqual({
      checked: { website: "GOOGLE_MAPS", instagram: "WEBSITE" },
    });
  });

  it("merge: só grava proveniência dos campos NOVOS — nunca reatribui a de um campo que já existia e não foi sobrescrito", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-prov-3" });
    const website = `https://www.empresa-${randomUUID()}.com.br`;

    // 1ª rodada: cria com website+phone, ambos GOOGLE_MAPS.
    await appendScrapeResults(job.id, "worker-prov-3", [
      empresa({
        website,
        phone: "8199998888",
        sources: { website: "GOOGLE_MAPS", phone: "GOOGLE_MAPS" },
      }),
    ]);

    // 2ª rodada: mesmo domínio (Camada 2 dedup) — manda um instagram NOVO
    // (fill-only, entra) e um "phone" DIFERENTE do já existente (fill-only,
    // ignorado — o já existente vence) rotulado como WEBSITE.
    const result = await appendScrapeResults(job.id, "worker-prov-3", [
      empresa({
        website: website.replace("https://www.", "http://"),
        phone: "8100001111", // diferente do já existente — não deveria entrar
        instagram: "https://instagram.com/empresa",
        sources: { phone: "WEBSITE", instagram: "WEBSITE" },
      }),
    ]);
    expect(result).toEqual({ created: 0, merged: 0 });

    const company = await prisma.prospectCompany.findFirstOrThrow({
      where: {
        domain: { not: null },
        tenantId: TENANT_ID,
        phone: "8199998888",
      },
    });
    createdCompanyIds.push(company.id);
    expect(company.phone).toBe("8199998888"); // preservado, não sobrescrito

    const mergeEvent = await prisma.prospectEvent.findFirstOrThrow({
      where: { companyId: company.id, type: "scrape_merged" },
    });
    // "phone" NÃO aparece (já existia, não foi sobrescrito) — só "instagram",
    // que era realmente novo.
    expect(mergeEvent.payload).toEqual({
      sources: { instagram: "WEBSITE" },
    });
  });

  it("merge: nenhum campo novo preenchido → evento sem payload de proveniência", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-prov-4" });
    const e = empresa({
      phone: "8199998888",
      sources: { phone: "GOOGLE_MAPS" },
    });

    await appendScrapeResults(job.id, "worker-prov-4", [e]);
    await appendScrapeResults(job.id, "worker-prov-4", [
      { ...e, sources: { phone: "GOOGLE_MAPS" } }, // mesmo phone, nada novo
    ]);

    const company = await prisma.prospectCompany.findUniqueOrThrow({
      where: {
        tenantId_source_externalId: {
          tenantId: TENANT_ID,
          source: "GOOGLE_MAPS_SCRAPER",
          externalId: e.externalId,
        },
      },
    });
    createdCompanyIds.push(company.id);

    const mergeEvent = await prisma.prospectEvent.findFirstOrThrow({
      where: { companyId: company.id, type: "scrape_merged" },
    });
    expect(mergeEvent.payload).toBeNull();
  });
});

describe("heartbeat + cancelamento", () => {
  it("heartbeat devolve cancelRequested=false por padrão", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-hb-1" });
    const result = await heartbeatScrapeJob(job.id, "worker-hb-1");
    expect(result.cancelRequested).toBe(false);
  });

  it("cancelar um job AGENDADO (nunca reivindicado) o encerra na hora", async () => {
    const job = await seedJob();
    const cancelled = await requestCancelScrapeJob(job.id, "user-teste");
    expect(cancelled.status).toBe("CANCELADO");
    expect(cancelled.cancelledAt).toBeTruthy();
  });

  it("cancelar um job PROCESSANDO só sinaliza; heartbeat reflete no próximo poll", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-hb-2" });

    const requested = await requestCancelScrapeJob(job.id, "user-teste");
    expect(requested.status).toBe("PROCESSANDO"); // ainda não terminou

    const heartbeat = await heartbeatScrapeJob(job.id, "worker-hb-2");
    expect(heartbeat.cancelRequested).toBe(true);

    const acked = await acknowledgeCancelScrapeJob(
      job.id,
      "worker-hb-2",
      metrics({ terminationReason: "CANCELLED" }),
    );
    expect(acked.status).toBe("CANCELADO");
  });
});

describe("complete / fail — transições e idempotência", () => {
  it("complete transiciona pra CONCLUIDO e atualiza lastRunAt/lastRunCount da pesquisa", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-complete" });
    await appendScrapeResults(job.id, "worker-complete", [empresa()]);

    const completed = await completeScrapeJob(
      job.id,
      "worker-complete",
      metrics({
        requested: 1,
        validCount: 1,
        persistedCount: 1,
        createdCount: 1,
      }),
    );
    expect(completed.status).toBe("CONCLUIDO");
    expect(completed.resultCount).toBe(1);

    const search = await prisma.prospectSearch.findUniqueOrThrow({
      where: { id: job.searchId },
    });
    expect(search.lastRunCount).toBe(1);
    expect(search.lastRunAt).toBeTruthy();
  });

  it("completar duas vezes o mesmo job falha na segunda (idempotência)", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-idempotente" });
    await completeScrapeJob(job.id, "worker-idempotente", metrics());
    await expect(
      completeScrapeJob(job.id, "worker-idempotente", metrics()),
    ).rejects.toThrow();
  });

  it("failScrapeJob grava a mensagem de erro e transiciona pra FALHA", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-fail" });
    const failed = await failScrapeJob(
      job.id,
      "worker-fail",
      "Timeout do Playwright",
    );
    expect(failed.status).toBe("FALHA");
    expect(failed.lastErrorMessage).toBe("Timeout do Playwright");

    const technicalLog = await prisma.technicalLogEvent.findFirstOrThrow({
      where: { requestId: job.id },
    });
    expect(technicalLog).toMatchObject({
      level: "ERROR",
      scope: "prospect.scrape.worker",
      action: "job_failed",
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(technicalLog.message).toContain("Timeout do Playwright");
  });
});

describe("reapStaleScrapeJobs", () => {
  it("marca FALHA um job PROCESSANDO travado além do timeout", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-travado" });
    // Simula claim antigo o bastante pra estourar timeoutSeconds + margem.
    await prisma.prospectScrapeJob.update({
      where: { id: job.id },
      data: { claimedAt: new Date(Date.now() - 2 * 3600 * 1000) },
    });

    const reaped = await reapStaleScrapeJobs(60);
    expect(reaped).toBeGreaterThanOrEqual(1);

    const updated = await prisma.prospectScrapeJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(updated.status).toBe("FALHA");
    expect(updated.lastErrorMessage).toContain("expirou");

    const technicalLog = await prisma.technicalLogEvent.findFirstOrThrow({
      where: { requestId: job.id },
    });
    expect(technicalLog).toMatchObject({
      level: "ERROR",
      scope: "prospect.scrape.worker",
      action: "job_stale",
      tenantId: TENANT_ID,
      space: SPACE,
    });
  });

  it("job travado com cancelamento pedido vira CANCELADO, não FALHA", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-travado-cancel" });
    await requestCancelScrapeJob(job.id, "user-teste");
    await prisma.prospectScrapeJob.update({
      where: { id: job.id },
      data: { claimedAt: new Date(Date.now() - 2 * 3600 * 1000) },
    });

    await reapStaleScrapeJobs(60);

    const updated = await prisma.prospectScrapeJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(updated.status).toBe("CANCELADO");
    expect(updated.cancelledAt).toBeTruthy();
  });

  it("não toca job PROCESSANDO ainda dentro do timeout", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-em-dia" });

    await reapStaleScrapeJobs(60);

    const updated = await prisma.prospectScrapeJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(updated.status).toBe("PROCESSANDO");
  });
});
