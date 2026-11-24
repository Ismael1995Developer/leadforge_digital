/**
 * Onboarding configurável (Feature-052.2): a semente da migration reproduz o
 * checklist fixo, o progresso nunca vaza entre organizações e "continuar
 * depois" é idempotente.
 */
import { randomUUID } from "crypto";
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import { buildChecklist, loadOnboardingFacts } from "./checklist";
import {
  LEGISPRO_PRODUCT,
  loadConfiguredOnboarding,
  loadLegisproOnboarding,
  snoozeOnboarding,
  snoozeOnboardingFor,
} from "./configured";

const RUN = `onb${Date.now()}`;
const tenantIds: string[] = [];
const orgIds: string[] = [];

async function org() {
  const tenantId = `${RUN}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  tenantIds.push(tenantId);
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${tenantId}`, tenantId },
  });
  orgIds.push(o.id);
  return { id: o.id, tenantId };
}

afterAll(async () => {
  await prisma.saasProductUsageSnapshot.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasOnboardingProgress.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.crmContact.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("onboarding configurável (052.2)", () => {
  it("a semente reproduz o checklist fixo, passo a passo", async () => {
    const a = await org();
    await prisma.crmContact.create({
      data: { tenantId: a.tenantId, space: "marketing", name: RUN },
    });
    const configurado = await loadConfiguredOnboarding(prisma, a.tenantId);
    const fixo = buildChecklist(await loadOnboardingFacts(prisma, a.tenantId));
    expect(configurado.steps.map((s) => [s.label, s.href, s.done])).toEqual(
      fixo.steps.map((s) => [s.label, s.href, s.done]),
    );
    expect(configurado.done).toBe(1);
  });

  it("grava a primeira conclusão só da própria organização (A × B)", async () => {
    const a = await org();
    const b = await org();
    await prisma.crmContact.create({
      data: { tenantId: a.tenantId, space: "marketing", name: RUN },
    });
    const t1 = new Date("2026-11-24T10:00:00Z");
    await loadConfiguredOnboarding(prisma, a.tenantId, t1);
    await loadConfiguredOnboarding(prisma, b.tenantId, t1);
    const doA = await prisma.saasOnboardingProgress.findMany({
      where: { organizationId: a.id, firstDoneAt: { not: null } },
    });
    const doB = await prisma.saasOnboardingProgress.findMany({
      where: { organizationId: b.id, firstDoneAt: { not: null } },
    });
    expect(doA).toHaveLength(1);
    expect(doB).toHaveLength(0);
    // Ver de novo não muda a data da primeira conclusão.
    await loadConfiguredOnboarding(prisma, a.tenantId, new Date("2026-12-01Z"));
    const again = await prisma.saasOnboardingProgress.findFirst({
      where: { organizationId: a.id, firstDoneAt: { not: null } },
    });
    expect(again?.firstDoneAt?.toISOString()).toBe(t1.toISOString());
  });

  it("continuar depois esconde por 3 dias, é idempotente e não vaza", async () => {
    const a = await org();
    const b = await org();
    const now = new Date("2026-11-24T12:00:00Z");
    const r1 = await snoozeOnboarding(prisma, a.tenantId, now);
    const r2 = await snoozeOnboarding(prisma, a.tenantId, now);
    expect(r1.snoozedUntil).toBe("2026-11-27T12:00:00.000Z");
    expect(r2).toEqual(r1);
    expect(
      (await loadConfiguredOnboarding(prisma, a.tenantId, now)).snoozedUntil,
    ).toBe(r1.snoozedUntil);
    expect(
      (await loadConfiguredOnboarding(prisma, b.tenantId, now)).snoozedUntil,
    ).toBeNull();
    // Passado o prazo, o cartão volta.
    const depois = new Date("2026-11-28T00:00:00Z");
    expect(
      (await loadConfiguredOnboarding(prisma, a.tenantId, depois)).snoozedUntil,
    ).toBeNull();
  });
});

describe("onboarding do LegisPro (052.4)", () => {
  const facts = {
    members: 1,
    lastLoginAt: null,
    clients: 2,
    processes: 0,
    importsCompleted: 1,
    oabConfigured: false,
    officeContactFilled: true,
    ageDays: 5,
  };

  it("sem foto de uso ou sem escritório, o cartão não aparece", async () => {
    const a = await org();
    const r = await loadLegisproOnboarding(prisma, a.id);
    expect(r.total).toBe(0);
    expect(r.complete).toBe(false);
  });

  it("conclui pelos fatos da foto e grava a 1ª conclusão só da própria organização", async () => {
    const a = await org();
    const b = await org();
    await prisma.saasProductUsageSnapshot.create({
      data: {
        organizationId: a.id,
        productKey: LEGISPRO_PRODUCT,
        facts,
        capturedAt: new Date(),
      },
    });
    const r = await loadLegisproOnboarding(prisma, a.id);
    expect(r.steps.map((s) => [s.href, s.done])).toEqual([
      ["/painel/configuracoes", true],
      ["/painel/clientes", true],
      ["/painel/processos", true],
      ["/painel/configuracoes/publicacoes", false],
    ]);
    expect(r.done).toBe(3);
    const doneA = await prisma.saasOnboardingProgress.count({
      where: { organizationId: a.id, firstDoneAt: { not: null } },
    });
    const doneB = await prisma.saasOnboardingProgress.count({
      where: { organizationId: b.id },
    });
    expect(doneA).toBe(3);
    expect(doneB).toBe(0);
    // O passo do Flow da mesma organização não aparece no cartão do LegisPro.
    expect(r.steps.some((s) => s.href.startsWith("/flow"))).toBe(false);
  });

  it("continuar depois vale só para o produto e a organização", async () => {
    const a = await org();
    const b = await org();
    for (const o of [a, b]) {
      await prisma.saasProductUsageSnapshot.create({
        data: {
          organizationId: o.id,
          productKey: LEGISPRO_PRODUCT,
          facts,
          capturedAt: new Date(),
        },
      });
    }
    const now = new Date();
    const r1 = await snoozeOnboardingFor(prisma, a.id, LEGISPRO_PRODUCT, now);
    expect(r1.snoozedUntil).not.toBeNull();
    expect((await loadLegisproOnboarding(prisma, a.id, now)).snoozedUntil).toBe(
      r1.snoozedUntil,
    );
    expect(
      (await loadLegisproOnboarding(prisma, b.id, now)).snoozedUntil,
    ).toBeNull();
    // O adiamento do LegisPro não esconde o cartão do Flow.
    expect(
      (await loadConfiguredOnboarding(prisma, a.tenantId, now)).snoozedUntil,
    ).toBeNull();
  });
});
