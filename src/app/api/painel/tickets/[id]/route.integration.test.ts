/**
 * PATCH /api/painel/tickets/[id] — reclassificação de SLA por mudança de
 * prioridade (2C, etapa 5, `docs/tickets-2c-fila-sla.md`, D9/D10). Contra
 * Postgres real.
 *
 * Só a SESSÃO é simulada (`@/auth`); guard, validação, repositório, lock e
 * banco são os de verdade. Chamados são criados diretamente via `prisma`
 * (não pela triagem completa — isso já tem prova própria em
 * `queue-entry.integration.test.ts`) para focar no que é específico desta
 * rota: autorização, motivo obrigatório, reclassificação, concorrência,
 * idempotência e trilha.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- "tickets/\[id\]/route.integration"
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
// Reclassificar a CLASSE (urgente ↔ padrão) dispara o aviso ao solicitante
// (2C, etapa 7) — `sendEmail` vem de `@backend/lib/email/sender` DIRETO, mesmo
// padrão de `opening-email.ts`. Sem este mock, a trava de SMTP barraria o
// teste de propósito.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import {
  addBusinessDays,
  businessMinutesBetween,
  type BusinessWindow,
} from "@backend/lib/tickets/business-calendar";
import { resolveSlaClass } from "@backend/lib/tickets/queue";
import { sendEmail } from "@backend/lib/email/sender";
import { PATCH } from "./route";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const ADMIN = { id: "ticket-patch-admin", role: "admin" };
// Colaborador com acesso ao espaço: pertencer ao espaço não é autorização
// para reclassificar (D9) — só o `role`, checado no guard, decide isso.
const COLABORADOR = {
  id: "ticket-patch-colab",
  role: "colaborador",
  spaces: [SPACE],
};

const JANELA: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const ticketIds: string[] = [];
const taskIds: string[] = [];
let seq = 90_000;

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function patchTicket(id: string, body: unknown) {
  return PATCH(
    new NextRequest(`http://localhost/api/painel/tickets/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params(id),
  );
}

/** Chamado criado DIRETO no estado pedido — sem passar pela triagem real. */
async function novoChamado(
  overrides: {
    priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    queueEnteredAt?: Date | null;
    slaClass?: "STANDARD" | "URGENT" | null;
    slaStartDueAt?: Date | null;
    slaStartTargetMinutes?: number | null;
  } = {},
) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Task de chamado ${randomUUID()}`,
      status: "TODO",
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      number: seq,
      code: `PT-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      priority: overrides.priority ?? "HIGH",
      triageState: "READY",
      triagedAt: new Date(),
      billingKind: "NON_BILLABLE_OTHER",
      queueEnteredAt: overrides.queueEnteredAt ?? null,
      slaClass: overrides.slaClass ?? null,
      slaStartDueAt: overrides.slaStartDueAt ?? null,
      slaStartTargetMinutes: overrides.slaStartTargetMinutes ?? null,
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return ticket;
}

async function lerChamado(id: string) {
  return prisma.ticket.findUniqueOrThrow({ where: { id } });
}

async function trilhaDe(id: string) {
  return prisma.commercialFlowEvent.findMany({
    where: { ticketId: id, type: "ticket.priority_changed" },
  });
}

/**
 * Chamado já na fila, padrão, D+3 a partir de "agora" (não de uma data
 * fixa): a reclassificação para URGENT recalcula com `addBusinessDays(now,
 * ...)` — ancorar em uma data fixa no passado faria o D+3 "antigo" já ser
 * mais cedo que "agora + 1 dia útil", quebrando o teste conforme o
 * calendário real avança.
 */
async function chamadoNaFilaPadrao(
  priority: "LOW" | "MEDIUM" | "HIGH" = "HIGH",
) {
  const enteredAt = new Date(Date.now() - 60_000); // há 1 minuto
  const dueAt = addBusinessDays(enteredAt, 3, JANELA, []);
  return novoChamado({
    priority,
    queueEnteredAt: enteredAt,
    slaClass: "STANDARD",
    slaStartDueAt: dueAt,
    // Real (não um placeholder): é o que `freezeSlaDeadline` gravaria de
    // verdade — precisa ser fiel para a auditoria do item 3 comparar contra
    // um valor plausível de meta D+3.
    slaStartTargetMinutes: businessMinutesBetween(enteredAt, dueAt, JANELA, []),
  });
}

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(sendEmail).mockClear();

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
    update: { slaUrgentBusinessDays: 1, slaStandardBusinessDays: 3 },
  });
  sessao(ADMIN);
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
  await prisma.companyCalendarException.deleteMany({
    where: { tenantId: TENANT_ID },
  });
});

describe("PATCH — autorização (D9)", () => {
  it("colaborador tenta alterar prioridade → 403, e nada é gravado", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado({ priority: "MEDIUM" });

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Cliente ligou pedindo urgência.",
    });

    expect(res.status).toBe(403);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe("MEDIUM");
    expect(await trilhaDe(ticket.id)).toHaveLength(0);
  });

  it("colaborador SEM prioridade no corpo: notas e assunto continuam permitidos", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado({ priority: "MEDIUM" });

    const res = await patchTicket(ticket.id, {
      internalNotes: "Cliente confirmou o horário da visita.",
      subject: "Ajuste de agenda",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.internalNotes).toBe("Cliente confirmou o horário da visita.");
    expect(row.subject).toBe("Ajuste de agenda");
    expect(row.priority).toBe("MEDIUM"); // intocada
  });

  it("colaborador altera status livremente (D9: status sem controle extra)", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado();

    const res = await patchTicket(ticket.id, { status: "WAITING" });

    expect(res.status).toBe(200);
    expect((await lerChamado(ticket.id)).status).toBe("WAITING");
  });

  it("admin sem motivo → 400, e nada é gravado", async () => {
    const ticket = await novoChamado({ priority: "MEDIUM" });

    const res = await patchTicket(ticket.id, { priority: "URGENT" });

    expect(res.status).toBe(400);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe("MEDIUM");
    expect(await trilhaDe(ticket.id)).toHaveLength(0);
  });

  it("admin com motivo curto demais (<5) → 400", async () => {
    const ticket = await novoChamado({ priority: "MEDIUM" });

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "ok",
    });

    expect(res.status).toBe(400);
  });

  it("sem sessão: 401, mesmo com prioridade e motivo", async () => {
    sessao(null);
    const ticket = await novoChamado();

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Cliente ligou pedindo urgência.",
    });

    expect(res.status).toBe(401);
  });
});

describe("PATCH sem priority — Aceite: comporta-se como antes da etapa 5", () => {
  it("admin altera status/notas/assunto sem tocar prioridade nem SLA", async () => {
    const ticket = await chamadoNaFilaPadrao();
    const antes = await lerChamado(ticket.id);

    const res = await patchTicket(ticket.id, {
      status: "IN_PROGRESS",
      internalNotes: "Iniciando atendimento.",
    });

    expect(res.status).toBe(200);
    const depois = await lerChamado(ticket.id);
    expect(depois.status).toBe("IN_PROGRESS");
    expect(depois.internalNotes).toBe("Iniciando atendimento.");
    expect(depois.priority).toBe(antes.priority);
    expect(depois.slaClass).toBe(antes.slaClass);
    expect(depois.slaStartDueAt?.getTime()).toBe(
      antes.slaStartDueAt?.getTime(),
    );
    expect(await trilhaDe(ticket.id)).toHaveLength(0);
  });
});

describe("PATCH — reclassificação (seção 3.4, D10)", () => {
  it("para urgente: aproxima o prazo (min(atual, agora+1 dia útil))", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH"); // STANDARD, D+3 a partir de agora

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Cliente reportou impacto crítico agora.",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe("URGENT");
    expect(row.slaClass).toBe("URGENT");
    // D+1 (urgente, a partir de agora) é estritamente mais cedo que o D+3
    // original (a partir da entrada, há 1 minuto) — nunca pode ATRASAR.
    expect(row.slaStartDueAt!.getTime()).toBeLessThan(
      ticket.slaStartDueAt!.getTime(),
    );
    // queueEnteredAt NUNCA muda.
    expect(row.queueEnteredAt?.getTime()).toBe(
      ticket.queueEnteredAt?.getTime(),
    );
  });

  it("saindo de urgente: MANTÉM o prazo (D10) — nunca piora sozinho", async () => {
    const enteredAt = new Date("2026-01-06T15:00:00-03:00");
    const urgentDueAt = addBusinessDays(enteredAt, 1, JANELA, []);
    const ticket = await novoChamado({
      priority: "URGENT",
      queueEnteredAt: enteredAt,
      slaClass: "URGENT",
      slaStartDueAt: urgentDueAt,
      slaStartTargetMinutes: 50,
    });

    const res = await patchTicket(ticket.id, {
      priority: "MEDIUM",
      priorityChangeReason: "Urgência foi reavaliada e não procede mais.",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe("MEDIUM");
    expect(row.slaClass).toBe("STANDARD");
    // O PRAZO continua o mesmo — a promessa urgente não piora.
    expect(row.slaStartDueAt!.getTime()).toBe(urgentDueAt.getTime());
    expect(row.slaStartTargetMinutes).toBe(50); // meta também intocada
  });

  it("sem troca de classe (HIGH → LOW, as duas STANDARD): prazo intacto, sem gravação de SLA", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");

    const res = await patchTicket(ticket.id, {
      priority: "LOW",
      priorityChangeReason: "Prioridade técnica reavaliada, sem urgência.",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe("LOW");
    expect(row.slaClass).toBe("STANDARD");
    expect(row.slaStartDueAt!.getTime()).toBe(ticket.slaStartDueAt!.getTime());
  });

  it("antes da entrada na fila: prioridade muda, SLA continua nulo (sem efeito)", async () => {
    const ticket = await novoChamado({
      priority: "MEDIUM",
      queueEnteredAt: null,
      slaClass: null,
      slaStartDueAt: null,
    });

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Solicitante insiste em urgência.",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe("URGENT");
    expect(row.queueEnteredAt).toBeNull();
    expect(row.slaClass).toBeNull();
    expect(row.slaStartDueAt).toBeNull();
    // Ainda assim vai para a trilha — a reclassificação de fato aconteceu,
    // só não teve efeito de SLA (a rota não sabe "por quê" sem consultar).
    const eventos = await trilhaDe(ticket.id);
    expect(eventos).toHaveLength(1);
  });

  it("idempotência: reenviar o MESMO valor não gera trilha nem toca o SLA", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");

    const res = await patchTicket(ticket.id, {
      priority: "HIGH",
      priorityChangeReason: "Reenvio do mesmo formulário.",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.slaStartDueAt!.getTime()).toBe(ticket.slaStartDueAt!.getTime());
    expect(await trilhaDe(ticket.id)).toHaveLength(0);
  });

  /**
   * **Política aprovada (2026-09-22) para o item 3 do ajuste entre etapas
   * 4/5** — substitui a versão anterior deste teste, que documentava o
   * comportamento antigo (classe nova + prazo STANDARD antigo,
   * `res.status === 200`) como uma inconsistência pendente de decisão.
   *
   * Decidido: com SLA VÁLIDO e a reclassificação para URGENT incapaz de
   * calcular o novo prazo, a operação inteira é REJEITADA — erro
   * controlado, nada gravado (nem `priority`), nenhuma trilha. Ver a
   * docstring de `reclassifyQueueEntry` (`queue-entry.ts`) para o
   * mecanismo e o porquê (a combinação antiga prometia D+1 com uma data
   * ainda D+3 — mais frouxa que o esperado para um chamado urgente).
   */
  function fecharCalendarioPorMuitosDias() {
    const inicio = new Date(Date.now() - 24 * 3_600_000);
    return prisma.companyCalendarException.createMany({
      data: Array.from({ length: 800 }, (_, i) => ({
        tenantId: TENANT_ID,
        date: new Date(inicio.getTime() + i * 24 * 3_600_000)
          .toISOString()
          .slice(0, 10),
        kind: "CLOSED" as const,
        reason: "Calendário inválido de teste",
        createdById: ADMIN.id,
      })),
    });
  }

  it("SLA válido + calendário quebrado ao virar URGENT: rejeitado (409), nada muda, sem trilha", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");
    // Fecha os próximos ~800 dias a partir de agora — a computação de
    // "agora + 1 dia útil" (a que `reclassifySlaDeadline` faria para
    // urgente) não consegue confirmar abertura nenhuma.
    await fecharCalendarioPorMuitosDias();

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Tentando reclassificar sob calendário quebrado.",
    });

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/calendário/i);

    // Preservação INTEGRAL: nem `priority` mudou — a rejeição é da
    // operação inteira, não só do prazo.
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe(ticket.priority);
    expect(row.slaClass).toBe(ticket.slaClass);
    expect(row.slaStartDueAt!.getTime()).toBe(ticket.slaStartDueAt!.getTime());
    expect(row.slaStartTargetMinutes).toBe(ticket.slaStartTargetMinutes);
    expect(row.queueEnteredAt!.getTime()).toBe(
      ticket.queueEnteredAt!.getTime(),
    );

    // Nem sucesso confirmado, nem trilha gravada.
    expect(await trilhaDe(ticket.id)).toHaveLength(0);
  });

  it("rollback: status/notas do MESMO PATCH também NÃO são gravados quando a reclassificação é rejeitada", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");
    await fecharCalendarioPorMuitosDias();

    const res = await patchTicket(ticket.id, {
      status: "IN_PROGRESS",
      internalNotes: "Nota que não deveria ser salva.",
      priority: "URGENT",
      priorityChangeReason: "Tentando reclassificar sob calendário quebrado.",
    });

    expect(res.status).toBe(409);
    const row = await lerChamado(ticket.id);
    // Atomicidade: a transação inteira volta atrás — inclusive os campos
    // que, sozinhos, teriam sido aceitos sem problema nenhum.
    expect(row.status).toBe(ticket.status);
    expect(row.internalNotes).toBe(ticket.internalNotes);
    expect(row.priority).toBe(ticket.priority);
  });

  it("depois da rejeição, um PATCH normal (sem priority) continua funcionando — nada ficou travado", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");
    await fecharCalendarioPorMuitosDias();

    const rejeitado = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Primeira tentativa, sob calendário quebrado.",
    });
    expect(rejeitado.status).toBe(409);

    const res = await patchTicket(ticket.id, {
      status: "WAITING",
      internalNotes: "Aguardando retorno do cliente.",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.status).toBe("WAITING");
    expect(row.internalNotes).toBe("Aguardando retorno do cliente.");
    expect(row.priority).toBe(ticket.priority); // continua HIGH
  });

  it("concorrência: uma reclassificação REJEITADA não atrapalha outra, concorrente, que teria sucesso", async () => {
    const ticket = await chamadoNaFilaPadrao("MEDIUM");
    await fecharCalendarioPorMuitosDias();

    const [paraUrgente, paraLow] = await Promise.all([
      // Sob o calendário quebrado: rejeitada (vira URGENT, tem prazo válido).
      patchTicket(ticket.id, {
        priority: "URGENT",
        priorityChangeReason: "Tentativa concorrente 1 — deve falhar.",
      }),
      // MEDIUM → LOW: mesma classe (STANDARD), nunca toca o calendário —
      // não tem por que falhar, mesmo com o calendário quebrado.
      patchTicket(ticket.id, {
        priority: "LOW",
        priorityChangeReason: "Tentativa concorrente 2 — deve valer.",
      }),
    ]);

    expect(paraUrgente.status).toBe(409);
    expect(paraLow.status).toBe(200);

    const row = await lerChamado(ticket.id);
    // Só a que não dependia do calendário se aplicou — nem meio caminho da
    // outra vazou para o estado final.
    expect(row.priority).toBe("LOW");
    expect(row.slaClass).toBe("STANDARD");
    expect(row.slaStartDueAt!.getTime()).toBe(ticket.slaStartDueAt!.getTime());
    expect(await trilhaDe(ticket.id)).toHaveLength(1);
  });

  it("concorrência: duas tentativas para URGENT sob calendário quebrado, ao mesmo tempo — as DUAS rejeitadas, nada muda", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");
    await fecharCalendarioPorMuitosDias();

    const [a, b] = await Promise.all([
      patchTicket(ticket.id, {
        priority: "URGENT",
        priorityChangeReason: "Tentativa concorrente A.",
      }),
      patchTicket(ticket.id, {
        priority: "URGENT",
        priorityChangeReason: "Tentativa concorrente B.",
      }),
    ]);

    expect([a.status, b.status]).toEqual([409, 409]);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe(ticket.priority);
    expect(row.slaStartDueAt!.getTime()).toBe(ticket.slaStartDueAt!.getTime());
    expect(await trilhaDe(ticket.id)).toHaveLength(0);
  });
});

describe("PATCH — trilha (D9)", () => {
  it("registra de/para e motivo, sem PII", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Cliente reportou impacto crítico agora.",
    });
    expect(res.status).toBe(200);

    const eventos = await trilhaDe(ticket.id);
    expect(eventos).toHaveLength(1);
    const evento = eventos[0];
    expect(evento.createdById).toBe(ADMIN.id);
    const meta = evento.metadata as Record<string, unknown>;
    expect(meta.from).toBe("HIGH");
    expect(meta.to).toBe("URGENT");
    expect(meta.reason).toBe("Cliente reportou impacto crítico agora.");
    expect(meta.slaClass).toBe("URGENT");

    const tudo = JSON.stringify(evento);
    expect(tudo).not.toContain("Solicitante");
    expect(tudo).not.toContain("@example.test");
  });
});

describe("PATCH — concorrência", () => {
  it("dois PATCH simultâneos → estado final coerente (classe bate com a prioridade final)", async () => {
    const ticket = await chamadoNaFilaPadrao("MEDIUM");

    const [resA, resB] = await Promise.all([
      patchTicket(ticket.id, {
        priority: "URGENT",
        priorityChangeReason: "Primeira reclassificação concorrente.",
      }),
      patchTicket(ticket.id, {
        priority: "LOW",
        priorityChangeReason: "Segunda reclassificação concorrente.",
      }),
    ]);

    expect([resA.status, resB.status]).toEqual([200, 200]);

    const row = await lerChamado(ticket.id);
    // Uma das duas venceu por último — qualquer uma é um resultado válido,
    // desde que INTERNAMENTE coerente.
    expect(["URGENT", "LOW"]).toContain(row.priority);
    expect(row.slaClass).toBe(resolveSlaClass(row.priority));
    expect(row.queueEnteredAt?.getTime()).toBe(
      ticket.queueEnteredAt?.getTime(),
    );

    // As DUAS reclassificações produziram trilha — nenhuma foi perdida
    // silenciosamente, mesmo sob a mesma trava.
    const eventos = await trilhaDe(ticket.id);
    expect(eventos).toHaveLength(2);
  });
});

describe("PATCH — aviso de troca de classe ao solicitante (seção 3.7, etapa 7)", () => {
  it("virar URGENT (troca de classe de verdade): dispara o aviso", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH"); // STANDARD

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Cliente reportou impacto crítico agora.",
    });

    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const chamada = vi.mocked(sendEmail).mock.calls[0][0];
    expect(chamada.to).toBe(ticket.requesterEmail);
    expect(String(chamada.html)).toContain("urgente");
  });

  it("HIGH → LOW (mesma classe STANDARD): NENHUM aviso — não é troca de classe", async () => {
    const ticket = await chamadoNaFilaPadrao("HIGH");

    const res = await patchTicket(ticket.id, {
      priority: "LOW",
      priorityChangeReason: "Prioridade técnica reavaliada, sem urgência.",
    });

    expect(res.status).toBe(200);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("antes da entrada na fila: prioridade muda de URGENT p/ MEDIUM, mas sem classe ativa — nenhum aviso", async () => {
    const ticket = await novoChamado({
      priority: "URGENT",
      queueEnteredAt: null,
      slaClass: null,
      slaStartDueAt: null,
    });

    const res = await patchTicket(ticket.id, {
      priority: "MEDIUM",
      priorityChangeReason: "Ainda não entrou na fila, sem urgência real.",
    });

    expect(res.status).toBe(200);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("falha de SMTP no aviso não desfaz a reclassificação nem quebra a resposta", async () => {
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const ticket = await chamadoNaFilaPadrao("HIGH");

    const res = await patchTicket(ticket.id, {
      priority: "URGENT",
      priorityChangeReason: "Cliente reportou impacto crítico agora.",
    });

    expect(res.status).toBe(200);
    const row = await lerChamado(ticket.id);
    expect(row.priority).toBe("URGENT");
    expect(row.slaClass).toBe("URGENT");
  });
});
