/**
 * Gravação parcial dos parâmetros — Postgres real.
 *
 * A aba "Operação" e a aba "Parâmetros" gravam no MESMO registro, cada uma
 * dona de metade dos campos. O risco de tornar os campos de preço opcionais é
 * o oposto do bug original: em vez de recusar tudo, gravar `undefined` por
 * cima e zerar margem, impostos e horas produtivas de quem só queria mudar o
 * SLA de triagem. É isso que estes testes vigiam.
 *
 * Como rodar localmente:
 *   npm run test -- precifica/repository.settings-partial
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sem `importOriginal`: carregar o módulo real puxa `@/auth` e o NextAuth
// inteiro, que não resolve sob o Vitest (mesma causa já documentada em
// tarefas/repository.timer.integration.test.ts). O repositório de parâmetros
// só usa `getActiveSpaceId`, então o dublê cobre tudo que ele precisa.
// `repository.ts` passou a importar `./tenant` → `ownership` → `@/auth`
// (resolução de tenant no servidor). Sem o dublê, carregar o módulo puxa o
// NextAuth inteiro, que não resolve sob o Vitest.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));

import { prisma } from "@backend/lib/prisma";
import { getPricingSettings, updatePricingSettings } from "./repository";

const SPACE = "marketing";
const TENANT = "leadforge";

/** Estado conhecido antes de cada teste, para o "depois" significar algo. */
const PRECO = {
  productiveHoursMonth: 160,
  defaultMargin: 0.3,
  minimumMargin: 0.1,
  operationalReserve: 0.05,
  defaultTaxRate: 0.06,
  defaultCommission: 0.04,
  roundingMode: "MULT_10" as const,
};

const OPERACAO = {
  ticketTriageSlaHours: 24,
  ticketTriagePresetHours: [4, 8, 24, 48],
  planningDefaultMinutes: 120,
  planningMaxMinutes: 300,
  warrantyDefaultDays: 30,
  warrantyPresetDays: [15, 30, 60, 90],
};

let original: Awaited<ReturnType<typeof getPricingSettings>> | null = null;

beforeEach(async () => {
  // Guarda o registro real do banco de teste para devolvê-lo no fim: estes
  // parâmetros são compartilhados por outras suítes.
  original = await getPricingSettings();
  await updatePricingSettings(PRECO);
});

afterEach(async () => {
  if (!original) return;
  await prisma.pricingSettings.update({
    where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
    data: {
      productiveHoursMonth: original.productiveHoursMonth,
      defaultMargin: original.defaultMargin,
      minimumMargin: original.minimumMargin,
      operationalReserve: original.operationalReserve,
      defaultTaxRate: original.defaultTaxRate,
      defaultCommission: original.defaultCommission,
      roundingRule: original.roundingRule,
    },
  });
  // Sem `restoreAllMocks` aqui: ele devolveria `getActiveSpaceId` ao original
  // (que precisa de sessão) e os testes seguintes ficariam sem espaço ativo.
});

describe("updatePricingSettings — cada aba grava só o que é dela", () => {
  it("salvar a Operação NÃO apaga margem, impostos nem horas produtivas", async () => {
    const depois = await updatePricingSettings(OPERACAO);

    // O que a aba mandou, mudou.
    expect(depois.ticketTriageSlaHours).toBe(24);
    expect(depois.warrantyDefaultDays).toBe(30);
    // O que ela não mandou, ficou — este é o ponto do teste.
    expect(depois.defaultMargin).toBe(0.3);
    expect(depois.minimumMargin).toBe(0.1);
    expect(depois.defaultTaxRate).toBe(0.06);
    expect(depois.defaultCommission).toBe(0.04);
    expect(depois.productiveHoursMonth).toBe(160);
    expect(depois.operationalReserve).toBe(0.05);
  });

  it("salvar os Parâmetros NÃO apaga o SLA nem a garantia", async () => {
    await updatePricingSettings(OPERACAO);
    const depois = await updatePricingSettings({
      ...PRECO,
      defaultMargin: 0.35,
    });

    expect(depois.defaultMargin).toBe(0.35);
    expect(depois.ticketTriageSlaHours).toBe(24);
    expect(depois.warrantyDefaultDays).toBe(30);
    expect(depois.warrantyPresetDays).toEqual([15, 30, 60, 90]);
  });

  it("a regra dos 100% julga o valor FINAL, não só o que veio no payload", async () => {
    // Margem 0,30 já salva; o payload manda só impostos altos. Somados
    // passam de 100%, e a recusa tem que acontecer — se a checagem olhasse
    // apenas o payload, ela veria `undefined` e deixaria passar.
    await expect(
      updatePricingSettings({ defaultTaxRate: 0.8, defaultCommission: 0.1 }),
    ).rejects.toThrow(/100%/);

    // E nada foi gravado pela metade.
    const atual = await getPricingSettings();
    expect(atual.defaultTaxRate).toBe(0.06);
  });

  it("margem mínima acima da padrão JÁ SALVA também é recusada", async () => {
    await expect(updatePricingSettings({ minimumMargin: 0.9 })).rejects.toThrow(
      /mínima/,
    );
  });

  it("planejamento padrão acima do máximo JÁ SALVO também é recusado", async () => {
    await updatePricingSettings(OPERACAO); // máximo = 300 min
    await expect(
      updatePricingSettings({ planningDefaultMinutes: 600 }),
    ).rejects.toThrow(/planejamento/i);
  });
});
