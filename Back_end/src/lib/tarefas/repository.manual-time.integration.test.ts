/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.timer.integration.test.ts`.
 *
 * Cobre a Fase 8.6 (lançamento e correção manual de horas): autoria
 * (performedById × createdById), permissão (própria hora × terceiro), Space
 * do executor, cálculo de duração/classificação no backend, snapshot
 * persistido, sobreposição (entre TaskTimeEntry e TaskActiveSession, cross-
 * Space), correção com reclassificação, e rollback.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.manual-time.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  createManualTimeEntry,
  updateTimeEntry,
  startTimerSession,
  addTrackedSeconds,
} from "./repository";
import { upsertSchedule } from "@backend/lib/usuarios/repository";
import type { ScheduleInput } from "@backend/lib/usuarios/validation";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const OTHER_SPACE: SpaceId = "solar";

const createdTaskIds: string[] = [];
const createdUserIds: string[] = [];

async function createTestUser(spaces: SpaceId[] = [SPACE, OTHER_SPACE]) {
  const user = await prisma.user.create({
    data: {
      email: `manual-time-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de Teste (Fase 8.6)",
      role: "colaborador",
      spaces,
      // 017.3d: responsável/executor precisa ser do tenant (vínculo ativo),
      // como todo usuário real desde a I.2.
      tenantMemberships: {
        create: { tenantId: TENANT_ID, role: "member", active: true },
      },
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createAdmin() {
  const admin = await prisma.user.create({
    data: {
      email: `manual-time-admin-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Admin de Teste (Fase 8.6)",
      role: "admin",
      spaces: [],
      // 017.3d: responsável/executor precisa ser do tenant (vínculo ativo),
      // como todo usuário real desde a I.2.
      tenantMemberships: {
        create: { tenantId: TENANT_ID, role: "member", active: true },
      },
    },
  });
  createdUserIds.push(admin.id);
  return admin;
}

async function createTestTask(space: SpaceId = SPACE) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Tarefa de teste ${randomUUID()}`,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

/** Jornada que cobre o dia inteiro, todo dia — a sessão inteira cai 100%
 *  regular, útil quando o teste não é sobre a classificação em si. */
function wideScheduleInput(
  overrides: Partial<ScheduleInput> = {},
): ScheduleInput {
  return {
    workDays: [0, 1, 2, 3, 4, 5, 6],
    workStart: "00:00",
    workEnd: "23:59",
    breaks: [],
    timezone: "America/Sao_Paulo",
    autoPause: true,
    autoCloseAtEnd: true,
    weeklyTargetMinutes: null,
    ...overrides,
  };
}

function iso(d: Date): string {
  return d.toISOString();
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  const userIds = createdUserIds.splice(0);
  if (taskIds.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  for (const userId of userIds) {
    await prisma.workSchedule.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  vi.restoreAllMocks();
});

describe("createManualTimeEntry — permissão (Fase 8.6)", () => {
  it("1. lançamento próprio autorizado — colaborador lança a própria hora", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    const start = new Date("2026-05-20T12:00:00.000Z");
    const end = new Date("2026-05-20T13:00:00.000Z");

    const result = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(start),
        endedAt: iso(end),
        justification: "Trabalho offline",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    expect(result.seconds).toBe(3600);
    const entry = await prisma.taskTimeEntry.findUnique({
      where: { id: result.entryId },
    });
    expect(entry?.performedById).toBe(user.id);
    expect(entry?.createdById).toBe(user.id);
  });

  it("2. sem permissão → bloqueado (colaborador não pode lançar hora de terceiro)", async () => {
    const author = await createTestUser();
    const other = await createTestUser();
    const task = await createTestTask();

    await expect(
      createManualTimeEntry(
        task.id,
        {
          performedById: other.id,
          startedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
          endedAt: iso(new Date("2026-05-20T13:00:00.000Z")),
          justification: "Tentativa não autorizada",
        },
        { userId: author.id, isAdmin: false },
        SPACE,
      ),
    ).rejects.toThrow(/permissão/i);

    const rows = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(rows).toHaveLength(0); // nada gravado
  });

  it("3. lançamento para terceiro autorizado — admin lança hora de outro usuário", async () => {
    const admin = await createAdmin();
    const other = await createTestUser();
    const task = await createTestTask();

    const result = await createManualTimeEntry(
      task.id,
      {
        performedById: other.id,
        startedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T13:00:00.000Z")),
        justification: "Lançamento retroativo autorizado pelo gestor",
      },
      { userId: admin.id, isAdmin: true },
      SPACE,
    );

    const entry = await prisma.taskTimeEntry.findUnique({
      where: { id: result.entryId },
    });
    expect(entry?.performedById).toBe(other.id); // quem executou
    expect(entry?.createdById).toBe(admin.id); // quem registrou
  });

  it("5. executor fora do Space → bloqueado", async () => {
    const admin = await createAdmin();
    const outsider = await createTestUser([OTHER_SPACE]); // sem acesso a SPACE
    const task = await createTestTask(SPACE);

    await expect(
      createManualTimeEntry(
        task.id,
        {
          performedById: outsider.id,
          startedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
          endedAt: iso(new Date("2026-05-20T13:00:00.000Z")),
          justification: "Executor sem acesso ao espaço",
        },
        { userId: admin.id, isAdmin: true },
        SPACE,
      ),
    ).rejects.toThrow(/espaço/i);

    const rows = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(rows).toHaveLength(0);
  });
});

describe("createManualTimeEntry — cálculo no backend (Fase 8.6)", () => {
  it("6. duração é sempre calculada no backend a partir de startedAt/endedAt", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    const start = new Date("2026-05-20T08:00:00.000Z");
    const end = new Date("2026-05-20T09:30:00.000Z"); // 1h30 = 5400s

    const result = await createManualTimeEntry(
      task.id,
      { startedAt: iso(start), endedAt: iso(end), justification: "Ajuste" },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    expect(result.seconds).toBe(5400);
    const updatedTask = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updatedTask.trackedSeconds).toBe(5400);
  });

  it("7. regular/overtime são calculados a partir da jornada do executor no Space", async () => {
    const user = await createTestUser();
    await upsertSchedule(
      user.id,
      SPACE,
      wideScheduleInput({ workStart: "08:00", workEnd: "17:30" }),
    );
    const task = await createTestTask();

    // 17:00–19:00 (America/Sao_Paulo, UTC-3): 17:00-17:30 regular, 17:30-19:00
    // overtime — mesmo exemplo já validado em classify-hours.test.ts.
    const start = new Date("2026-05-20T20:00:00.000Z"); // 17:00 -03:00
    const end = new Date("2026-05-20T22:00:00.000Z"); // 19:00 -03:00

    const result = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(start),
        endedAt: iso(end),
        justification: "Hora extra real",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    expect(result.regularSeconds).toBe(30 * 60);
    expect(result.overtimeSeconds).toBe(90 * 60);
    expect(result.regularSeconds + result.overtimeSeconds).toBe(result.seconds);
  });

  it("8. o scheduleSnapshot usado na classificação é persistido na entrada", async () => {
    const user = await createTestUser();
    await upsertSchedule(
      user.id,
      SPACE,
      wideScheduleInput({ workStart: "07:00", workEnd: "16:00" }),
    );
    const task = await createTestTask();

    const result = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T13:00:00.000Z")),
        justification: "Confere snapshot",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    const entry = await prisma.taskTimeEntry.findUnique({
      where: { id: result.entryId },
    });
    expect(entry?.scheduleSnapshot).toMatchObject({
      workStart: "07:00",
      workEnd: "16:00",
      timezone: "America/Sao_Paulo",
    });
    expect(entry?.origin).toBe("MANUAL");
  });
});

describe("createManualTimeEntry — sobreposição (Fase 8.6)", () => {
  it("9. sobreposição com TaskTimeEntry existente do mesmo executor → bloqueada", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
        justification: "Primeiro lançamento",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    await expect(
      createManualTimeEntry(
        task.id,
        {
          // Sobrepõe [10:00,12:00) — começa antes do fim.
          startedAt: iso(new Date("2026-05-20T11:00:00.000Z")),
          endedAt: iso(new Date("2026-05-20T13:00:00.000Z")),
          justification: "Segundo lançamento, sobreposto",
        },
        { userId: user.id, isAdmin: false },
        SPACE,
      ),
    ).rejects.toThrow(/já existe|sobrepõe|intervalo/i);

    const rows = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(rows).toHaveLength(1); // só o primeiro
  });

  it("intervalos adjacentes (fim de um = início do outro) são permitidos", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
        justification: "Primeiro",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    const result = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T12:00:00.000Z")), // adjacente, não sobrepõe
        endedAt: iso(new Date("2026-05-20T13:00:00.000Z")),
        justification: "Segundo, adjacente",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );
    expect(result.seconds).toBe(3600);
  });

  it("10. sobreposição com TaskActiveSession HUMAN ativa do mesmo executor → bloqueada", async () => {
    const user = await createTestUser();
    const runningTask = await createTestTask();
    const manualTask = await createTestTask();

    await startTimerSession(runningTask.id, user.id, "HUMAN", SPACE);

    await expect(
      createManualTimeEntry(
        manualTask.id,
        {
          // Termina depois de agora — sobrepõe o timer ainda em andamento.
          startedAt: iso(new Date(Date.now() - 60_000)),
          endedAt: iso(new Date(Date.now() + 60_000)),
          justification: "Tenta lançar enquanto o timer roda",
        },
        { userId: user.id, isAdmin: false },
        SPACE,
      ),
    ).rejects.toThrow(/cronômetro ativo/i);

    const rows = await prisma.taskTimeEntry.findMany({
      where: { taskId: manualTask.id },
    });
    expect(rows).toHaveLength(0);

    await prisma.taskActiveSession.deleteMany({
      where: { taskId: runningTask.id },
    });
  });

  it("11. sobreposição é detectada cross-Space (mesmo tenant, executor igual)", async () => {
    const user = await createTestUser([SPACE, OTHER_SPACE]);
    const taskA = await createTestTask(SPACE);
    const taskB = await createTestTask(OTHER_SPACE);

    await createManualTimeEntry(
      taskA.id,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
        justification: "Lançamento no Space A",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    await expect(
      createManualTimeEntry(
        taskB.id,
        {
          startedAt: iso(new Date("2026-05-20T11:00:00.000Z")), // sobrepõe A
          endedAt: iso(new Date("2026-05-20T13:00:00.000Z")),
          justification: "Lançamento no Space B, sobreposto",
        },
        { userId: user.id, isAdmin: false },
        OTHER_SPACE,
      ),
    ).rejects.toThrow(/já existe|sobrepõe|intervalo/i);
  });
});

describe("createManualTimeEntry — rollback (Fase 8.6)", () => {
  it("15. falha ao criar a TaskTimeEntry não deixa trackedSeconds parcial", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    let fired = false;
    prisma.$use(async (params, next) => {
      if (
        !fired &&
        params.model === "TaskTimeEntry" &&
        params.action === "create" &&
        (params.args as { data?: { taskId?: string } })?.data?.taskId ===
          task.id
      ) {
        fired = true;
        throw new Error("falha simulada na gravação da TaskTimeEntry");
      }
      return next(params);
    });

    await expect(
      createManualTimeEntry(
        task.id,
        {
          startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
          endedAt: iso(new Date("2026-05-20T11:00:00.000Z")),
          justification: "Deve reverter",
        },
        { userId: user.id, isAdmin: false },
        SPACE,
      ),
    ).rejects.toThrow("falha simulada");

    const updatedTask = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updatedTask.trackedSeconds).toBe(0);
    const rows = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(rows).toHaveLength(0);
  });
});

describe("updateTimeEntry — correção (Fase 8.6)", () => {
  it("4. terceiro sem permissão → bloqueado (colaborador não corrige entrada de outro executor)", async () => {
    const owner = await createTestUser();
    const outsider = await createTestUser();
    const task = await createTestTask();

    const result = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T11:00:00.000Z")),
        justification: "Original",
      },
      { userId: owner.id, isAdmin: false },
      SPACE,
    );

    await expect(
      updateTimeEntry(
        result.entryId,
        {
          startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
          endedAt: iso(new Date("2026-05-20T12:00:00.000Z")),
          reason: "Tentativa não autorizada",
        },
        { userId: outsider.id, isAdmin: false },
      ),
    ).rejects.toThrow(/próprias sessões/i);
  });

  it("12. correção recalcula seconds e regular/overtime a partir do scheduleSnapshot persistido", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, wideScheduleInput());
    const task = await createTestTask();

    const created = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T11:00:00.000Z")),
        justification: "Original",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );
    expect(created.seconds).toBe(3600);

    await updateTimeEntry(
      created.entryId,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T12:00:00.000Z")), // 2h agora
        reason: "Esqueci de fechar o cronômetro",
      },
      { userId: user.id, isAdmin: false },
    );

    const entry = await prisma.taskTimeEntry.findUniqueOrThrow({
      where: { id: created.entryId },
    });
    expect(entry.seconds).toBe(7200);
    // Jornada ampla → tudo regular; classificação foi recalculada, não copiada.
    expect(entry.regularSeconds).toBe(7200);
    expect(entry.overtimeSeconds).toBe(0);
    expect(entry.editedById).toBe(user.id);
    expect(entry.editedAt).not.toBeNull();
  });

  it("13. correção atualiza Task.trackedSeconds pelo delta, atomicamente", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    const created = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T11:00:00.000Z")), // 1h = 3600s
        justification: "Original",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );
    const afterCreate = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(afterCreate.trackedSeconds).toBe(3600);

    await updateTimeEntry(
      created.entryId,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T10:30:00.000Z")), // agora 30min
        reason: "Correção de horário",
      },
      { userId: user.id, isAdmin: false },
    );

    const afterUpdate = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(afterUpdate.trackedSeconds).toBe(1800); // 3600 - 1800 de delta
  });

  it("14. entrada legada sem scheduleSnapshot permanece unclassified após correção", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    // Simula uma entrada HISTÓRICA (anterior à Fase 8.5/8.6): sem snapshot.
    const legacy = await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 3600,
        startedAt: new Date("2026-01-05T10:00:00.000Z"),
        endedAt: new Date("2026-01-05T11:00:00.000Z"),
        performedById: user.id,
        createdById: user.id,
        // origin/scheduleSnapshot/regularSeconds/overtimeSeconds: null (default)
      },
    });
    await prisma.task.update({
      where: { id: task.id },
      data: { trackedSeconds: 3600 },
    });

    await updateTimeEntry(
      legacy.id,
      {
        startedAt: iso(new Date("2026-01-05T10:00:00.000Z")),
        endedAt: iso(new Date("2026-01-05T11:30:00.000Z")), // corrige a duração
        reason: "Ajuste de ponto",
      },
      { userId: user.id, isAdmin: false },
    );

    const corrected = await prisma.taskTimeEntry.findUniqueOrThrow({
      where: { id: legacy.id },
    });
    expect(corrected.seconds).toBe(5400); // duração corrigida normalmente
    expect(corrected.regularSeconds).toBeNull(); // não inventa classificação
    expect(corrected.overtimeSeconds).toBeNull();
  });

  it("também verifica sobreposição antes de aceitar a correção", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T14:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T15:00:00.000Z")),
        justification: "Entrada B (fixa)",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );
    const entryA = await createManualTimeEntry(
      task.id,
      {
        startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
        endedAt: iso(new Date("2026-05-20T11:00:00.000Z")),
        justification: "Entrada A (será corrigida)",
      },
      { userId: user.id, isAdmin: false },
      SPACE,
    );

    // Tenta esticar A até sobrepor B — deve ser bloqueado.
    await expect(
      updateTimeEntry(
        entryA.entryId,
        {
          startedAt: iso(new Date("2026-05-20T10:00:00.000Z")),
          endedAt: iso(new Date("2026-05-20T14:30:00.000Z")),
          reason: "Correção inválida",
        },
        { userId: user.id, isAdmin: false },
      ),
    ).rejects.toThrow(/já existe|sobrepõe|intervalo/i);

    const stillOriginal = await prisma.taskTimeEntry.findUniqueOrThrow({
      where: { id: entryA.entryId },
    });
    expect(stillOriginal.seconds).toBe(3600); // não mudou
  });
});

describe("addTrackedSeconds — rota legada /tempo (Fase 8.6)", () => {
  it("rejeita executor HUMAN (explícito) — não vira atalho pro lançamento manual", async () => {
    const task = await createTestTask();
    await expect(
      addTrackedSeconds(task.id, 3600, { executor: "HUMAN", userId: "x" }),
    ).rejects.toThrow(/descontinuado/i);

    const rows = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(rows).toHaveLength(0);
  });

  it("rejeita executor omitido (default era HUMAN)", async () => {
    const task = await createTestTask();
    await expect(
      addTrackedSeconds(task.id, 3600, { userId: "x" }),
    ).rejects.toThrow(/descontinuado/i);
  });

  it("continua funcionando normalmente pra AI/SYSTEM/MONITORING", async () => {
    const task = await createTestTask();
    const trackedSeconds = await addTrackedSeconds(task.id, 1800, {
      executor: "AI",
      userId: "x",
    });
    expect(trackedSeconds).toBe(1800);

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry?.executor).toBe("AI");
  });
});
