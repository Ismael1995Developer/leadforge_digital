/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `submitSitePackageLead` (Fase 9 — Prospecção/Aquisição Digital):
 * um lead TRIAL precisa cair na etapa "Teste 7 dias" do pipeline "Aquisição
 * Digital" (não mais Prospecção), resolvida por slug — nunca por
 * `Pipeline.name` como chave de negócio. Roda contra o tenant/space reais
 * (`leadforge`/`marketing`, únicos que `getActiveSitePackageById`/
 * `findOrCreatePublicClient` aceitam sem override) — só cria/limpa
 * SitePackage/Client/Deal deste teste, nunca DELETA Pipeline/PipelineStage
 * (compartilhados com o resto da suíte).
 *
 * `beforeAll` garante (sem nunca sobrescrever) que leadforge/marketing já
 * tem "Aquisição Digital"/"Teste 7 dias" antes do teste 12 rodar: num dev
 * DB com histórico (já passou pela migration 20260831135730 de verdade)
 * isso é sempre um no-op; numa base fresca (achado em CI — nada cria
 * Pipeline pra um tenant novo além do app em uso normal, e a suíte nunca
 * usa o fluxo TRIAL antes deste arquivo) essas duas linhas não existiriam
 * ainda, e o teste cairia no fallback documentado de `leads.ts` (Prospecção
 * + etapa inicial) em vez do cenário que este arquivo existe pra cobrir.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- leads.aquisicao-digital.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

// O lead TRIAL dispara o e-mail de boas-vindas do ciclo de vida (PR 4A):
// nunca alcança o SMTP real.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { prisma } from "@backend/lib/prisma";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import { submitSitePackageLead } from "./leads";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdPackageIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

beforeAll(async () => {
  const already = await prisma.pipelineStage.findFirst({
    where: {
      slug: "teste_7_dias",
      pipeline: { tenantId: TENANT_ID, space: SPACE, active: true },
    },
  });
  if (already) return;

  const prospeccao = await getDefaultPipeline(TENANT_ID, SPACE);
  const aquisicaoDigital = await prisma.pipeline.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: "Aquisição Digital",
      isDefault: false,
      order: prospeccao.order + 1,
    },
  });
  await prisma.pipelineStage.create({
    data: {
      pipelineId: aquisicaoDigital.id,
      name: "Teste 7 dias",
      slug: "teste_7_dias",
      color: "#22d3ee",
      category: "NEGOTIATION",
      order: 0,
      isInitial: false,
    },
  });
});

async function createTestPackage(
  overrides: Partial<{
    ctaType: "TRIAL" | "CUSTOM_URL" | "PROPOSAL" | "MERCADO_PAGO";
  }> = {},
) {
  const pkg = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      category: "PACOTES_DIGITAIS",
      name: `Pacote de teste ${randomUUID()}`,
      slug: `pacote-teste-${randomUUID()}`,
      ctaLabel: "Testar grátis",
      ctaType: overrides.ctaType ?? "TRIAL",
      trialDays: 7,
      active: true,
    },
  });
  createdPackageIds.push(pkg.id);
  return pkg;
}

function testLeadInput(sitePackageId: string) {
  return {
    sitePackageId,
    nome: `Lead de teste ${randomUUID()}`,
    whatsapp: "51999999999",
    email: `lead-${randomUUID()}@example.com`,
    personType: "PF" as const,
    cpfCnpj: "",
    marketingConsent: false,
  };
}

afterEach(async () => {
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { dealId: { in: dealIds } },
    });
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.emailDeliveryQueue.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  const packageIds = createdPackageIds.splice(0);
  if (packageIds.length) {
    await prisma.sitePackage.deleteMany({ where: { id: { in: packageIds } } });
  }
  vi.restoreAllMocks();
});

describe("submitSitePackageLead — TRIAL cai em Aquisição Digital (Fase 9)", () => {
  it("12. lead TRIAL novo: Deal nasce em 'Teste 7 dias', pipelineId já é o de Aquisição Digital", async () => {
    const pkg = await createTestPackage({ ctaType: "TRIAL" });

    const result = await submitSitePackageLead(testLeadInput(pkg.id));
    expect(result.dealId).not.toBeNull();
    createdClientIds.push(result.clientId);
    createdDealIds.push(result.dealId as string);

    const deal = await prisma.deal.findUniqueOrThrow({
      where: { id: result.dealId as string },
    });
    expect(deal.stage).toBe("NEGOTIATION");
    expect(deal.trialEndsAt).not.toBeNull();

    const stage = await prisma.pipelineStage.findUniqueOrThrow({
      where: { id: deal.stageId! },
    });
    expect(stage.slug).toBe("teste_7_dias");
    expect(stage.name).toBe("Teste 7 dias");

    const pipeline = await prisma.pipeline.findUniqueOrThrow({
      where: { id: deal.pipelineId! },
    });
    expect(pipeline.name).toBe("Aquisição Digital");
    expect(pipeline.id).toBe(stage.pipelineId); // Deal.pipelineId sempre coerente com Deal.stageId
  });

  it("lead não-TRIAL (CUSTOM_URL) continua indo pra etapa inicial de Prospecção", async () => {
    const pkg = await createTestPackage({ ctaType: "CUSTOM_URL" });

    const result = await submitSitePackageLead(testLeadInput(pkg.id));
    expect(result.dealId).not.toBeNull();
    createdClientIds.push(result.clientId);
    createdDealIds.push(result.dealId as string);

    const deal = await prisma.deal.findUniqueOrThrow({
      where: { id: result.dealId as string },
    });
    expect(deal.stage).toBe("NEW_LEAD");

    const pipeline = await prisma.pipeline.findUniqueOrThrow({
      where: { id: deal.pipelineId! },
    });
    expect(pipeline.name).toBe("Prospecção");

    const stage = await prisma.pipelineStage.findUniqueOrThrow({
      where: { id: deal.stageId! },
    });
    expect(stage.isInitial).toBe(true);
  });

  it("MERCADO_PAGO continua sem criar Deal (Checkout não muda de comportamento nesta PR)", async () => {
    const pkg = await createTestPackage({ ctaType: "MERCADO_PAGO" });

    const result = await submitSitePackageLead(testLeadInput(pkg.id));
    expect(result.dealId).toBeNull();
    createdClientIds.push(result.clientId);
  });
});
