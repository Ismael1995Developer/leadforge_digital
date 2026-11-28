/**
 * Feature-063 — monitoramento SIJ do LegisPro contra Postgres REAL de teste:
 * recebimento idempotente (com a reserva pelo suporte), ações da equipe com a
 * fila para o LegisPro, retroativo pago uma vez, prazo e isolamento.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-legispro-bridge/monitoring/monitoring.integration.test.ts --maxWorkers=1
 */
import { randomUUID } from "crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tickets/on-opened", () => ({
  runTicketOpenedSideEffects: vi.fn().mockResolvedValue(undefined),
}));

import { prisma } from "@backend/lib/prisma";
import { createLegisproSupportRequest } from "../support-bridge";
import {
  applyMonitoringAction,
  processMonitoringOutbox,
  receiveMonitoringRequest,
  SIJ_RETRO_SERVICE_KEY,
  sweepMonitoringSla,
} from "./repository";
import type { MonitoringRequestInput } from "./validation";

const RUN = `mon${Date.now()}`;
const tenantIds: string[] = [];
const orgIds: string[] = [];
const userIds: string[] = [];
const config = { baseUrl: "https://legispro.test", secret: "s" };
let master = "";

afterAll(async () => {
  await prisma.legisproMonitoringRequest.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasServiceOrder.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasClientNotification.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasSupportRequest.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

async function user(tenantId: string | null, isMaster = false) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: isMaster ? "Master sintético" : "Titular sintético",
      role: isMaster ? "admin" : "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
      isMasterAdmin: isMaster,
      twoFactorEnabled: isMaster,
    },
  });
  userIds.push(u.id);
  if (tenantId) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: u.id, role: "owner", active: true },
    });
  }
  return u.id;
}

async function office(label: string) {
  const id = `${RUN}-${label}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  const org = await prisma.saasOrganization.create({
    data: { name: `Escritório ${label}`, tenantId: id },
  });
  orgIds.push(org.id);
  await user(id);
  return org.id;
}

let seq = 1000;
function body(
  over: Partial<MonitoringRequestInput> = {},
): MonitoringRequestInput {
  seq++;
  return {
    version: 1,
    requestId: seq,
    idempotencyKey: `sij-activation:${randomUUID()}`,
    operation: "ACTIVATE",
    reason: null,
    oab: { uf: "RS", number: String(100000 + seq), sijStatus: "REQUESTED" },
    professionalName: "Dra. Sintética",
    retro: null,
    slaDueAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
    requester: { name: "Admin", email: `admin-${seq}@${RUN}.test` },
    ...over,
  };
}

const calls: Array<{ url: string; key: string; body: unknown }> = [];
let legisproStatus = 200;
const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
  calls.push({
    url,
    key: (init.headers as Record<string, string>)["idempotency-key"]!,
    body: JSON.parse(String(init.body)),
  });
  return new Response("{}", { status: legisproStatus });
});
const deps = { config, fetchImpl: fakeFetch as never };
const actor = () => ({ userId: master, name: "Equipe" });

beforeEach(async () => {
  calls.length = 0;
  legisproStatus = 200;
  if (!master) master = await user(null, true);
});

describe("Feature-063 — monitoramento SIJ (Postgres)", () => {
  it("recebe uma vez: repetir a mesma chave não duplica pedido nem chamado", async () => {
    const org = await office("a");
    const data = body();
    const first = await receiveMonitoringRequest(prisma, org, data);
    const again = await receiveMonitoringRequest(prisma, org, data);
    expect(first.created).toBe(true);
    expect(again).toMatchObject({ created: false, requestId: first.requestId });
    expect(
      await prisma.legisproMonitoringRequest.count({
        where: { organizationId: org },
      }),
    ).toBe(1);
    const support = await prisma.saasSupportRequest.findMany({
      where: { organizationId: org },
    });
    expect(support).toHaveLength(1);
    expect(support[0]!.category).toBe("LEGAL_MONITORING");
    expect(support[0]!.description).not.toMatch(/processo n|intima/i);
    // Aviso de nova solicitação: um por Master, mesmo recebendo duas vezes.
    expect(
      await prisma.notification.count({
        where: {
          userId: master,
          entityId: first.requestId,
          type: "saas.legispro_monitoring.new",
        },
      }),
    ).toBe(1);
  });

  it("reserva pelo suporte chegou antes: o pedido estruturado reaproveita o mesmo chamado", async () => {
    const org = await office("b");
    const data = body();
    await createLegisproSupportRequest(prisma, org, {
      category: "PLAN",
      subject: "Ativação do monitoramento SIJ",
      description: "Pedido de ativação pela reserva do LegisPro.",
      idempotencyKey: data.idempotencyKey,
      requester: data.requester!,
    });
    await receiveMonitoringRequest(prisma, org, data);
    expect(
      await prisma.saasSupportRequest.count({ where: { organizationId: org } }),
    ).toBe(1);
    const row = await prisma.legisproMonitoringRequest.findFirstOrThrow({
      where: { organizationId: org },
    });
    expect(row.supportRequestId).not.toBeNull();
  });

  it("chave de outro escritório é recusada; mesma OAB já em ativação não duplica", async () => {
    const a = await office("c");
    const b = await office("d");
    const data = body();
    await receiveMonitoringRequest(prisma, a, data);
    await expect(receiveMonitoringRequest(prisma, b, data)).rejects.toThrow();
    const sameOab = body({ oab: data.oab });
    const out = await receiveMonitoringRequest(prisma, a, sameOab);
    expect(out.created).toBe(false);
    // Nenhum chamado a mais para a mesma OAB.
    expect(
      await prisma.saasSupportRequest.count({ where: { organizationId: a } }),
    ).toBe(1);
    expect(
      await prisma.legisproMonitoringRequest.count({
        where: { organizationId: a },
      }),
    ).toBe(1);
  });

  it("cadastrado → ativar: register e confirm vão ao LegisPro; ativar exige o cadastro e a confirmação", async () => {
    const org = await office("e");
    const { requestId } = await receiveMonitoringRequest(prisma, org, body());
    await expect(
      applyMonitoringAction(
        prisma,
        requestId,
        { acao: "ativar", confirmacao: true },
        actor(),
        deps,
      ),
    ).rejects.toThrow(/Registre o cadastro/);
    await applyMonitoringAction(
      prisma,
      requestId,
      { acao: "cadastrado" },
      actor(),
      deps,
    );
    await expect(
      applyMonitoringAction(
        prisma,
        requestId,
        { acao: "ativar" },
        actor(),
        deps,
      ),
    ).rejects.toThrow(/Confirme/);
    const done = await applyMonitoringAction(
      prisma,
      requestId,
      { acao: "ativar", confirmacao: true },
      actor(),
      deps,
    );
    expect(done).toEqual({ status: "ACTIVATED", pendingSync: false });
    expect(calls.map((c) => c.url.split("/").slice(-2).join("/"))).toEqual([
      `${seq}/register`,
      `${seq}/confirm`,
    ]);
    expect(calls[1]!.body).toMatchObject({ confirmVendorActive: true });
    expect(
      await prisma.saasClientNotification.count({
        where: {
          organizationId: org,
          dedupKey: `lf063:${requestId}:client:ACTIVATED`,
        },
      }),
    ).toBe(1);
  });

  it("LegisPro fora do ar: fica na fila e reenvia com a MESMA chave; ação nova espera", async () => {
    const org = await office("f");
    const { requestId } = await receiveMonitoringRequest(prisma, org, body());
    legisproStatus = 503;
    const first = await applyMonitoringAction(
      prisma,
      requestId,
      { acao: "cadastrado" },
      actor(),
      deps,
    );
    expect(first.pendingSync).toBe(true);
    await expect(
      applyMonitoringAction(
        prisma,
        requestId,
        { acao: "iniciar" },
        actor(),
        deps,
      ),
    ).rejects.toThrow(/sendo enviada/);
    legisproStatus = 200;
    const later = new Date(Date.now() + 10 * 60_000);
    expect(
      await processMonitoringOutbox(prisma, { ...deps, now: later }),
    ).toMatchObject({ sent: 1 });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.key).toBe(calls[1]!.key);
  });

  it("retroativo adicional: só com pagamento pago, e um pagamento libera um retroativo só", async () => {
    const org = await office("g");
    // Pedido pago sintético (só a organização é chave estrangeira; a versão da
    // oferta é imutável no banco e não precisa existir). O teste sempre
    // exercita a regra, nunca passa sem verificar.
    const order = await prisma.saasServiceOrder.create({
      data: {
        organizationId: org,
        productId: `${RUN}-produto`,
        offerVersionId: `${RUN}-versao`,
        serviceKey: SIJ_RETRO_SERVICE_KEY,
        label: "Retroativo",
        amountCents: 1000,
        status: "paid",
        paidAt: new Date(),
        paymentId: `${RUN}-pagamento-${randomUUID()}`,
        requestedByUserId: master,
        idempotencyKey: `${RUN}-${randomUUID()}`,
      },
    });
    // Pedido ainda não pago não libera.
    const unpaid = await prisma.saasServiceOrder.create({
      data: {
        organizationId: org,
        productId: `${RUN}-produto`,
        offerVersionId: `${RUN}-versao`,
        serviceKey: SIJ_RETRO_SERVICE_KEY,
        label: "Retroativo",
        amountCents: 1000,
        status: "open",
        requestedByUserId: master,
        idempotencyKey: `${RUN}-${randomUUID()}`,
      },
    });
    const retro = {
      kind: "PAID" as const,
      months: 3,
      status: "AWAITING_PAYMENT",
    };
    const r1 = await receiveMonitoringRequest(prisma, org, body({ retro }));
    const r2 = await receiveMonitoringRequest(prisma, org, body({ retro }));
    await expect(
      applyMonitoringAction(
        prisma,
        r1.requestId,
        { acao: "liberar-retro", serviceOrderId: unpaid.id },
        actor(),
        deps,
      ),
    ).rejects.toThrow(/não pago/);
    expect(calls).toHaveLength(0);
    await applyMonitoringAction(
      prisma,
      r1.requestId,
      { acao: "liberar-retro", serviceOrderId: order.id },
      actor(),
      deps,
    );
    expect(calls[0]!.body).toMatchObject({
      paymentConfirmed: true,
      paymentRef: order.id,
    });
    await expect(
      applyMonitoringAction(
        prisma,
        r2.requestId,
        { acao: "liberar-retro", serviceOrderId: order.id },
        actor(),
        deps,
      ),
    ).rejects.toThrow(/já liberou/);
  });

  it("prazo: aviso a 4 h e no atraso, uma vez por estágio", async () => {
    const org = await office("h");
    const { requestId } = await receiveMonitoringRequest(
      prisma,
      org,
      body({ slaDueAt: new Date(Date.now() + 3 * 3_600_000).toISOString() }),
    );
    await prisma.legisproMonitoringRequest.update({
      where: { id: requestId },
      data: { paymentStatus: "active" },
    });
    await sweepMonitoringSla(prisma);
    await sweepMonitoringSla(prisma);
    await sweepMonitoringSla(prisma, new Date(Date.now() + 4 * 3_600_000));
    const types = (
      await prisma.notification.findMany({
        where: { userId: master, entityId: requestId },
        select: { type: true },
      })
    ).map((n) => n.type);
    expect(types.filter((t) => t.endsWith("sla_near"))).toHaveLength(1);
    expect(types.filter((t) => t.endsWith("sla_late"))).toHaveLength(1);
  });
});
