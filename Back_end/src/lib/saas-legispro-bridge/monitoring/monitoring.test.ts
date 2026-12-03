/**
 * Feature-063 — partes puras do monitoramento SIJ: transições da equipe,
 * contrato v1 com o LegisPro, saída da ponte, fatos, limites e onboarding.
 */
import { describe, expect, it, vi } from "vitest";
import { planAction, slaStageOf, type MonitoringStatus } from "./types";
import { monitoringActionSchema, monitoringRequestSchema } from "./validation";
import { postLegisproActivationAction } from "../client";
import { parseLegisproFacts } from "../facts";
import { legisproLimitsFromRights } from "../modules";
import { isLegisproFactDone } from "../../saas-onboarding/facts";

const base = {
  operation: "ACTIVATE" as const,
  status: "NEW" as MonitoringStatus,
  retroKind: null as string | null,
  retroStatus: null as string | null,
};

describe("transições da equipe", () => {
  it("ativar só depois do cadastro no SIJ e com confirmação explícita", () => {
    expect(() =>
      planAction(base, "ativar", { confirmacao: true }, "ops"),
    ).toThrow(/Registre o cadastro/);
    const registered = { ...base, status: "REGISTERED_AT_VENDOR" as const };
    expect(() => planAction(registered, "ativar", {}, "ops")).toThrow(
      /Confirme que o cadastro/,
    );
    const plan = planAction(registered, "ativar", { confirmacao: true }, "ops");
    expect(plan).toMatchObject({
      status: "ACTIVATED",
      legispro: { action: "confirm", body: { confirmVendorActive: true } },
      notifyClient: "ACTIVATED",
    });
  });

  it("cadastrado manda register; nunca confirma", () => {
    const plan = planAction(base, "cadastrado", {}, "ops");
    expect(plan.status).toBe("REGISTERED_AT_VENDOR");
    expect(plan.legispro?.action).toBe("register");
  });

  it("retroativo gratuito entra na fila na ativação; pago só com pagamento", () => {
    const free = {
      ...base,
      status: "REGISTERED_AT_VENDOR" as const,
      retroKind: "FREE",
    };
    expect(
      planAction(free, "ativar", { confirmacao: true }, "ops").retroStatus,
    ).toBe("QUEUED");
    const paid = {
      ...base,
      retroKind: "PAID",
      retroStatus: "AWAITING_PAYMENT",
    };
    expect(() => planAction(paid, "liberar-retro", {}, "ops")).toThrow(
      /pagamento/,
    );
    expect(
      planAction(paid, "liberar-retro", { serviceOrderId: "ord1" }, "ops")
        .legispro,
    ).toMatchObject({
      action: "retro",
      body: { paymentConfirmed: true, paymentRef: "ord1" },
    });
    expect(() =>
      planAction(base, "liberar-retro", { serviceOrderId: "x" }, "ops"),
    ).toThrow();
  });

  it("desativação: só confirma remoção; ativar e cadastrar não valem", () => {
    const deact = { ...base, operation: "DEACTIVATE" as const };
    expect(() =>
      planAction(deact, "ativar", { confirmacao: true }, "ops"),
    ).toThrow();
    expect(() => planAction(deact, "cadastrado", {}, "ops")).toThrow();
    expect(() => planAction(deact, "desativado", {}, "ops")).toThrow(
      /Confirme/,
    );
    expect(
      planAction(deact, "desativado", { confirmacao: true }, "ops"),
    ).toMatchObject({
      status: "DEACTIVATED",
      legispro: { action: "confirm" },
    });
  });

  it("falha exige código; suspender só ativa; cancelar exige confirmação", () => {
    expect(() => planAction(base, "falha", {}, "ops")).toThrow(/código/);
    expect(
      planAction(base, "falha", { codigo: "vendor_rejected" }, "ops").legispro
        ?.body,
    ).toMatchObject({ code: "VENDOR_REJECTED" });
    expect(() =>
      planAction(base, "suspender", { confirmacao: true }, "ops"),
    ).toThrow();
    const active = { ...base, status: "ACTIVATED" as const };
    expect(
      planAction(active, "suspender", { confirmacao: true }, "ops").status,
    ).toBe("SUSPENDED");
    expect(() => planAction(active, "cancelar", {}, "ops")).toThrow(/Confirme/);
    const done = { ...base, status: "CANCELLED" as const };
    expect(() =>
      planAction(done, "cancelar", { confirmacao: true }, "ops"),
    ).toThrow();
  });

  it("iniciar e pedir informações não chamam o LegisPro", () => {
    expect(planAction(base, "iniciar", {}, "ops").legispro).toBeNull();
    const info = planAction(base, "pedir-informacoes", {}, "ops");
    expect(info).toMatchObject({
      status: "WAITING_INFO",
      legispro: null,
      notifyClient: "WAITING_INFO",
    });
  });

  it("prazo: aviso a 4 h e atraso depois de vencer", () => {
    const due = new Date("2026-11-28T12:00:00Z");
    expect(slaStageOf(due, new Date("2026-11-28T07:00:00Z"))).toBe("OK");
    expect(slaStageOf(due, new Date("2026-11-28T08:30:00Z"))).toBe("NEAR");
    expect(slaStageOf(due, new Date("2026-11-28T12:00:01Z"))).toBe("LATE");
  });
});

/** Corpo exatamente como o LegisPro (Bloco A) envia. */
const legisproBody = {
  version: 1,
  requestId: 42,
  idempotencyKey: "sij-activation:0b1c7a52-1111-4222-8333-944455556666",
  operation: "ACTIVATE",
  reason: null,
  oab: { uf: "RS", number: "123456", sijStatus: "REQUESTED" },
  professionalName: "Dra. Sintética",
  retro: { kind: "FREE", months: 3, status: "WAITING_ACTIVATION" },
  slaDueAt: "2026-11-28T15:00:00.000Z",
  requester: { name: "Admin", email: "admin@exemplo.test" },
};

describe("contrato v1 com o LegisPro", () => {
  it("aceita o corpo do LegisPro, com e sem solicitante", () => {
    expect(monitoringRequestSchema.safeParse(legisproBody).success).toBe(true);
    // Pedido do sistema (desativação): sem solicitante.
    const system = { ...legisproBody, requester: undefined };
    expect(
      monitoringRequestSchema.safeParse({
        ...system,
        operation: "DEACTIVATE",
        reason: "SUBSCRIPTION_CANCELED",
        retro: null,
      }).success,
    ).toBe(true);
  });

  it("recusa campo a mais, e-mail vazio ou OAB fora do formato", () => {
    expect(
      monitoringRequestSchema.safeParse({ ...legisproBody, cpf: "1" }).success,
    ).toBe(false);
    expect(
      monitoringRequestSchema.safeParse({
        ...legisproBody,
        requester: { name: "x", email: "" },
      }).success,
    ).toBe(false);
    expect(
      monitoringRequestSchema.safeParse({
        ...legisproBody,
        oab: { ...legisproBody.oab, number: "0123" },
      }).success,
    ).toBe(false);
    expect(monitoringActionSchema.safeParse({ acao: "apagar" }).success).toBe(
      false,
    );
  });
});

describe("saída para a ponte v1 do LegisPro", () => {
  const config = { baseUrl: "https://legispro.test", secret: "s" };
  const call = (response: Response | Error) =>
    postLegisproActivationAction(
      config,
      42,
      "confirm",
      { actor: "ops", confirmVendorActive: true },
      "lf063:abc:confirm:2",
      vi.fn(async () => {
        if (response instanceof Error) throw response;
        return response;
      }) as never,
    );

  it("manda segredo e Idempotency-Key no caminho v1", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await postLegisproActivationAction(
      config,
      42,
      "register",
      { actor: "ops" },
      "lf063:abc:register:1",
      fetchImpl as never,
    );
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://legispro.test/api/platform/sij/v1/activation-requests/42/register",
    );
    expect(init.headers).toMatchObject({
      "x-platform-secret": "s",
      "idempotency-key": "lf063:abc:register:1",
    });
  });

  it("2xx ok; 409 recusado (não repete); 5xx, 429 e rede repetem; sem ponte, desligado", async () => {
    expect(await call(new Response("{}", { status: 200 }))).toEqual({
      kind: "ok",
    });
    expect(
      await call(
        new Response(JSON.stringify({ error: "INVALID_TRANSITION" }), {
          status: 409,
        }),
      ),
    ).toEqual({ kind: "rejected", status: 409, error: "INVALID_TRANSITION" });
    expect(await call(new Response("", { status: 503 }))).toEqual({
      kind: "retry",
      status: 503,
    });
    expect(await call(new Response("", { status: 429 }))).toEqual({
      kind: "retry",
      status: 429,
    });
    expect(await call(new Error("rede"))).toEqual({ kind: "retry" });
    expect(
      await postLegisproActivationAction(null, 1, "confirm", {}, "k-12345678"),
    ).toEqual({
      kind: "bridge_off",
    });
  });
});

describe("fatos, limites e onboarding", () => {
  const facts = {
    members: 1,
    lastLoginAt: null,
    clients: 0,
    processes: 0,
    importsCompleted: 0,
    oabConfigured: true,
    officeContactFilled: false,
    ageDays: 3,
  };

  it("OABs do SIJ são opcionais (LegisPro antigo) e validadas quando vêm", () => {
    expect(parseLegisproFacts(facts)?.sijOabsActive).toBeUndefined();
    expect(
      parseLegisproFacts({ ...facts, sijOabsActive: 2, sijOabsPending: 1 }),
    ).toMatchObject({
      sijOabsActive: 2,
      sijOabsPending: 1,
    });
    expect(parseLegisproFacts({ ...facts, sijOabsActive: -1 })).toBeNull();
  });

  it("passo de onboarding lp.sij só conclui com OAB ativa no SIJ", () => {
    expect(isLegisproFactDone("lp.sij", parseLegisproFacts(facts)!)).toBe(
      false,
    );
    expect(
      isLegisproFactDone(
        "lp.sij",
        parseLegisproFacts({ ...facts, sijOabsActive: 1 })!,
      ),
    ).toBe(true);
  });

  it("sijOabs e sijRetroMonths só saem com a flag, limitados à faixa do LegisPro", () => {
    const rights = {
      modules: [
        {
          moduleKey: "jur.sij",
          access: "operate",
          write: true,
          killedByFlag: false,
          limits: { sijOabs: 80, sijRetroMonths: 3 },
        },
      ],
    } as never;
    expect(legisproLimitsFromRights(rights)).not.toHaveProperty("sijOabs");
    expect(legisproLimitsFromRights(rights, { sijLimits: true })).toMatchObject(
      {
        sijOabs: 50,
        sijRetroMonths: 3,
      },
    );
  });
});
