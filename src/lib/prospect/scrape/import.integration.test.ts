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
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

import { prisma } from "@/lib/prisma";
import { maskPhone } from "@/utils/masks";
import { importScrapeCompaniesToCrm } from "./import";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

/** Gera um CNPJ com dígito verificador válido a partir de dígitos
 *  aleatórios — nunca um valor fixo/conhecido (ver comentário do arquivo). */
function randomValidCnpj(): string {
  const base = Array.from({ length: 12 }, () => Math.floor(Math.random() * 10));
  const checkDigit = (digits: number[]): number => {
    const weights =
      digits.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = digits.reduce((acc, d, i) => acc + d * weights[i], 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const dv1 = checkDigit(base);
  const dv2 = checkDigit([...base, dv1]);
  return [...base, dv1, dv2].join("");
}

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
    });

    const [first] = await importScrapeCompaniesToCrm([company.id]);
    trackClientForCleanup(first);

    const [second] = await importScrapeCompaniesToCrm([company.id]);

    expect(second.alreadyConverted).toBe(true);
    expect(second.clientId).toBe(first.clientId);
    expect(second.dealId).toBe(first.dealId);
  });
});
