/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesmo
 * padrão dos demais `*.integration.test.ts` do projeto. Cobre a correção
 * pedida (telefone comum do Maps NUNCA vira Client.whatsapp), o mapeamento
 * expandido pro CRM (website/redes sociais/endereço estruturado) e o
 * isolamento de erro por empresa dentro de um lote de importação.
 *
 * IMPORTANTE — CNPJ de teste sempre GERADO, nunca fixo: um valor "conhecido"
 * (ex.: o CNPJ de teste público da Serasa) pode coincidir com um Client de
 * verdade já cadastrado neste banco de dev — a dedup por CPF/CNPJ acabaria
 * casando com um cliente real em vez de criar um novo, e o cleanup do teste
 * tentaria apagar dado real (só não apagou por sorte de uma FK de Contract
 * ter barrado — foi assim que este comentário nasceu). `randomValidCnpj()`
 * gera um CNPJ com dígito verificador válido a partir de dígitos
 * aleatórios, praticamente impossível de colidir com um CNPJ real.
 *
 * Como rodar localmente (exige TEST_DATABASE_URL — ver
 * `requireTestDatabaseUrl()`/`test/guard-database.ts`, nunca cai pra
 * DATABASE_URL/.env):
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npx prisma migrate deploy
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npm run test -- prospect/scrape/import.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";
import { randomValidCnpj } from "../../../../../test/random-documento";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import { maskPhone } from "@backend/lib/shared/masks";
import {
  getDealCommercialDiagnosis,
  saveDealCommercialDiagnosis,
} from "@backend/lib/crm/repository";
import {
  importAllScrapeJobsToCrm,
  importScrapeCompaniesToCrm,
  importScrapeJobToCrm,
} from "./import";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdClientIds: string[] = [];
const createdCompanyIds: string[] = [];

async function createCompany(
  overrides: Partial<
    Parameters<typeof prisma.prospectCompany.create>[0]["data"]
  > = {},
) {
  const company = await prisma.prospectCompany.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      source: "GOOGLE_MAPS_SCRAPER",
      externalId: `place_${randomUUID()}`,
      name: `Empresa ${randomUUID()}`,
      status: "COLETADA",
      ...overrides,
    },
  });
  createdCompanyIds.push(company.id);
  return company;
}

async function recordEvidence(
  companyId: string,
  payload: {
    checked?: Record<string, "GOOGLE_MAPS" | "WEBSITE" | "JSON_LD">;
    sources?: Record<string, "GOOGLE_MAPS" | "WEBSITE" | "JSON_LD">;
  },
): Promise<void> {
  await prisma.prospectEvent.create({
    data: {
      companyId,
      type: "coletada",
      payload,
    },
  });
}

/** Só marca o Client pra limpeza se este teste REALMENTE o criou — nunca
 *  registra um Client encontrado por dedup (poderia ser dado real de outro
 *  fluxo, ver comentário do arquivo). */
function trackClientForCleanup(result: {
  clientId: string;
  clientCreated: boolean;
}): void {
  if (result.clientCreated && result.clientId) {
    createdClientIds.push(result.clientId);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  const companyIds = createdCompanyIds.splice(0);
  if (companyIds.length) {
    await prisma.prospectEvent.deleteMany({
      where: { companyId: { in: companyIds } },
    });
    await prisma.prospectCompany.deleteMany({
      where: { id: { in: companyIds } },
    });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.deal.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

describe("importScrapeCompaniesToCrm (integração — Postgres real)", () => {
  it("1. telefone comum do Maps NUNCA vira Client.whatsapp — vai em Client.phone", async () => {
    const company = await createCompany({
      phone: "8199998888",
      email: `${randomUUID()}@empresa.com`,
      // whatsapp AUSENTE de propósito — nada confirmou que é WhatsApp.
    });

    const [result] = await importScrapeCompaniesToCrm([company.id]);
    expect(result.clientCreated).toBe(true);
    trackClientForCleanup(result);

    const client = await prisma.client.findUniqueOrThrow({
      where: { id: result.clientId },
    });
    expect(client.phone).toBe("8199998888");
    expect(client.whatsapp).toBeNull();
    const diagnosis = await getDealCommercialDiagnosis(result.dealId);
    expect(diagnosis.commercialDiagnosis).toBeNull();
  });

  it("1b. grava o ID do lugar do Maps no cliente (chave para a busca não recoletar)", async () => {
    const hex = () => randomUUID().replace(/-/g, "").slice(0, 16);
    const placeId = `0x${hex()}:0x${hex()}`;
    const company = await createCompany({
      externalId: placeId,
      email: `${randomUUID()}@empresa.com`,
    });
    const semFeatureId = await createCompany({
      externalId: `https://www.google.com/maps/place/x/${randomUUID()}`,
      email: `${randomUUID()}@empresa.com`,
    });

    const results = await importScrapeCompaniesToCrm([
      company.id,
      semFeatureId.id,
    ]);
    results.forEach(trackClientForCleanup);

    const byCompany = new Map(results.map((r) => [r.companyId, r.clientId]));
    const client = await prisma.client.findUniqueOrThrow({
      where: { id: byCompany.get(company.id) },
    });
    expect(client.googleMapsPlaceId).toBe(placeId);
    // URL inteira (fallback do scraper) não é estável — não vira chave.
    const other = await prisma.client.findUniqueOrThrow({
      where: { id: byCompany.get(semFeatureId.id) },
    });
    expect(other.googleMapsPlaceId).toBeNull();
  });

  it("2. company.whatsapp confirmado (ex.: link wa.me no enriquecimento) vai em Client.whatsapp", async () => {
    const rawWhatsapp = "81999998888"; // 11 dígitos: DDD + celular
    const company = await createCompany({
      phone: "8199998888",
      whatsapp: rawWhatsapp,
      email: `${randomUUID()}@empresa.com`,
    });

    const [result] = await importScrapeCompaniesToCrm([company.id]);
    expect(result.clientCreated).toBe(true);
    trackClientForCleanup(result);

    const client = await prisma.client.findUniqueOrThrow({
      where: { id: result.clientId },
    });
    expect(client.phone).toBe("8199998888");
    expect(client.whatsapp).toBe(maskPhone(rawWhatsapp));
    const diagnosis = await getDealCommercialDiagnosis(result.dealId);
    expect(diagnosis.commercialDiagnosis?.atendimento.whatsappComercial).toBe(
      "SIM",
    );
  });

  it("3. mapeia website/instagram/facebook/linkedin e endereço estruturado pro Client", async () => {
    const company = await createCompany({
      email: `${randomUUID()}@empresa.com`,
      website: "https://empresa.com.br",
      instagram: "https://instagram.com/empresa",
      facebook: "https://facebook.com/empresa",
      linkedin: "https://linkedin.com/company/empresa",
      street: "Rua das Flores",
      number: "123",
      neighborhood: "Centro",
      city: "Recife",
      state: "PE",
      zipCode: "50000-000",
      tradeName: "Empresa Fantasia",
    });

    const [result] = await importScrapeCompaniesToCrm([company.id]);
    expect(result.clientCreated).toBe(true);
    trackClientForCleanup(result);

    const client = await prisma.client.findUniqueOrThrow({
      where: { id: result.clientId },
    });
    expect(client.companyName).toBe("Empresa Fantasia");
    expect(client.website).toBe("https://empresa.com.br");
    expect(client.instagram).toBe("https://instagram.com/empresa");
    expect(client.facebook).toBe("https://facebook.com/empresa");
    expect(client.linkedin).toBe("https://linkedin.com/company/empresa");
    expect(client.streetName).toBe("Rua das Flores");
    expect(client.streetNumber).toBe("123");
    expect(client.neighborhood).toBe("Centro");
    expect(client.city).toBe("Recife");
    expect(client.state).toBe("PE");

    const diagnosis = await getDealCommercialDiagnosis(result.dealId);
    expect(diagnosis.commercialDiagnosis?.presencaDigital).toMatchObject({
      site: "SIM",
      instagram: "SIM",
      facebook: "SIM",
    });
    expect(diagnosis.digitalPresenceLinks).toEqual({
      site: "https://empresa.com.br",
      instagram: "https://instagram.com/empresa",
      facebook: "https://facebook.com/empresa",
    });
    const conversionEvent = await prisma.prospectEvent.findFirstOrThrow({
      where: { companyId: company.id, type: "convertida" },
    });
    expect(conversionEvent.payload).toMatchObject({
      diagnosisPrefill: {
        source: "PROSPECT_IMPORT",
        fields: {
          "presencaDigital.site": { status: "SIM" },
          "presencaDigital.instagram": { status: "SIM" },
          "presencaDigital.facebook": { status: "SIM" },
        },
      },
    });
  });

  it("3a. website presente e Instagram sem evidência de verificação mantém Instagram não verificado", async () => {
    const company = await createCompany({
      email: `${randomUUID()}@empresa.com`,
      website: "https://empresa-sem-social.com.br",
    });
    await recordEvidence(company.id, {
      sources: { website: "GOOGLE_MAPS" },
      checked: { website: "GOOGLE_MAPS" },
    });

    const [result] = await importScrapeCompaniesToCrm([company.id]);
    trackClientForCleanup(result);
    const diagnosis = await getDealCommercialDiagnosis(result.dealId);

    expect(diagnosis.commercialDiagnosis?.presencaDigital.site).toBe("SIM");
    expect(diagnosis.commercialDiagnosis?.presencaDigital.instagram).toBeNull();
  });

  it("3b. rede efetivamente verificada e ausente vira NAO", async () => {
    const company = await createCompany({
      email: `${randomUUID()}@empresa.com`,
      website: "https://empresa-verificada.com.br",
    });
    await recordEvidence(company.id, {
      checked: { instagram: "WEBSITE" },
    });

    const [result] = await importScrapeCompaniesToCrm([company.id]);
    trackClientForCleanup(result);
    const diagnosis = await getDealCommercialDiagnosis(result.dealId);

    expect(diagnosis.commercialDiagnosis?.presencaDigital.instagram).toBe(
      "NAO",
    );
  });

  it("4. endereço livre (sem street/number/neighborhood) vira nota, não campo estruturado furado", async () => {
    const company = await createCompany({
      email: `${randomUUID()}@empresa.com`,
      address: "Av. Boa Viagem, 1000, Recife - PE",
      // street/number/neighborhood ausentes — só o endereço livre do Maps.
    });

    const [result] = await importScrapeCompaniesToCrm([company.id]);
    expect(result.clientCreated).toBe(true);
    trackClientForCleanup(result);

    const client = await prisma.client.findUniqueOrThrow({
      where: { id: result.clientId },
    });
    expect(client.streetName).toBeNull();
    expect(client.notes).toContain("Av. Boa Viagem, 1000, Recife - PE");
  });

  it("4a. reimportação nunca substitui avaliação manual e só completa campo nulo", async () => {
    const company = await createCompany({
      email: `${randomUUID()}@empresa.com`,
      website: "https://empresa-manual.com.br",
    });
    const [first] = await importScrapeCompaniesToCrm([company.id]);
    trackClientForCleanup(first);

    await saveDealCommercialDiagnosis(first.dealId, {
      presencaDigital: { site: "NAO", instagram: "NAO_SE_APLICA" },
    });
    await prisma.prospectCompany.update({
      where: { id: company.id },
      data: { facebook: "https://facebook.com/empresa-manual" },
    });
    await recordEvidence(company.id, {
      sources: { facebook: "WEBSITE" },
    });

    await importScrapeCompaniesToCrm([company.id]);
    const diagnosis = await getDealCommercialDiagnosis(first.dealId);

    expect(diagnosis.commercialDiagnosis?.presencaDigital).toMatchObject({
      site: "NAO",
      instagram: "NAO_SE_APLICA",
      facebook: "SIM",
    });
  });

  it("4b. Client encontrado por dedup não é duplicado nem gera falso NAO sobre dado existente", async () => {
    const email = `${randomUUID()}@empresa.com`;
    const original = await createCompany({
      email,
      website: "https://cliente-existente.com.br",
    });
    const [first] = await importScrapeCompaniesToCrm([original.id]);
    trackClientForCleanup(first);
    await saveDealCommercialDiagnosis(first.dealId, {
      presencaDigital: { site: "NAO" },
    });

    const duplicate = await createCompany({
      email,
      facebook: "https://facebook.com/cliente-existente",
    });
    await recordEvidence(duplicate.id, {
      checked: { website: "GOOGLE_MAPS", instagram: "WEBSITE" },
      sources: { facebook: "WEBSITE" },
    });

    const [second] = await importScrapeCompaniesToCrm([duplicate.id]);
    expect(second.clientCreated).toBe(false);
    expect(second.clientId).toBe(first.clientId);
    expect(
      await prisma.client.count({
        where: { tenantId: TENANT_ID, space: SPACE, email },
      }),
    ).toBe(1);

    const originalDiagnosis = await getDealCommercialDiagnosis(first.dealId);
    expect(originalDiagnosis.commercialDiagnosis?.presencaDigital.site).toBe(
      "NAO",
    );
    const newDiagnosis = await getDealCommercialDiagnosis(second.dealId);
    expect(newDiagnosis.commercialDiagnosis?.presencaDigital).toMatchObject({
      site: null,
      instagram: "NAO",
      facebook: "SIM",
    });
  });

  it("5. empresa com CNPJ inválido no lote não derruba a importação das demais", async () => {
    const bad = await createCompany({
      email: `${randomUUID()}@ruim.com`,
      cnpj: "11222333000199", // dígito verificador errado
    });
    const good = await createCompany({
      email: `${randomUUID()}@boa.com`,
    });

    const results = await importScrapeCompaniesToCrm([bad.id, good.id]);
    const badResult = results.find((r) => r.companyId === bad.id);
    const goodResult = results.find((r) => r.companyId === good.id);

    expect(badResult?.error).toBeTruthy();
    expect(badResult?.clientId).toBe("");
    expect(goodResult?.error).toBeUndefined();
    expect(goodResult?.clientCreated).toBe(true);
    if (goodResult) trackClientForCleanup(goodResult);

    // A empresa que falhou continua COLETADA (não virou CONVERTIDA à toa).
    const badCompany = await prisma.prospectCompany.findUniqueOrThrow({
      where: { id: bad.id },
    });
    expect(badCompany.status).toBe("COLETADA");
  });

  it("6. CNPJ válido (gerado) é aceito e normalizado", async () => {
    const cnpj = randomValidCnpj();
    const company = await createCompany({
      email: `${randomUUID()}@empresa.com`,
      cnpj,
    });

    const [result] = await importScrapeCompaniesToCrm([company.id]);
    expect(result.error).toBeUndefined();
    expect(result.clientCreated).toBe(true);
    trackClientForCleanup(result);

    const client = await prisma.client.findUniqueOrThrow({
      where: { id: result.clientId },
    });
    expect(client.cpfCnpj?.replace(/\D/g, "")).toBe(cnpj);
  });

  it("7. reimportar empresa já CONVERTIDA é idempotente — não cria Client/Deal duplicado", async () => {
    const company = await createCompany({
      email: `${randomUUID()}@empresa.com`,
      website: "https://empresa-idempotente.com.br",
    });

    const [first] = await importScrapeCompaniesToCrm([company.id]);
    trackClientForCleanup(first);
    const diagnosisBefore = await getDealCommercialDiagnosis(first.dealId);

    const [second] = await importScrapeCompaniesToCrm([company.id]);
    const diagnosisAfter = await getDealCommercialDiagnosis(first.dealId);

    expect(second.alreadyConverted).toBe(true);
    expect(second.clientId).toBe(first.clientId);
    expect(second.dealId).toBe(first.dealId);
    expect(diagnosisAfter.commercialDiagnosis?.updatedAt).toBe(
      diagnosisBefore.commercialDiagnosis?.updatedAt,
    );
    expect(
      await prisma.deal.count({
        where: { tenantId: TENANT_ID, space: SPACE, clientId: first.clientId },
      }),
    ).toBe(1);
  });
});

describe("importScrapeJobToCrm — 'Importar todos' de uma busca", () => {
  const createdJobIds: string[] = [];
  const createdSearchIds: string[] = [];

  /** Busca + execução direto no banco. As empresas NÃO recebem `searchId`:
   *  quem diz que pertencem à execução é o evento `results_appended` (como o
   *  worker grava), e assim a limpeza não depende da ordem dos afterEach. */
  async function seedJob(
    status: "CONCLUIDO" | "PROCESSANDO" = "CONCLUIDO",
    space: string = SPACE,
  ) {
    const search = await prisma.prospectSearch.create({
      data: { tenantId: TENANT_ID, space, name: `Busca ${randomUUID()}` },
    });
    createdSearchIds.push(search.id);
    const job = await prisma.prospectScrapeJob.create({
      data: {
        tenantId: TENANT_ID,
        space,
        searchId: search.id,
        status,
        maxResults: 10,
      },
    });
    createdJobIds.push(job.id);
    return job;
  }

  async function appendToJob(jobId: string, companyIds: string[]) {
    await prisma.prospectScrapeJobEvent.create({
      data: { jobId, type: "results_appended", payload: { companyIds } },
    });
  }

  afterEach(async () => {
    const jobIds = createdJobIds.splice(0);
    if (jobIds.length) {
      await prisma.prospectScrapeJobEvent.deleteMany({
        where: { jobId: { in: jobIds } },
      });
      await prisma.prospectScrapeJob.deleteMany({
        where: { id: { in: jobIds } },
      });
    }
    const searchIds = createdSearchIds.splice(0);
    if (searchIds.length) {
      await prisma.prospectSearch.deleteMany({
        where: { id: { in: searchIds } },
      });
    }
  });

  it("8. importa todas as empresas da busca, pulando as já importadas e as descartadas", async () => {
    const job = await seedJob();
    const a = await createCompany();
    const b = await createCompany();
    const descartada = await createCompany({ status: "DESCARTADA" });
    const jaImportada = await createCompany({ status: "CONVERTIDA" });
    // Mesmo espaço, mas de OUTRA busca: "todos" não pode alcançá-la.
    const deOutraBusca = await createCompany();
    await appendToJob(job.id, [a.id, b.id, descartada.id, jaImportada.id]);

    const results = await importScrapeJobToCrm(job.id);
    results.forEach(trackClientForCleanup);

    expect(results.map((r) => r.companyId).sort()).toEqual([a.id, b.id].sort());
    expect(results.every((r) => !r.error && r.clientCreated)).toBe(true);
    const status = async (id: string) =>
      (await prisma.prospectCompany.findUniqueOrThrow({ where: { id } }))
        .status;
    expect(await status(a.id)).toBe("CONVERTIDA");
    expect(await status(b.id)).toBe("CONVERTIDA");
    expect(await status(descartada.id)).toBe("DESCARTADA");
    expect(await status(deOutraBusca.id)).toBe("COLETADA");
  });

  it("9. clicar de novo não duplica nada: devolve lista vazia", async () => {
    const job = await seedJob();
    const a = await createCompany();
    await appendToJob(job.id, [a.id]);

    const [first] = await importScrapeJobToCrm(job.id);
    trackClientForCleanup(first);

    expect(await importScrapeJobToCrm(job.id)).toEqual([]);
    expect(
      await prisma.deal.count({
        where: { tenantId: TENANT_ID, space: SPACE, clientId: first.clientId },
      }),
    ).toBe(1);
  });

  it("10. busca ainda em andamento é recusada — o worker segue anexando empresas", async () => {
    const job = await seedJob("PROCESSANDO");
    const a = await createCompany();
    await appendToJob(job.id, [a.id]);

    await expect(importScrapeJobToCrm(job.id)).rejects.toThrow(/em andamento/);
    expect(
      (await prisma.prospectCompany.findUniqueOrThrow({ where: { id: a.id } }))
        .status,
    ).toBe("COLETADA");
  });

  it("11. busca de outro espaço não é encontrada", async () => {
    const job = await seedJob("CONCLUIDO", "particular");
    await expect(importScrapeJobToCrm(job.id)).rejects.toThrow(
      "Busca não encontrada.",
    );
  });

  /** Busca com empresas anexadas e `resultCount` como o worker deixa. */
  async function seedJobWith(
    status: "CONCLUIDO" | "PROCESSANDO",
    companyIds: string[],
    space: string = SPACE,
  ) {
    const job = await seedJob(status, space);
    await prisma.prospectScrapeJob.update({
      where: { id: job.id },
      data: { resultCount: companyIds.length },
    });
    await appendToJob(job.id, companyIds);
    return job;
  }

  it("12. 'todas as buscas' importa as de todas as buscas terminadas, uma vez só cada empresa", async () => {
    const a = await createCompany();
    const b = await createCompany();
    const compartilhada = await createCompany();
    const descartada = await createCompany({ status: "DESCARTADA" });
    await seedJobWith("CONCLUIDO", [a.id, compartilhada.id, descartada.id]);
    await seedJobWith("CONCLUIDO", [b.id, compartilhada.id]);

    const results = await importAllScrapeJobsToCrm();
    results.forEach(trackClientForCleanup);

    const mine = results.filter((r) =>
      [a.id, b.id, compartilhada.id, descartada.id].includes(r.companyId),
    );
    expect(mine.map((r) => r.companyId).sort()).toEqual(
      [a.id, b.id, compartilhada.id].sort(),
    );
    expect(mine.every((r) => !r.error && r.clientCreated)).toBe(true);
    expect(
      (
        await prisma.prospectCompany.findUniqueOrThrow({
          where: { id: descartada.id },
        })
      ).status,
    ).toBe("DESCARTADA");
    expect(
      await prisma.deal.count({
        where: {
          tenantId: TENANT_ID,
          space: SPACE,
          clientId: mine.find((r) => r.companyId === compartilhada.id)!
            .clientId,
        },
      }),
    ).toBe(1);
  });

  it("13. 'todas as buscas' deixa de fora a busca em andamento e a de outro espaço", async () => {
    const andamento = await createCompany();
    const outroEspaco = await createCompany({ space: "particular" });
    await seedJobWith("PROCESSANDO", [andamento.id]);
    await seedJobWith("CONCLUIDO", [outroEspaco.id], "particular");

    const results = await importAllScrapeJobsToCrm();
    results.forEach(trackClientForCleanup);

    const ids = results.map((r) => r.companyId);
    expect(ids).not.toContain(andamento.id);
    expect(ids).not.toContain(outroEspaco.id);
  });

  it("14. 'todas as buscas' clicada de novo não duplica nada", async () => {
    const a = await createCompany();
    await seedJobWith("CONCLUIDO", [a.id]);

    const first = await importAllScrapeJobsToCrm();
    first.forEach(trackClientForCleanup);
    const second = await importAllScrapeJobsToCrm();

    expect(first.map((r) => r.companyId)).toContain(a.id);
    expect(second.map((r) => r.companyId)).not.toContain(a.id);
  });
});
