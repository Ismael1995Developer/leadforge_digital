/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `getDealCommercialDiagnosis`/`saveDealCommercialDiagnosis` (PR 4):
 * merge determinístico por campo, escopo por tenant/space, eventos de
 * marco (started/completed) só na transição real, e que o GET nunca
 * persiste a sugestão de pré-preenchimento sozinho.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.commercial-diagnosis.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
// getDeal (usado por ambas as funções) resolve tenantId via
// getCurrentTenantId() internamente — mockado aqui pra apontar sempre pro
// tenant sintético do teste, nunca pro "leadforge" real.
vi.mock("@/lib/tenant/context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant/context")>();
  return { ...actual, getCurrentTenantId: vi.fn() };
});

import { prisma } from "@/lib/prisma";
import { getCurrentTenantId } from "@/lib/tenant/context";
import {
  getDealCommercialDiagnosis,
  saveDealCommercialDiagnosis,
} from "./repository";
import {
  OBJETIVO_PRINCIPAL_OPTIONS,
  PRINCIPAIS_DORES_OPTIONS,
  type CommercialDiagnosisPatch,
} from "./commercial-diagnosis";

const createdDealIds: string[] = [];

async function createTestDeal(tenantId: string, space = "marketing") {
  const deal = await prisma.deal.create({
    data: { tenantId, space, title: `Deal teste diagnóstico ${randomUUID()}` },
  });
  createdDealIds.push(deal.id);
  return deal;
}

function useTenant(tenantId: string) {
  vi.mocked(getCurrentTenantId).mockResolvedValue(tenantId);
}

afterEach(async () => {
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { dealId: { in: dealIds } },
    });
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  // Nunca vi.restoreAllMocks() aqui: getActiveSpaceId/getActiveSpace são
  // vi.fn() puros (não vi.spyOn) definidos 1x no factory do vi.mock acima —
  // "restaurar" um vi.fn() sem original apaga o mockResolvedValue, e a
  // partir do 2º teste getActiveSpaceId() passaria a resolver `undefined`,
  // fazendo o `where` do Prisma DROPAR o filtro de space (undefined é
  // "não filtrar" pro Prisma, não "igual a null") — reproduzido e
  // confirmado antes deste comentário. getCurrentTenantId é reconfigurado
  // explicitamente em todo teste via useTenant(), então não depende de
  // nenhuma limpeza aqui.
});

const FULL_PATCH: CommercialDiagnosisPatch = {
  presencaDigital: {
    site: "SIM",
    googleBusinessProfile: "SIM",
    instagram: "SIM",
    facebook: "SIM",
  },
  aquisicao: { metaAds: "SIM", googleAds: "SIM" },
  atendimento: { whatsappComercial: "SIM", crm: "SIM", automacoes: "SIM" },
  negocio: {
    objetivoPrincipal: [OBJETIVO_PRINCIPAL_OPTIONS[0]],
    principaisDores: [PRINCIPAIS_DORES_OPTIONS[0]],
  },
};

describe("PR 4 — Diagnóstico comercial progressivo (getDealCommercialDiagnosis/saveDealCommercialDiagnosis)", () => {
  it("1. Deal antigo (commercialDiagnosis null) abre normalmente: não iniciado, sem sugestão", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    const view = await getDealCommercialDiagnosis(deal.id);
    expect(view.commercialDiagnosis).toBeNull();
    expect(view.completion).toEqual({
      state: "nao_iniciado",
      answeredCount: 0,
      totalCount: 11,
    });
    expect(view.suggestedPrefill).toBeNull(); // sem Onboarding vinculado
  });

  it("2. GET nunca persiste nada, mesmo chamado várias vezes", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    await getDealCommercialDiagnosis(deal.id);
    await getDealCommercialDiagnosis(deal.id);

    const raw = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(raw.commercialDiagnosis).toBeNull();
  });

  it("3. save parcial: salva só o grupo/campo enviado, resto fica null", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    const result = await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: "SIM" },
    });
    expect(result.commercialDiagnosis?.presencaDigital.site).toBe("SIM");
    expect(result.commercialDiagnosis?.presencaDigital.instagram).toBeNull();
    expect(result.commercialDiagnosis?.aquisicao.metaAds).toBeNull();
    expect(result.completion.answeredCount).toBe(1);
  });

  it("4. segundo PATCH não apaga campos anteriores (merge por grupo/campo conhecido)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: "SIM", instagram: "NAO" },
    });
    const result = await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { facebook: "SIM" },
    });
    expect(result.commercialDiagnosis?.presencaDigital.site).toBe("SIM");
    expect(result.commercialDiagnosis?.presencaDigital.instagram).toBe("NAO");
    expect(result.commercialDiagnosis?.presencaDigital.facebook).toBe("SIM");
  });

  it("5. limpar um campo (null explícito) não afeta os demais campos do mesmo grupo", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: "SIM", instagram: "NAO" },
    });
    const result = await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: null },
    });
    expect(result.commercialDiagnosis?.presencaDigital.site).toBeNull();
    expect(result.commercialDiagnosis?.presencaDigital.instagram).toBe("NAO");
  });

  it("6. outro tenant não acessa (NotFoundError) — nem leitura nem escrita", async () => {
    const tenantA = `test-tenant-${randomUUID().slice(0, 8)}`;
    const tenantB = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantA);
    const deal = await createTestDeal(tenantA);

    useTenant(tenantB);
    await expect(getDealCommercialDiagnosis(deal.id)).rejects.toThrow(
      "Negócio não encontrado",
    );
    await expect(
      saveDealCommercialDiagnosis(deal.id, {
        presencaDigital: { site: "SIM" },
      }),
    ).rejects.toThrow("Negócio não encontrado");
  });

  it("7. outro space (mesmo tenant) não acessa — getActiveSpaceId fixo em 'marketing' no mock", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const dealSolar = await createTestDeal(tenantId, "solar");

    await expect(getDealCommercialDiagnosis(dealSolar.id)).rejects.toThrow(
      "Negócio não encontrado",
    );
  });

  it("8. evento deal.diagnosis_started é logado 1 vez ao sair de não iniciado, nunca de novo depois", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: "SIM" },
    });
    await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { instagram: "NAO" },
    });

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.diagnosis_started" },
    });
    expect(events).toHaveLength(1);
    expect(events[0].message).not.toMatch(/SIM|NAO/); // nunca ecoa valor de campo
  });

  it("9. evento deal.diagnosis_completed é logado 1 vez ao atingir 11/11, nunca de novo em save subsequente", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    await saveDealCommercialDiagnosis(deal.id, FULL_PATCH);
    await saveDealCommercialDiagnosis(deal.id, {
      negocio: { observacoes: "nota qualquer, não afeta conclusão" },
    });

    const completedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.diagnosis_completed" },
    });
    expect(completedEvents).toHaveLength(1);
    expect(completedEvents[0].metadata).toEqual({
      answeredCount: 11,
      totalCount: 11,
    });
  });

  it("10. limpar um campo depois de concluído (volta pra parcial) não duplica o evento completed", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    await saveDealCommercialDiagnosis(deal.id, FULL_PATCH);
    const afterClear = await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: null },
    });
    expect(afterClear.completion.state).toBe("parcial");

    const completedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.diagnosis_completed" },
    });
    expect(completedEvents).toHaveLength(1); // ainda só o primeiro, o clear não gerou outro
  });

  it("11. nenhum evento é logado quando o patch não muda o estado derivado (ex.: 2º save igual ao 1º, ainda parcial)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    useTenant(tenantId);
    const deal = await createTestDeal(tenantId);

    await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: "SIM" },
    });
    await saveDealCommercialDiagnosis(deal.id, {
      presencaDigital: { site: "NAO" }, // muda o valor, mas continua "parcial"
    });

    const events = await prisma.commercialFlowEvent.findMany({
      where: {
        dealId: deal.id,
        type: { in: ["deal.diagnosis_started", "deal.diagnosis_completed"] },
      },
    });
    expect(events).toHaveLength(1); // só o started do primeiro save
  });
});
