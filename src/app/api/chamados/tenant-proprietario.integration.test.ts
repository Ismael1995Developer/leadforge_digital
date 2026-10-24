/**
 * O portal público e o link de aprovação NÃO dependem de quem está logado.
 *
 * Nesta fase os Tickets são single-tenant: o dono é `leadforge`, decidido no
 * SERVIDOR (`tickets/scope.ts`). O defeito que isto cobre (auditoria F4/F5): o
 * tenant da OS era a constante, mas o SLA da triagem e a trilha do evento eram
 * resolvidos pela SESSÃO de quem chamava — e o portal é público. Um visitante
 * que por acaso estivesse logado no painel de outro tenant abria a OS com o SLA
 * das regras dele, e o evento ia parar no tenant dele.
 *
 * Só a SESSÃO e o SMTP são simulados; a rota, o repositório e o Postgres são os
 * de verdade.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- chamados/tenant-proprietario.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});
// O aviso de abertura registra falha de configuração; não deixa linha no banco.
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return {
    ...actual,
    logWarn: vi.fn().mockResolvedValue(undefined),
    logError: vi.fn().mockResolvedValue(undefined),
  };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { createApprovalToken } from "@backend/lib/tickets/approval";
import { applyClientDecision } from "@backend/lib/tickets/repository";
import { TICKETS_TENANT_ID } from "@backend/lib/tickets/scope";
import { POST as abrirTicket } from "./route";

const SPACE = "myfamily";
const sfx = randomUUID().slice(0, 8);
const T_OUTRO = `portal-b-${sfx}`;
const SLA_DONO = 6;
const SLA_OUTRO = 72;
const HORA = 3_600_000;

const tickets: string[] = [];
const users: string[] = [];
let ipSeq = 0;
let slaOriginal: number | null = null;

function abrir(extra: Record<string, unknown> = {}) {
  ipSeq += 1; // o rate limit (5/min por IP) não é o assunto
  return abrirTicket(
    new NextRequest("http://localhost/api/chamados", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.0.113.${ipSeq}`,
      },
      body: JSON.stringify({
        space: SPACE,
        type: "suporte",
        category: "site_b2b",
        subject: "Relatório não abre",
        requesterName: "Joana da Silva",
        requesterEmail: "joana.solicitante@cliente.test",
        priority: "HIGH",
        consent: true,
        ...extra,
      }),
    }),
  );
}

/** Sessão de um usuário de OUTRO tenant, logado no painel dele. */
async function visitanteLogadoEmOutroTenant() {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Admin do outro tenant",
      role: "admin",
    },
  });
  users.push(u.id);
  await prisma.tenantMembership.create({
    data: { tenantId: T_OUTRO, userId: u.id, role: "owner", active: true },
  });
  vi.mocked(auth).mockResolvedValue({
    user: { id: u.id, role: "admin", tenantId: T_OUTRO },
  } as unknown as Awaited<ReturnType<typeof auth>>);
}

async function aberta(res: Response) {
  expect(res.status).toBe(200);
  const { ticket } = (await res.json()) as { ticket: { id: string } };
  tickets.push(ticket.id);
  return prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
}

const prazoEmHoras = (t: { createdAt: Date; triageDueAt: Date | null }) =>
  ((t.triageDueAt as Date).getTime() - t.createdAt.getTime()) / HORA;

beforeEach(async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  await prisma.tenant.create({
    data: { id: T_OUTRO, slug: T_OUTRO, name: T_OUTRO },
  });
  // Dois SLAs DIFERENTES: qual deles vale é o que se quer provar.
  await getPricingSettings(SPACE, TICKETS_TENANT_ID); // garante a linha
  await getPricingSettings(SPACE, T_OUTRO);
  const dono = await prisma.pricingSettings.findUniqueOrThrow({
    where: { tenantId_space: { tenantId: TICKETS_TENANT_ID, space: SPACE } },
  });
  slaOriginal = dono.ticketTriageSlaHours;
  await prisma.pricingSettings.update({
    where: { tenantId_space: { tenantId: TICKETS_TENANT_ID, space: SPACE } },
    data: { ticketTriageSlaHours: SLA_DONO },
  });
  await prisma.pricingSettings.update({
    where: { tenantId_space: { tenantId: T_OUTRO, space: SPACE } },
    data: { ticketTriageSlaHours: SLA_OUTRO },
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const t = tickets.splice(0);
  if (t.length) {
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.task.deleteMany({ where: { ticketId: { in: t } } });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (slaOriginal !== null) {
    await prisma.pricingSettings.update({
      where: { tenantId_space: { tenantId: TICKETS_TENANT_ID, space: SPACE } },
      data: { ticketTriageSlaHours: slaOriginal },
    });
  }
  await prisma.pricingSettings.deleteMany({ where: { tenantId: T_OUTRO } });
  await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
  await prisma.tenant.deleteMany({ where: { id: T_OUTRO } });
});

describe("o dono da OS é decidido no servidor, nunca pela sessão do visitante", () => {
  it("visitante anônimo: a OS nasce no leadforge, com o SLA do leadforge", async () => {
    const os = await aberta(await abrir());

    expect(os.tenantId).toBe("leadforge");
    expect(prazoEmHoras(os)).toBeCloseTo(SLA_DONO, 1);
  });

  it("visitante LOGADO como admin de OUTRO tenant: mesmo tenant, mesmo SLA — a sessão dele não conta", async () => {
    await visitanteLogadoEmOutroTenant();

    const os = await aberta(await abrir());

    expect(os.tenantId).toBe("leadforge");
    expect(prazoEmHoras(os)).toBeCloseTo(SLA_DONO, 1);
    expect(prazoEmHoras(os)).not.toBeCloseTo(SLA_OUTRO, 0);
  });

  it("a trilha do evento vai para o leadforge — e nada cai no tenant da sessão", async () => {
    await visitanteLogadoEmOutroTenant();

    const os = await aberta(await abrir());

    const eventos = await prisma.commercialFlowEvent.findMany({
      where: { ticketId: os.id, type: "ticket.created" },
    });
    expect(eventos).toHaveLength(1);
    expect(eventos[0].tenantId).toBe("leadforge");
    expect(
      await prisma.commercialFlowEvent.count({ where: { tenantId: T_OUTRO } }),
    ).toBe(0);
    expect(await prisma.ticket.count({ where: { tenantId: T_OUTRO } })).toBe(0);
  });

  it("`tenantId` (e chaves parecidas) no corpo são ignorados", async () => {
    const os = await aberta(
      await abrir({
        tenantId: T_OUTRO,
        tenant: T_OUTRO,
        ownerTenantId: T_OUTRO,
      }),
    );

    expect(os.tenantId).toBe("leadforge");
  });

  it("DEFAULT_TENANT_ID definido e VAZIO: a abertura segue funcionando — o dono não lê a variável", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", "");

    const os = await aberta(await abrir());

    expect(os.tenantId).toBe("leadforge");
  });

  it("DEFAULT_TENANT_ID apontando para OUTRO tenant não redireciona os Tickets", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", T_OUTRO);

    const os = await aberta(await abrir());

    expect(os.tenantId).toBe("leadforge");
  });
});

describe("o link de aprovação só decide chamado do tenant dos Tickets", () => {
  async function chamadoAguardando(tenantId: string) {
    const t = await prisma.ticket.create({
      data: {
        tenantId,
        space: SPACE,
        number: 900_000 + Math.floor(Math.random() * 90_000),
        code: `AP-${randomUUID().slice(0, 8)}`,
        type: "suporte",
        requesterName: "Joana",
        requesterEmail: `${randomUUID()}@cliente.test`,
        triageState: "AWAITING_CLIENT_APPROVAL",
        requiresClientApproval: true,
      },
    });
    tickets.push(t.id);
    const token = await prisma.$transaction((tx) =>
      createApprovalToken(tx, { ticketId: t.id }),
    );
    return { ticket: t, token };
  }

  it("chamado do leadforge: o link decide", async () => {
    const { ticket, token } = await chamadoAguardando("leadforge");

    const r = await applyClientDecision({ token, decision: "APPROVED" });

    expect(r.outcome).toBe("APPLIED");
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .triageState,
    ).toBe("APPROVED");
  });

  it("chamado de OUTRO tenant: o link vale como inexistente, e o chamado não muda", async () => {
    const { ticket, token } = await chamadoAguardando(T_OUTRO);

    const r = await applyClientDecision({ token, decision: "APPROVED" });

    expect(r.outcome).toBe("NOT_FOUND");
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .triageState,
    ).toBe("AWAITING_CLIENT_APPROVAL");
  });
});
