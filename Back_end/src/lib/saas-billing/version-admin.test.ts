import { describe, expect, it } from "vitest";
import {
  acceptTransitionSchema,
  adminReleaseSchema,
  adminTransitionSchema,
} from "./validation";
import { adminTransitions, assertReleaseSurfaceOpen } from "./version-admin";

const ORG = "org-12345678";
const HASH = "a".repeat(64);

describe("corpo da administração de transições", () => {
  it("aceita simular, agendar e cancelar com os campos esperados", () => {
    for (const body of [
      {
        action: "simulate",
        productKey: "leadforge_flow",
        organizationIds: [ORG],
      },
      {
        action: "schedule",
        productKey: "erp_juridico",
        organizationIds: [ORG],
        reason: "Motivo escrito da transição",
      },
      {
        action: "cancel",
        transitionId: "trans-12345",
        reason: "Motivo do cancelamento",
      },
      {
        action: "apply",
        transitionId: "trans-12345",
        reason: "Aplicação explícita da organização Free",
      },
    ]) {
      expect(adminTransitionSchema.safeParse(body).success).toBe(true);
    }
  });

  it("recusa versão de destino, organização, valor e preço vindos do corpo", () => {
    const base = {
      action: "schedule",
      productKey: "erp_juridico",
      organizationIds: [ORG],
      reason: "Motivo escrito da transição",
    };
    for (const extra of [
      { toVersionId: "versao-12345678" },
      { amountCents: 1 },
      { priceCents: 1 },
      { organizationId: ORG },
      { consent: true },
    ]) {
      expect(
        adminTransitionSchema.safeParse({ ...base, ...extra }).success,
      ).toBe(false);
    }
  });

  it("recusa lote vazio ou grande demais, ids fora do formato e motivo curto", () => {
    const base = {
      action: "simulate",
      productKey: "erp_juridico",
    };
    expect(
      adminTransitionSchema.safeParse({ ...base, organizationIds: [] }).success,
    ).toBe(false);
    expect(
      adminTransitionSchema.safeParse({
        ...base,
        organizationIds: Array.from(
          { length: 51 },
          (_, i) => `org-${String(i).padStart(8, "0")}`,
        ),
      }).success,
    ).toBe(false);
    expect(
      adminTransitionSchema.safeParse({ ...base, organizationIds: ["x"] })
        .success,
    ).toBe(false);
    expect(
      adminTransitionSchema.safeParse({
        ...base,
        organizationIds: ["id com espaço e símbolos!"],
      }).success,
    ).toBe(false);
    expect(
      adminTransitionSchema.safeParse({
        action: "schedule",
        productKey: "erp_juridico",
        organizationIds: [ORG],
        reason: "curto",
      }).success,
    ).toBe(false);
    expect(
      adminTransitionSchema.safeParse({
        action: "apply",
        productKey: "erp_juridico",
      }).success,
    ).toBe(false);
  });
});

describe("liberação de versão e consentimento do titular", () => {
  it("a liberação aceita só os dois canais e exige motivo", () => {
    const release = {
      action: "release",
      productKey: "erp_juridico",
      channel: "migration_target",
      offerVersionId: "versao-12345678",
      reason: "Alvo de migração de teste",
    };
    expect(adminReleaseSchema.safeParse(release).success).toBe(true);
    expect(
      adminReleaseSchema.safeParse({ ...release, channel: "outro" }).success,
    ).toBe(false);
    expect(
      adminReleaseSchema.safeParse({ ...release, reason: "curto" }).success,
    ).toBe(false);
    expect(
      adminReleaseSchema.safeParse({ ...release, status: "released" }).success,
    ).toBe(false);
    expect(
      adminReleaseSchema.safeParse({
        action: "withdraw",
        productKey: "erp_juridico",
        channel: "signup_default",
        reason: "Retirada de teste",
      }).success,
    ).toBe(true);
  });

  it("o consentimento exige hash, aceite verdadeiro e nada além disso", () => {
    const body = {
      transitionId: "trans-12345",
      quote: { hash: HASH },
      consent: { accepted: true, termsVersion: "t1" },
    };
    expect(acceptTransitionSchema.safeParse(body).success).toBe(true);
    for (const bad of [
      { ...body, consent: { accepted: false, termsVersion: "t1" } },
      { ...body, quote: { hash: "xyz" } },
      { ...body, organizationId: ORG },
      { ...body, amountCents: 1 },
      { transitionId: body.transitionId, consent: body.consent },
    ]) {
      expect(acceptTransitionSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("a liberação de versão é fechada em produção", () => {
  it("responde indisponível com NODE_ENV=production e abre nos demais", () => {
    expect(() =>
      assertReleaseSurfaceOpen({ NODE_ENV: "production" }),
    ).toThrowError(expect.objectContaining({ code: "BILLING_DISABLED" }));
    expect(() => assertReleaseSurfaceOpen({ NODE_ENV: "test" })).not.toThrow();
    expect(() => assertReleaseSurfaceOpen({})).not.toThrow();
  });
});

describe("rotas administrativas de transição fecham por modo e por produção", () => {
  const NOW = new Date("2032-01-10T15:00:00.000Z");
  const schedule = {
    action: "schedule",
    productKey: "erp_juridico",
    organizationIds: [ORG],
    reason: "Motivo escrito da transição",
  };
  const cancel = {
    action: "cancel",
    transitionId: "trans-12345",
    reason: "Motivo do cancelamento",
  };
  const simulate = {
    action: "simulate",
    productKey: "erp_juridico",
    organizationIds: [ORG],
  };
  const call = (
    body: unknown,
    context: Parameters<typeof adminTransitions>[2],
  ) =>
    adminTransitions(
      "master-1",
      { body, idempotencyKey: "k".repeat(16) },
      context,
    );

  it("agendar e cancelar recusam com a cobrança desligada, antes de qualquer leitura", async () => {
    const apply = { ...cancel, action: "apply" };
    for (const body of [schedule, cancel, apply]) {
      await expect(
        call(body, { now: NOW, mode: "off", env: {} }),
      ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
      await expect(call(body, { now: NOW, env: {} })).rejects.toMatchObject({
        code: "BILLING_DISABLED",
      });
    }
  });

  it("em produção nada opera, nem com o modo simulado pedido por parâmetro", async () => {
    const env = { NODE_ENV: "production", SAAS_BILLING_MODE: "simulated" };
    for (const body of [
      schedule,
      cancel,
      { ...cancel, action: "apply" },
      simulate,
    ]) {
      await expect(
        call(body, { now: NOW, mode: "simulated", env }),
      ).rejects.toMatchObject({ code: "BILLING_DISABLED" });
    }
  });
});
