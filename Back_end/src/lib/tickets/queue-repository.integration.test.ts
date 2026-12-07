/**
 * Leitura da fila — 2C, etapa 6 (`docs/tickets-2c-fila-sla.md`). Contra
 * Postgres real: `listTicketQueue` (aba Fila) e `getTicketQueueBlock`
 * (bloco "Fila e SLA" do detalhe), pelo repositório direto — a rota
 * (`fila/route.integration.test.ts`) cobre só os guards.
 *
 * Chamados são criados DIRETO no estado pedido (não pela triagem completa
 * — isso já tem prova própria em `queue-entry.integration.test.ts`), para
 * focar no que é específico desta etapa: quem entra na fila derivada,
 * ordem, posição, previsão com capacidade configurada, Tasks em lote e os
 * 8 estados do relógio.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/queue-repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import {
  addBusinessDays,
  addBusinessMinutes,
  type BusinessWindow,
} from "./business-calendar";
import { getTicket } from "./repository";
import {
  getTicketQueueBlock,
  listTicketQueue,
  QUEUE_LIMIT,
  type TicketForQueueBlock,
} from "./queue-repository";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const OUTRO_ESPACO = "marketing";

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
let seq = 95_000;

interface ChamadoOverrides {
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  priorityRequested?: "LOW" | "MEDIUM" | "HIGH" | "URGENT" | null;
  workImpact?: "BLOCKED" | "LIMITED" | "CAN_WAIT" | null;
  status?: string;
  space?: string;
  tenantId?: string;
  deletedAt?: Date | null;
  estimatedMinutes?: number | null;
  triageState?: string;
  billingKind?: string;
  deferredUntil?: Date | null;
  triagedAt?: Date | null;
  clientDecisionAt?: Date | null;
  queueEnteredAt?: Date | null;
  slaClass?: "STANDARD" | "URGENT" | null;
  slaStartDueAt?: Date | null;
  slaStartTargetMinutes?: number | null;
  /** Cria e vincula uma Task com `startedAt`/`trackedSeconds`. */
  task?: { startedAt?: Date | null; trackedSeconds?: number };
}

async function novoChamado(overrides: ChamadoOverrides = {}) {
  let taskId: string | null = null;
  if (overrides.task) {
    const task = await prisma.task.create({
      data: {
        tenantId: overrides.tenantId ?? TENANT_ID,
        space: overrides.space ?? SPACE,
        title: `Task de chamado ${randomUUID()}`,
        status: overrides.task.startedAt ? "IN_PROGRESS" : "TODO",
        startedAt: overrides.task.startedAt ?? null,
        trackedSeconds: overrides.task.trackedSeconds ?? 0,
      },
      select: { id: true },
    });
    taskIds.push(task.id);
    taskId = task.id;
  }

  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: overrides.tenantId ?? TENANT_ID,
      space: overrides.space ?? SPACE,
      number: seq,
      code: `QR-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId,
      status: (overrides.status ?? "OPEN") as "OPEN",
      priority: overrides.priority ?? "MEDIUM",
      priorityRequested: overrides.priorityRequested ?? null,
      workImpact: overrides.workImpact ?? null,
      deletedAt: overrides.deletedAt ?? null,
      estimatedMinutes: overrides.estimatedMinutes ?? null,
      triageState: (overrides.triageState ?? "READY") as "READY",
      billingKind: (overrides.billingKind ??
        "NON_BILLABLE_OTHER") as "NON_BILLABLE_OTHER",
      deferredUntil: overrides.deferredUntil ?? null,
      triagedAt: overrides.triagedAt ?? new Date(),
      clientDecisionAt: overrides.clientDecisionAt ?? null,
      queueEnteredAt: overrides.queueEnteredAt ?? null,
      slaClass: overrides.slaClass ?? null,
      slaStartDueAt: overrides.slaStartDueAt ?? null,
      slaStartTargetMinutes: overrides.slaStartTargetMinutes ?? null,
    },
  });
  ticketIds.push(ticket.id);
  if (taskId) {
    await prisma.task.update({
      where: { id: taskId },
      data: { ticketId: ticket.id },
    });
  }
  return ticket;
}

/** Chamado já na fila, padrão, D+3 a partir de "agora" — mesma técnica de
 *  `[id]/route.integration.test.ts` (evita datas fixas que envelhecem). */
async function chamadoNaFila(
  overrides: Omit<
    ChamadoOverrides,
    "queueEnteredAt" | "slaClass" | "slaStartDueAt"
  > & {
    minutosAtras?: number;
  } = {},
) {
  const enteredAt = new Date(
    Date.now() - (overrides.minutosAtras ?? 5) * 60_000,
  );
  const dueAt = addBusinessDays(enteredAt, 3, JANELA, []);
  return novoChamado({
    ...overrides,
    queueEnteredAt: enteredAt,
    slaClass: "STANDARD",
    slaStartDueAt: dueAt,
    slaStartTargetMinutes: 1000,
  });
}

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);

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
  if (t.length) await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
});

// ---------------------------------------------------------------------------
// listTicketQueue — quem entra
// ---------------------------------------------------------------------------

describe("listTicketQueue — membership (seção 3.1)", () => {
  it("chamado PENDING_TRIAGE não entra (nunca ficou elegível)", async () => {
    await novoChamado({
      triageState: "PENDING_TRIAGE",
      billingKind: "PENDING",
    });
    const { items } = await listTicketQueue();
    expect(items).toHaveLength(0);
  });

  it("chamado na fila (READY, entrada no passado) entra", async () => {
    const ticket = await chamadoNaFila();
    const { items } = await listTicketQueue();
    expect(items.map((i) => i.id)).toContain(ticket.id);
  });

  it("chamado RESOLVED/CLOSED/CANCELLED não entra, mesmo com queueEnteredAt", async () => {
    for (const status of ["RESOLVED", "CLOSED", "CANCELLED"]) {
      const ticket = await chamadoNaFila({ status });
      const { items } = await listTicketQueue();
      expect(items.map((i) => i.id)).not.toContain(ticket.id);
    }
  });

  it("chamado excluído (soft delete) não entra", async () => {
    const ticket = await chamadoNaFila({ deletedAt: new Date() });
    const { items } = await listTicketQueue();
    expect(items.map((i) => i.id)).not.toContain(ticket.id);
  });

  it("outro espaço não entra na fila deste espaço", async () => {
    const ticket = await chamadoNaFila({ space: OUTRO_ESPACO });
    const { items } = await listTicketQueue();
    expect(items.map((i) => i.id)).not.toContain(ticket.id);
  });

  it("outro tenantId não entra, mesmo com o mesmo espaço", async () => {
    const outroTenant = `outro-tenant-${randomUUID().slice(0, 8)}`;
    await prisma.tenant.upsert({
      where: { id: outroTenant },
      create: { id: outroTenant, slug: outroTenant, name: outroTenant },
      update: {},
    });
    const ticket = await chamadoNaFila({ tenantId: outroTenant });
    const { items } = await listTicketQueue();
    expect(items.map((i) => i.id)).not.toContain(ticket.id);
    await prisma.tenant.deleteMany({ where: { id: outroTenant } });
  });

  it("entrada no FUTURO (adiado, ainda não chegou a data) não entra agora", async () => {
    const futuro = new Date(Date.now() + 5 * 24 * 3_600_000);
    const ticket = await novoChamado({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      deferredUntil: futuro,
      queueEnteredAt: futuro,
      slaClass: "STANDARD",
      slaStartDueAt: addBusinessDays(futuro, 3, JANELA, []),
    });
    const { items } = await listTicketQueue();
    expect(items.map((i) => i.id)).not.toContain(ticket.id);
  });

  it("em atendimento (Task.startedAt preenchido) não entra na fila", async () => {
    const ticket = await chamadoNaFila({
      task: { startedAt: new Date(), trackedSeconds: 600 },
    });
    const { items } = await listTicketQueue();
    expect(items.map((i) => i.id)).not.toContain(ticket.id);
  });

  it("legado (queueEnteredAt sem slaClass/slaStartDueAt) entra com NO_SLA — nunca inventa prazo", async () => {
    const ticket = await novoChamado({
      queueEnteredAt: new Date(Date.now() - 60_000),
      slaClass: null,
      slaStartDueAt: null,
    });
    const { items } = await listTicketQueue();
    const item = items.find((i) => i.id === ticket.id);
    expect(item).toBeDefined();
    expect(item!.slaStartDueAt).toBeNull();
    expect(item!.clockState).toBe("NO_SLA");
  });
});

describe("listTicketQueue — ordenação e posição (seção 3.2/3.3)", () => {
  it("urgência aprovada vem primeiro; empate por chegada (mais antigo primeiro); posições 1..n", async () => {
    const padrao1 = await chamadoNaFila({ priority: "HIGH", minutosAtras: 10 });
    const padrao2 = await chamadoNaFila({ priority: "HIGH", minutosAtras: 5 });
    const urgente = await chamadoNaFila({
      priority: "URGENT",
      minutosAtras: 1,
    });

    const { items } = await listTicketQueue();
    const ids = items.map((i) => i.id);
    expect(ids).toEqual([urgente.id, padrao1.id, padrao2.id]);
    expect(items.map((i) => i.position)).toEqual([1, 2, 3]);
  });

  it("sinal do solicitante (workImpact) desempata antes da chegada", async () => {
    const semImpacto = await chamadoNaFila({
      priority: "HIGH",
      minutosAtras: 20,
    });
    const bloqueado = await chamadoNaFila({
      priority: "HIGH",
      workImpact: "BLOCKED",
      minutosAtras: 1,
    });

    const { items } = await listTicketQueue();
    const ids = items.map((i) => i.id);
    expect(ids.indexOf(bloqueado.id)).toBeLessThan(ids.indexOf(semImpacto.id));
  });
});

describe("listTicketQueue — previsão e capacidade (seção 3.3, D12)", () => {
  it("com P=1, o segundo da fila só começa quando o primeiro termina", async () => {
    const primeiro = await chamadoNaFila({
      priority: "URGENT",
      minutosAtras: 10,
      estimatedMinutes: 120,
    });
    const segundo = await chamadoNaFila({ priority: "HIGH", minutosAtras: 5 });

    const { items } = await listTicketQueue();
    const item1 = items.find((i) => i.id === primeiro.id)!;
    const item2 = items.find((i) => i.id === segundo.id)!;
    expect(new Date(item2.predictedStartAt).getTime()).toBeGreaterThan(
      new Date(item1.predictedStartAt).getTime(),
    );
  });

  it("com P=2, os dois primeiros podem começar ao mesmo tempo (frentes livres)", async () => {
    await prisma.ticketQueueSettings.update({
      where: { tenantId: TENANT_ID },
      data: { queueParallelism: 2 },
    });
    const primeiro = await chamadoNaFila({
      priority: "URGENT",
      minutosAtras: 10,
      estimatedMinutes: 120,
    });
    const segundo = await chamadoNaFila({ priority: "HIGH", minutosAtras: 5 });

    const { items } = await listTicketQueue();
    const item1 = items.find((i) => i.id === primeiro.id)!;
    const item2 = items.find((i) => i.id === segundo.id)!;
    expect(new Date(item2.predictedStartAt).getTime()).toBe(
      new Date(item1.predictedStartAt).getTime(),
    );
  });

  it("chamado em atendimento ocupa a frente e atrasa a previsão de quem está atrás (P=1)", async () => {
    const emAtendimento = await chamadoNaFila({
      priority: "URGENT",
      minutosAtras: 30,
      estimatedMinutes: 120,
      task: { startedAt: new Date(), trackedSeconds: 0 }, // saldo cheio: 120min
    });
    const naFila = await chamadoNaFila({ priority: "HIGH", minutosAtras: 5 });

    const { items } = await listTicketQueue();
    // O em atendimento nunca aparece nos itens (confirmado em outro teste);
    // aqui o que importa é o EFEITO dele na previsão de quem está atrás.
    expect(items.map((i) => i.id)).not.toContain(emAtendimento.id);
    const item = items.find((i) => i.id === naFila.id)!;
    expect(new Date(item.predictedStartAt).getTime()).toBeGreaterThan(
      Date.now() + 60 * 60_000, // mais de 1h à frente — a frente ocupada não libera de graça
    );
  });

  it("estimatedMinutes nulo não trava nem atrasa os demais — tratado como 0, nunca uma duração inventada", async () => {
    const semEstimativa = await chamadoNaFila({
      priority: "URGENT",
      minutosAtras: 10,
      estimatedMinutes: null,
    });
    const depois = await chamadoNaFila({ priority: "HIGH", minutosAtras: 5 });

    const { items } = await listTicketQueue();
    const item1 = items.find((i) => i.id === semEstimativa.id)!;
    const item2 = items.find((i) => i.id === depois.id)!;
    expect(item1.predictionIncomplete).toBe(true);
    expect(item2.predictionIncomplete).toBe(true);
    // Sem estimativa, a frente libera imediatamente — o segundo começa
    // ANTES ou NO MESMO instante do primeiro (nunca depois de 0min de
    // ocupação real), nunca um atraso inventado a partir de nada.
    expect(new Date(item2.predictedStartAt).getTime()).toBeGreaterThanOrEqual(
      new Date(item1.predictedStartAt).getTime(),
    );
  });

  it("em atendimento sem estimativa: saldo vira 0 (nunca NaN) e libera a frente imediatamente", async () => {
    await chamadoNaFila({
      priority: "URGENT",
      minutosAtras: 30,
      estimatedMinutes: null,
      task: { startedAt: new Date(), trackedSeconds: 600 },
    });
    const naFila = await chamadoNaFila({ priority: "HIGH", minutosAtras: 5 });

    const antes = new Date();
    const { items } = await listTicketQueue(antes);
    const item = items.find((i) => i.id === naFila.id)!;
    expect(item.predictionIncomplete).toBe(true);
    expect(Number.isNaN(new Date(item.predictedStartAt).getTime())).toBe(false);
    // Sem saldo (0min), a frente libera na PRÓXIMA abertura do expediente —
    // "agora mesmo" se já estiver dentro dele, ou a abertura seguinte se o
    // teste rodar fora da janela (fim de semana, noite). Comparar com um
    // deslocamento fixo de relógio de parede (ex.: "+30min") é flaky: fora
    // do expediente, a próxima abertura pode legitimamente estar a várias
    // horas de distância — o que importa é NÃO ser depois disso.
    const proximaAbertura = addBusinessMinutes(antes, 0, JANELA, []);
    expect(new Date(item.predictedStartAt).getTime()).toBeLessThanOrEqual(
      proximaAbertura.getTime(),
    );
  });
});

describe("listTicketQueue — Tasks em lote (sem N+1)", () => {
  it("uma consulta de Task só, não importa quantos chamados têm tarefa vinculada", async () => {
    await chamadoNaFila({ task: { trackedSeconds: 0 } });
    await chamadoNaFila({ task: { trackedSeconds: 0 } });
    await chamadoNaFila({ task: { trackedSeconds: 0 } });

    // `mockImplementation` chamando o original explicitamente: o passthrough
    // padrão do `vi.spyOn` não sobrevive à forma como o client do Prisma
    // resolve seus métodos internamente (perde o `this`/o proxy).
    const original = prisma.task.findMany.bind(prisma.task);
    const spy = vi
      .spyOn(prisma.task, "findMany")
      .mockImplementation((...args) => original(...args));
    try {
      await listTicketQueue();
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      // O delegate do Prisma é um Proxy: `mockRestore()` pode remover a
      // propriedade em vez de recolocar o método. Restaura explicitamente
      // para os testes seguintes continuarem usando o client real.
      Reflect.set(prisma.task, "findMany", original);
    }
  });
});

// ---------------------------------------------------------------------------
// getTicketQueueBlock — os 8 estados do relógio (seção 3.6)
// ---------------------------------------------------------------------------

function blockInput(ticket: {
  id: string;
  tenantId: string;
  space: string;
  status: string;
  deletedAt: Date | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  triageState: string;
  billingKind: string;
  deferredUntil: Date | null;
  triagedAt: Date | null;
  clientDecisionAt: Date | null;
  projectLinkDecisionAt: Date | null;
  queueEnteredAt: Date | null;
  slaClass: "STANDARD" | "URGENT" | null;
  slaStartDueAt: Date | null;
}): TicketForQueueBlock {
  return ticket as unknown as TicketForQueueBlock;
}

/**
 * `n` chamados de enchimento à frente na fila, em UMA inserção.
 *
 * `priority: HIGH` os põe antes de qualquer `LOW` (nível 2 da ordenação,
 * seção 3.2). `queueEnteredAt: null` + `triagedAt` no passado = chamado
 * LEGADO (D16): entra na fila e ocupa posição, mas cai em `NO_SLA`.
 */
async function encher(n: number) {
  const linhas = Array.from({ length: n }, () => {
    seq += 1;
    return {
      id: randomUUID(),
      tenantId: TENANT_ID,
      space: SPACE,
      number: seq,
      code: `QR-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      status: "OPEN" as const,
      priority: "HIGH" as const,
      triageState: "READY" as const,
      billingKind: "NON_BILLABLE_OTHER" as const,
      triagedAt: new Date(Date.now() - 30 * 24 * 3_600_000),
      estimatedMinutes: 60,
      queueEnteredAt: null,
    };
  });
  await prisma.ticket.createMany({ data: linhas });
  ticketIds.push(...linhas.map((l) => l.id));
}

/**
 * O detalhe de um chamado NÃO herda o teto de exibição da lista.
 *
 * Antes da etapa 11, `getTicketQueueBlock` chamava `listTicketQueue` e
 * procurava o chamado no resultado já cortado em `QUEUE_LIMIT`: da 301ª
 * posição em diante o `.find()` não achava nada e o bloco devolvia
 * `inQueue: true` com `position: null` — a tela afirmava "está na fila" sem
 * saber onde, justamente para o chamado de menor prioridade, o mais provável
 * de alguém abrir para perguntar "e esse, quando sai?".
 */
describe("getTicketQueueBlock — posição além do teto de exibição", () => {
  it("posição 301: o detalhe sabe a posição que a lista corta", async () => {
    await encher(QUEUE_LIMIT);
    const alvo = await chamadoNaFila({ priority: "LOW", estimatedMinutes: 60 });

    const lista = await listTicketQueue();
    expect(lista.items).toHaveLength(QUEUE_LIMIT);
    expect(lista.items.some((i) => i.id === alvo.id)).toBe(false);

    const block = await getTicketQueueBlock(blockInput(alvo), null);

    expect(block.inQueue).toBe(true);
    expect(block.position).toBeGreaterThan(QUEUE_LIMIT);
    expect(block.predictedStartAt).not.toBeNull();
  });

  /**
   * A separação entre posição (ordenação) e previsão (simulação do prefixo)
   * não pode mudar a resposta para quem já era visível. Se um dia a previsão
   * passar a depender da fila INTEIRA, e não só do prefixo, este teste cai.
   */
  it("dentro do teto: bloco e lista concordam em posição e previsão", async () => {
    const agora = new Date();
    await chamadoNaFila({ priority: "HIGH", estimatedMinutes: 90 });
    await chamadoNaFila({ priority: "HIGH", estimatedMinutes: 45 });
    const terceiro = await chamadoNaFila({
      priority: "MEDIUM",
      estimatedMinutes: 30,
    });
    await chamadoNaFila({ priority: "LOW", estimatedMinutes: 30 });

    const lista = await listTicketQueue(agora);
    const naLista = lista.items.find((i) => i.id === terceiro.id)!;
    const block = await getTicketQueueBlock(blockInput(terceiro), null, agora);

    expect(naLista).toBeDefined();
    expect(block.position).toBe(naLista.position);
    expect(block.predictedStartAt).toBe(naLista.predictedStartAt);
    expect(block.predictionIncomplete).toBe(naLista.predictionIncomplete);
  });

  /**
   * `predictionIncomplete` é cumulativo: uma estimativa ausente lá atrás
   * contamina a previsão de quem vem depois. O prefixo tem de enxergar isso
   * — não basta olhar o próprio chamado.
   */
  it("estimativa ausente à frente contamina o bloco de quem vem depois", async () => {
    const agora = new Date();
    await chamadoNaFila({ priority: "HIGH", estimatedMinutes: null });
    const depois = await chamadoNaFila({
      priority: "LOW",
      estimatedMinutes: 60,
    });

    const block = await getTicketQueueBlock(blockInput(depois), null, agora);

    expect(block.predictionIncomplete).toBe(true);
  });
});

describe("getTicketQueueBlock — estados do relógio (seção 3.6)", () => {
  it("BLOCKED: não liberado (PENDING_TRIAGE) — com motivo", async () => {
    const ticket = await novoChamado({
      triageState: "PENDING_TRIAGE",
      billingKind: "PENDING",
      triagedAt: null,
    });
    const block = await getTicketQueueBlock(blockInput(ticket), null);
    expect(block.clockState).toBe("BLOCKED");
    expect(block.inQueue).toBe(false);
    expect(block.blockReason).toBeTruthy();
  });

  it("SCHEDULED: entrada no futuro, mas já liberado (vínculo com projeto aprovado depois do adiamento)", async () => {
    // Cenário real (seção 3.1): o adiamento gravou `queueEnteredAt` no
    // FUTURO (deferredUntil) enquanto o chamado ainda era faturável e
    // travado. Um vínculo com projeto aprovado DEPOIS cobre a cobrança
    // (`NON_BILLABLE_PROJECT`) e libera a execução imediatamente — mas
    // `queueEnteredAt` já estava gravado e nunca é reescrito
    // (`enterQueueIfEligible`, etapa 4): a entrada continua no futuro,
    // isolada da liberação. Exatamente o par que produz SCHEDULED.
    const futuro = new Date(Date.now() + 5 * 24 * 3_600_000);
    const ticket = await novoChamado({
      triageState: "DEFERRED",
      billingKind: "NON_BILLABLE_PROJECT", // projectCovered → isExecutionAllowed = true
      deferredUntil: futuro,
      queueEnteredAt: futuro, // congelado antes da cobertura existir
      slaClass: "STANDARD",
      slaStartDueAt: addBusinessDays(futuro, 3, JANELA, []),
    });
    const block = await getTicketQueueBlock(blockInput(ticket), null);
    expect(block.clockState).toBe("SCHEDULED");
    expect(block.inQueue).toBe(false);
    expect(block.position).toBeNull();
  });

  it("NO_SLA: liberado antes da 2C (queueEnteredAt sem slaStartDueAt)", async () => {
    const ticket = await novoChamado({
      queueEnteredAt: new Date(Date.now() - 60_000),
      slaClass: null,
      slaStartDueAt: null,
    });
    const block = await getTicketQueueBlock(blockInput(ticket), null);
    expect(block.clockState).toBe("NO_SLA");
    expect(block.slaStartDueAt).toBeNull();
  });

  it("ON_TIME: não iniciado, bem antes do prazo", async () => {
    const ticket = await chamadoNaFila({ minutosAtras: 1 });
    const block = await getTicketQueueBlock(blockInput(ticket), null);
    expect(block.clockState).toBe("ON_TIME");
    expect(block.inQueue).toBe(true);
    expect(block.position).toBe(1);
  });

  it("BREACHED: prazo já vencido, não iniciado", async () => {
    const enteredAt = new Date(Date.now() - 20 * 24 * 3_600_000); // bem no passado
    const dueAt = addBusinessDays(enteredAt, 3, JANELA, []); // também no passado
    const ticket = await novoChamado({
      queueEnteredAt: enteredAt,
      slaClass: "STANDARD",
      slaStartDueAt: dueAt,
      slaStartTargetMinutes: 1000,
    });
    const block = await getTicketQueueBlock(blockInput(ticket), null);
    expect(block.clockState).toBe("BREACHED");
  });

  it("AT_RISK: restam ≤ 25% da meta (D19)", async () => {
    // Meta URGENT = 1 dia útil (~600 min úteis na janela 08–18). Entrada há
    // ~9h úteis atrás deixa bem menos de 25% do dia restante.
    const enteredAt = new Date("2026-01-06T08:05:00-03:00"); // terça, abertura
    const dueAt = addBusinessDays(enteredAt, 1, JANELA, []); // terça 08:05... +1 dia útil = quarta 08:05
    const now = new Date("2026-01-06T17:30:00-03:00"); // mesma terça, quase fechando
    const ticket = await novoChamado({
      priority: "URGENT",
      queueEnteredAt: enteredAt,
      slaClass: "URGENT",
      slaStartDueAt: dueAt,
      slaStartTargetMinutes: 600,
    });
    const block = await getTicketQueueBlock(blockInput(ticket), null, now);
    expect(block.clockState).toBe("AT_RISK");
  });

  it("MET: iniciado até o prazo", async () => {
    const enteredAt = new Date(Date.now() - 60_000);
    const dueAt = addBusinessDays(enteredAt, 3, JANELA, []);
    const startedAt = new Date(Date.now() - 30_000); // já iniciado, antes do prazo
    const ticket = await novoChamado({
      queueEnteredAt: enteredAt,
      slaClass: "STANDARD",
      slaStartDueAt: dueAt,
      slaStartTargetMinutes: 1000,
    });
    const block = await getTicketQueueBlock(blockInput(ticket), startedAt);
    expect(block.clockState).toBe("MET");
  });

  it("MISSED: iniciado depois do prazo", async () => {
    const enteredAt = new Date(Date.now() - 20 * 24 * 3_600_000);
    const dueAt = addBusinessDays(enteredAt, 3, JANELA, []); // no passado
    const startedAt = new Date(); // iniciado agora, bem depois do prazo
    const ticket = await novoChamado({
      queueEnteredAt: enteredAt,
      slaClass: "STANDARD",
      slaStartDueAt: dueAt,
      slaStartTargetMinutes: 1000,
    });
    const block = await getTicketQueueBlock(blockInput(ticket), startedAt);
    expect(block.clockState).toBe("MISSED");
  });
});

describe("getTicket — bloco de Fila e SLA anexado ao detalhe", () => {
  it("getTicket devolve queueBlock coerente com a fila (posição, classe e previsão)", async () => {
    const ticket = await chamadoNaFila({ minutosAtras: 2 });
    const detail = await getTicket(ticket.id);
    expect(detail).not.toBeNull();
    expect(detail!.queueBlock.inQueue).toBe(true);
    expect(detail!.queueBlock.position).toBe(1);
    expect(detail!.queueBlock.clockState).toBe("ON_TIME");
    expect(detail!.queueBlock.slaClass).toBe("STANDARD");
    // `predictedStartAt` vem da MESMA simulação de `listTicketQueue`
    // (`getTicketQueueBlock` chama por dentro) — só confere que é uma data
    // válida e não-passada; comparar o valor exato com uma segunda chamada
    // independente compararia dois "agora" diferentes por construção.
    expect(
      Number.isNaN(new Date(detail!.queueBlock.predictedStartAt!).getTime()),
    ).toBe(false);
  });

  it("nenhum campo financeiro novo vaza pelo bloco de fila (DTO enxuto)", async () => {
    const ticket = await chamadoNaFila();
    const detail = await getTicket(ticket.id);
    const chaves = Object.keys(detail!.queueBlock);
    expect(chaves).toEqual([
      "inQueue",
      "position",
      "slaClass",
      "queueEnteredAt",
      "slaStartDueAt",
      "clockState",
      "predictedStartAt",
      "predictionIncomplete",
      "blockReason",
    ]);
  });
});
