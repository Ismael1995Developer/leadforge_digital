/**
 * /api/painel/financeiro/faturamento-horas/[id]/relatorio contra Postgres
 * real. Simulados: sessão, cookie do espaço, horário comercial e o
 * `sendEmail` — nenhum SMTP é tocado. Guard, fechamento, fila
 * (`EmailDeliveryQueue`), trilha e worker são reais.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
}));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@backend/lib/email/business-hours", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/business-hours")>();
  return { ...actual, evaluateBusinessHours: vi.fn() };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { evaluateBusinessHours } from "@backend/lib/email/business-hours";
import { processEmailDeliveryById } from "@backend/lib/email/business-hours-sweep";
import {
  cancelBillingRun,
  createBillingRun,
  finalizeBillingRun,
} from "@backend/lib/faturamento-horas/repository";
import type { HourlyBillingScope } from "@backend/lib/faturamento-horas/types";
import { GET, POST } from "./route";

const SPACE = "marketing";
const HOUR = 3600;
const NEXT_OPENING = new Date("2031-01-06T12:00:00Z");
const actor = { id: null, name: "Teste" };

let TENANT = "";
let CLIENT_EMAIL = "";
let scope: HourlyBillingScope;
const fx = { client: "", plan: "", task: "", users: [] as string[] };

async function login(role: "admin" | "colaborador") {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: role === "admin" ? "Financeiro Teste" : "Colaboradora",
      role,
      spaces: [SPACE],
    },
  });
  fx.users.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId: user.id, role: "member", active: true },
  });
  vi.mocked(auth).mockResolvedValue({
    user: { id: user.id, role, name: user.name, tenantId: TENANT },
  } as unknown as Awaited<ReturnType<typeof auth>>);
  return user;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string) =>
  `http://localhost/api/painel/financeiro/faturamento-horas/${id}/relatorio`;
const get = (id: string) => GET(new NextRequest(url(id)), params(id));
const post = (id: string, body: unknown) =>
  POST(
    new NextRequest(url(id), {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
    params(id),
  );
const body = (over: Record<string, unknown> = {}) => ({
  mode: "RESUMIDO",
  requestId: randomUUID(),
  ...over,
});

async function finalizedRun() {
  const run = await createBillingRun(
    scope,
    { clientId: fx.client, startDate: "2026-09-01", endDate: "2026-09-30" },
    actor,
  );
  await finalizeBillingRun(scope, run!.id, actor);
  return run!;
}

const queueRows = () =>
  prisma.emailDeliveryQueue.findMany({
    where: { tenantId: TENANT, eventKey: "billing.monthly_statement" },
    orderBy: { createdAt: "asc" },
  });

function hours(open: boolean) {
  vi.mocked(evaluateBusinessHours).mockResolvedValue({
    open,
    nextOpening: NEXT_OPENING,
    timezone: "America/Sao_Paulo",
  });
}

beforeEach(async () => {
  TENANT = `fs-${randomUUID().slice(0, 8)}`;
  CLIENT_EMAIL = `financeiro-${randomUUID().slice(0, 6)}@cliente.test`;
  scope = { tenantId: TENANT, space: SPACE, canSeeCost: false };
  fx.users = [];
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore.lf_space = SPACE;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: "Clínica Aurora",
      email: CLIENT_EMAIL,
    },
  });
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: "Site institucional",
      clientId: client.id,
      billingModel: "HOURLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2026-12-01T12:00:00Z"),
    },
  });
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Página inicial",
      projectPlanId: plan.id,
    },
  });
  await prisma.billableRate.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      scope: "CLIENT",
      clientId: client.id,
      billableCentsPerHour: 15000,
      effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    },
  });
  const startedAt = new Date("2026-09-10T13:00:00Z");
  await prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId: task.id,
      executor: "HUMAN",
      seconds: 2 * HOUR,
      regularSeconds: 2 * HOUR,
      overtimeSeconds: 0,
      startedAt,
      endedAt: new Date(startedAt.getTime() + 2 * HOUR * 1000),
    },
  });
  Object.assign(fx, { client: client.id, plan: plan.id, task: task.id });

  hours(false);
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "mock" });
  await login("admin");
});

afterEach(async () => {
  vi.restoreAllMocks();
  const where = { tenantId: TENANT };
  await prisma.emailDeliveryQueue.deleteMany({ where });
  await prisma.commercialFlowEvent.deleteMany({ where });
  await prisma.billingLine.deleteMany({ where });
  await prisma.invoice.deleteMany({ where });
  await prisma.billingRun.deleteMany({ where });
  await prisma.taskTimeEntry.deleteMany({ where });
  await prisma.billableRate.deleteMany({ where });
  await prisma.task.deleteMany({ where });
  await prisma.projectPlan.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.userActivityEvent.deleteMany({ where });
  await prisma.tenantMembership.deleteMany({ where });
  await prisma.user.deleteMany({ where: { id: { in: fx.users } } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

describe("regras de envio", () => {
  it("rascunho não é enviado", async () => {
    const run = await createBillingRun(
      scope,
      { clientId: fx.client, startDate: "2026-09-01", endDate: "2026-09-30" },
      actor,
    );
    expect((await post(run!.id, body())).status).toBe(400);
    expect(await queueRows()).toHaveLength(0);
  });

  it("corpo estrito: destinatário no corpo ou requestId inválido = 400", async () => {
    const run = await finalizedRun();
    for (const b of [
      body({ to: "x@evil.test" }),
      body({ cc: ["x@evil.test"] }),
      body({ requestId: "1" }),
      body({ mode: "COMPLETO" }),
    ]) {
      expect((await post(run.id, b)).status).toBe(400);
    }
    expect(await queueRows()).toHaveLength(0);
  });

  it("cliente sem e-mail válido: 400, nada na fila", async () => {
    const run = await finalizedRun();
    await prisma.client.update({
      where: { id: fx.client },
      data: { email: "sem-email" },
    });
    expect((await post(run.id, body())).status).toBe(400);
    expect((await (await get(run.id)).json()).recipient).toBeNull();
    expect(await queueRows()).toHaveLength(0);
  });

  it("total inconsistente com as linhas: 409", async () => {
    const run = await finalizedRun();
    await prisma.billingRun.update({
      where: { id: run.id },
      data: { totalAmountCents: run.totalAmountCents + 1 },
    });
    expect((await post(run.id, body())).status).toBe(409);
    expect(await queueRows()).toHaveLength(0);
  });

  it("colaborador não envia (403); outro tenant não encontra (404)", async () => {
    const run = await finalizedRun();
    await login("colaborador");
    expect((await post(run.id, body())).status).toBe(403);
    await login("admin");
    vi.mocked(auth).mockResolvedValue({
      user: {
        id: fx.users.at(-1),
        role: "admin",
        name: "Outro",
        tenantId: "tenant-que-nao-e-este",
      },
    } as unknown as Awaited<ReturnType<typeof auth>>);
    const res = await post(run.id, body());
    expect([403, 404]).toContain(res.status);
    expect(await queueRows()).toHaveLength(0);
  });
});

describe("envio", () => {
  it("fora do expediente: agenda, sem cobrança, trilha mascarada e idempotente", async () => {
    const run = await finalizedRun();
    const b = body();
    const res = await post(run.id, b);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({
      outcome: "QUEUED",
      scheduledFor: NEXT_OPENING.toISOString(),
    });
    expect(JSON.stringify(json)).not.toContain(CLIENT_EMAIL);
    expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();

    const [row] = await queueRows();
    expect(row).toMatchObject({
      status: "WAITING",
      space: SPACE,
      clientId: fx.client,
    });
    expect(row.recipientHint).toEqual({
      kind: "client_email",
      clientId: fx.client,
      financePreferred: true,
    });
    const payload = row.payload as {
      subject: string;
      html: string;
      revalidate: unknown;
    };
    expect(payload.subject).toBe("Relatório financeiro — Setembro/2026");
    expect(payload.html).toContain("Olá, Clínica Aurora.");
    expect(payload.html).toContain("Total do período");
    expect(payload.html).not.toMatch(/custo|margem/i);
    expect(payload.revalidate).toEqual({
      kind: "billing_run_sendable",
      billingRunId: run.id,
    });

    // Enviar não cobra: nenhuma fatura, fechamento continua FINALIZED.
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(0);
    const after = await prisma.billingRun.findUniqueOrThrow({
      where: { id: run.id },
    });
    expect(after.status).toBe("FINALIZED");

    const trail = await prisma.commercialFlowEvent.findFirstOrThrow({
      where: { tenantId: TENANT, type: "billing.monthly_statement_sent" },
    });
    expect(trail.metadata).toMatchObject({
      billingRunId: run.id,
      outcome: "QUEUED",
      queueId: row.id,
      mode: "RESUMIDO",
    });
    expect(JSON.stringify(trail)).not.toContain(CLIENT_EMAIL);
    expect(
      await prisma.userActivityEvent.count({
        where: { tenantId: TENANT, type: "REPORT_SENT", entityId: run.id },
      }),
    ).toBe(1);

    // Duplo clique (mesmo requestId): uma linha, um evento.
    expect((await post(run.id, b)).status).toBe(200);
    expect(await queueRows()).toHaveLength(1);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { tenantId: TENANT, type: "billing.monthly_statement_sent" },
      }),
    ).toBe(1);
  });

  it("no expediente: envia ao e-mail do cliente pelo perfil FINANCE; reenvio é novo pedido, sem cobrança", async () => {
    hours(true);
    const run = await finalizedRun();
    const res = await post(run.id, body({ mode: "DETALHADO" }));
    expect(await res.json()).toMatchObject({ outcome: "SENT" });
    expect(vi.mocked(sendEmail)).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(sendEmail).mock.calls[0][0];
    expect(arg.to).toBe(CLIENT_EMAIL);
    expect(arg.senderProfile).toBe("FINANCE");
    expect(arg.html).toContain("Página inicial");

    const resend = await post(run.id, body());
    expect(await resend.json()).toMatchObject({ outcome: "SENT" });
    expect(await queueRows()).toHaveLength(2);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(0);

    const hist = await (await get(run.id)).json();
    expect(JSON.stringify(hist)).not.toContain(CLIENT_EMAIL);
    expect(hist.recipient).toContain("•••@cliente.test");
    expect(hist.history).toHaveLength(2);
    expect(hist.history[0]).toMatchObject({
      statusLabel: "Enviado",
      author: "Financeiro Teste",
    });
  });

  it("fechamento cancelado depois do agendamento: o worker não envia", async () => {
    const run = await finalizedRun();
    await post(run.id, body());
    const [row] = await queueRows();
    await cancelBillingRun(scope, run.id, actor, "Lançamento errado");
    hours(true);
    expect(await processEmailDeliveryById(row.id, NEXT_OPENING)).toBe(
      "cancelled",
    );
    expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();
    expect((await post(run.id, body())).status).toBe(400);
  });
});
