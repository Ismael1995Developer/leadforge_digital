/**
 * Aviso `QUEUE_ENTERED` ao solicitante, contra o Postgres real — 2C, etapa 7
 * (`docs/tickets-2c-fila-sla.md`, seção 3.7, D14).
 *
 * O SMTP é simulado, mas com o contrato REAL do `sendEmail`: nunca lança,
 * devolve `{ success: false }` — mesma nota de `opening-email.integration.test.ts`.
 *
 * O que só aparece com banco:
 *
 * - o e-mail sai UMA vez, mesmo sob concorrência real (`Promise.all`) —
 *   a reserva por CAS é reusada de `ticket-email-delivery.ts`, não copiada;
 * - a falha é gravada com a categoria, nunca o erro cru;
 * - chamado fora da fila no momento do envio → `SKIPPED`, nunca inventa
 *   posição/previsão;
 * - posição e previsão vêm de `listTicketQueue`/`getTicketQueueBlock`
 *   (etapa 6), não recalculadas aqui.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/queue-email.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mesmo trio-padrão dos demais testes de integração de Tickets — a cadeia
// de import de `queue-repository.ts`/`scope.ts` toca `@/auth` mesmo quando
// nada aqui chama `getActiveSpaceId()` de verdade (esta suíte sempre passa
// `ticket.space` explícito). Sem mockar, o runner quebra em
// "Cannot find module next/server" (colisão do Vitest com o next-auth, não
// bug de produção).
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { addBusinessDays, type BusinessWindow } from "./business-calendar";
import { deliverQueueEnteredEmail } from "./queue-email";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";

const JANELA: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

const ticketIds: string[] = [];
const taskIds: string[] = [];
let seq = 97_000;

async function chamadoNaFila(
  overrides: {
    priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    minutosAtras?: number;
    /** Sem prazo válido — simula "legado"/calendário indisponível. */
    semSla?: boolean;
  } = {},
) {
  seq += 1;
  const enteredAt = new Date(
    Date.now() - (overrides.minutosAtras ?? 5) * 60_000,
  );
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      number: seq,
      code: `QE-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      status: "OPEN",
      priority: overrides.priority ?? "MEDIUM",
      triageState: "READY",
      billingKind: "NON_BILLABLE_OTHER",
      triagedAt: new Date(),
      estimatedMinutes: 60,
      queueEnteredAt: enteredAt,
      ...(overrides.semSla
        ? { slaClass: null, slaStartDueAt: null }
        : {
            slaClass: "STANDARD" as const,
            slaStartDueAt: addBusinessDays(enteredAt, 3, JANELA, []),
            slaStartTargetMinutes: 1000,
          }),
    },
  });
  ticketIds.push(ticket.id);
  return ticket;
}

beforeEach(async () => {
  vi.mocked(sendEmail).mockReset();
  await prisma.tenant.upsert({
    where: { id: TENANT_ID },
    create: { id: TENANT_ID, slug: TENANT_ID, name: TENANT_ID },
    update: {},
  });
  await prisma.companyInfo.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...JANELA },
    update: { ...JANELA },
  });
  await prisma.companyCalendarException.deleteMany({
    where: { tenantId: TENANT_ID },
  });
  await prisma.ticketQueueSettings.upsert({
    where: { tenantId: TENANT_ID },
    create: {
      tenantId: TENANT_ID,
      slaUrgentBusinessDays: 1,
      slaStandardBusinessDays: 3,
      queueParallelism: 1,
    },
    update: { queueParallelism: 1 },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    await prisma.ticketEmailAttempt.deleteMany({
      where: { delivery: { ticketId: { in: t } } },
    });
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
});

describe("deliverQueueEnteredEmail", () => {
  it("chamado inexistente: NOT_FOUND", async () => {
    const result = await deliverQueueEnteredEmail("nao-existe");
    expect(result.outcome).toBe("NOT_FOUND");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("envia com sucesso: SENT, e a linha de entrega fica SENT", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    const ticket = await chamadoNaFila();

    const result = await deliverQueueEnteredEmail(ticket.id);

    expect(result.outcome).toBe("SENT");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const chamada = vi.mocked(sendEmail).mock.calls[0][0];
    expect(chamada.to).toBe(ticket.requesterEmail);

    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: ticket.id, kind: "QUEUE_ENTERED" } },
    });
    expect(entrega.status).toBe("SENT");
    expect(entrega.attempts).toBe(1);
  });

  it("um SEGUNDO envio depois do SENT: ALREADY_SENT, nenhum e-mail novo", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    const ticket = await chamadoNaFila();

    await deliverQueueEnteredEmail(ticket.id);
    const segunda = await deliverQueueEnteredEmail(ticket.id);

    expect(segunda.outcome).toBe("ALREADY_SENT");
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("concorrência: cinco chamadas simultâneas → UM SENT só", async () => {
    vi.mocked(sendEmail).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), 20),
        ),
    );
    const ticket = await chamadoNaFila();

    const resultados = await Promise.all(
      Array.from({ length: 5 }, () => deliverQueueEnteredEmail(ticket.id)),
    );

    expect(resultados.filter((r) => r.outcome === "SENT")).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: ticket.id, kind: "QUEUE_ENTERED" } },
    });
    expect(entrega.attempts).toBe(1);
  });

  it("SMTP recusa (success: false): FAILED, só a categoria gravada, nunca o erro cru", async () => {
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error:
        "550 mailbox usuario@empresa.com not found, host smtp.empresa.test, user admin@empresa.test",
    });
    const ticket = await chamadoNaFila();

    const result = await deliverQueueEnteredEmail(ticket.id);

    expect(result.outcome).toBe("FAILED");
    if (result.outcome === "FAILED") {
      expect(result.message).not.toContain("smtp.empresa.test");
      expect(result.message).not.toContain("admin@empresa.test");
    }
    const entrega = await prisma.ticketEmailDelivery.findUniqueOrThrow({
      where: { ticketId_kind: { ticketId: ticket.id, kind: "QUEUE_ENTERED" } },
    });
    expect(entrega.status).toBe("FAILED");
    expect(entrega.lastError).not.toContain("smtp.empresa.test");
  });

  it("SMTP lança (transporte quebrado): FAILED, nunca propaga a exceção", async () => {
    vi.mocked(sendEmail).mockRejectedValue(
      new Error("connect ECONNREFUSED 127.0.0.1:587 user=admin@empresa.test"),
    );
    const ticket = await chamadoNaFila();

    const result = await deliverQueueEnteredEmail(ticket.id);

    expect(result.outcome).toBe("FAILED");
    if (result.outcome === "FAILED") {
      expect(result.message).not.toContain("127.0.0.1");
    }
  });

  it("chamado fora da fila no momento do envio: SKIPPED, sem posição/previsão inventadas", async () => {
    // Cria já FORA da fila (Task iniciada) — simula a corrida "entrou, mas
    // antes do e-mail sair alguém já começou a atender".
    const task = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Task já iniciada",
        status: "IN_PROGRESS",
        startedAt: new Date(),
      },
      select: { id: true },
    });
    taskIds.push(task.id);
    const ticket = await chamadoNaFila();
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { taskId: task.id },
    });
    await prisma.task.update({
      where: { id: task.id },
      data: { ticketId: ticket.id },
    });

    const result = await deliverQueueEnteredEmail(ticket.id);

    expect(result.outcome).toBe("SKIPPED");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("posição e previsão do e-mail batem com listTicketQueue", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    // Um chamado urgente na frente — o alvo fica em 2º.
    await chamadoNaFila({ priority: "URGENT", minutosAtras: 10 });
    const alvo = await chamadoNaFila({ priority: "HIGH", minutosAtras: 5 });

    await deliverQueueEnteredEmail(alvo.id);

    const html = String(vi.mocked(sendEmail).mock.calls[0][0].html);
    expect(html).toContain("2º");
  });

  it("chamado sem SLA válido (legado/calendário indisponível) ainda assim entra e recebe o aviso", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    const ticket = await chamadoNaFila({ semSla: true });

    const result = await deliverQueueEnteredEmail(ticket.id);

    // A posição/previsão não dependem de `slaStartDueAt` — só da simulação
    // de fila (seção 3.3), que independe do prazo congelado.
    expect(result.outcome).toBe("SENT");
  });
});
