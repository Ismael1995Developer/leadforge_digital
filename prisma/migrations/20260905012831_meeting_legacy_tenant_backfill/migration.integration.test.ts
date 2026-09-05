/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre a migration `20260905012831_meeting_legacy_tenant_backfill`
 * (PR10 hotfix pós-#291, P1 legado) — executa o ARQUIVO .sql real (não uma
 * reimplementação da lógica), contra fixtures sintéticas com tenants
 * aleatórios, pra provar que o backfill de tenant legado de Meeting/
 * ProjectPlan funciona, é idempotente, nunca toca clientId/dealId, e falha
 * fechado (aborta) quando encontra um padrão divergente que não sabe
 * corrigir sozinho (ex.: space divergente entre Meeting e Task).
 *
 * Mesma técnica de execução de `crm/pipelines/repository.prospeccao-
 * migration.integration.test.ts`: lê o arquivo real e roda cada statement
 * via `$executeRawUnsafe` (por isso a migration evita blocos PL/pgSQL com
 * `;` internos — ver comentário no próprio migration.sql).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- meeting_legacy_tenant_backfill/migration.integration
 */

import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";

const MIGRATION_SQL = readFileSync(
  join(
    process.cwd(),
    "prisma/migrations/20260905012831_meeting_legacy_tenant_backfill/migration.sql",
  ),
  "utf8",
);

async function runMigration(): Promise<void> {
  const statements = MIGRATION_SQL.split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const stmt of statements) {
    await prisma.$executeRawUnsafe(stmt);
  }
}

const SPACE = "marketing";
const LEADFORGE = "leadforge";

const createdMeetingIds: string[] = [];
const createdTaskIds: string[] = [];
const createdProjectPlanIds: string[] = [];
const createdClientIds: string[] = [];

async function createLegacyFixture(opts: {
  meetingTenantId?: string;
  taskTenantId: string;
  meetingSpace?: string;
  taskSpace?: string;
  withProjectPlan?: boolean;
  clientId?: string;
  dealId?: string;
}) {
  const task = await prisma.task.create({
    data: {
      tenantId: opts.taskTenantId,
      space: opts.taskSpace ?? SPACE,
      title: "Reunião: fixture legada",
      trackedSeconds: 60,
    },
  });
  createdTaskIds.push(task.id);

  const meeting = await prisma.meeting.create({
    data: {
      tenantId: opts.meetingTenantId ?? LEADFORGE,
      space: opts.meetingSpace ?? SPACE,
      taskId: task.id,
      title: `Reunião legada ${randomUUID()}`,
      status: "ENDED",
      clientId: opts.clientId ?? null,
      dealId: opts.dealId ?? null,
    },
  });
  createdMeetingIds.push(meeting.id);

  let projectPlan = null;
  if (opts.withProjectPlan) {
    projectPlan = await prisma.projectPlan.create({
      data: {
        tenantId: opts.meetingTenantId ?? LEADFORGE,
        space: opts.meetingSpace ?? SPACE,
        meetingId: meeting.id,
        name: "Plano legado",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2026-01-31"),
      },
    });
    createdProjectPlanIds.push(projectPlan.id);
  }

  return { task, meeting, projectPlan };
}

async function createTestClient(tenantId: string) {
  const client = await prisma.client.create({
    data: {
      tenantId,
      space: SPACE,
      companyName: `Cliente legado ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

afterEach(async () => {
  const meetingIds = createdMeetingIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  const planIds = createdProjectPlanIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (planIds.length) {
    await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  }
  if (meetingIds.length) {
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

describe("migration 20260905012831 — backfill de tenant legado de Meeting/ProjectPlan", () => {
  it("Meeting+Task+ProjectPlan no padrão legado conhecido: repara os três pro tenant da Task, spaces preservados", async () => {
    const tenantB = `tenant-test-${randomUUID().slice(0, 8)}`;
    const { task, meeting, projectPlan } = await createLegacyFixture({
      meetingTenantId: LEADFORGE,
      taskTenantId: tenantB,
      withProjectPlan: true,
    });

    await runMigration();

    const meetingAfter = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    const taskAfter = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    const planAfter = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: projectPlan!.id },
    });

    expect(meetingAfter.tenantId).toBe(tenantB);
    expect(taskAfter.tenantId).toBe(tenantB); // Task nunca foi tocada, já estava certa
    expect(planAfter.tenantId).toBe(tenantB);
    expect(meetingAfter.space).toBe(SPACE);
    expect(taskAfter.space).toBe(SPACE);
    expect(planAfter.space).toBe(SPACE);
  });

  it("clientId/dealId nunca são alterados pelo backfill", async () => {
    const tenantB = `tenant-test-${randomUUID().slice(0, 8)}`;
    const client = await createTestClient(LEADFORGE);
    const dealId = `deal_${randomUUID()}`;
    const { meeting } = await createLegacyFixture({
      meetingTenantId: LEADFORGE,
      taskTenantId: tenantB,
      clientId: client.id,
      dealId,
    });

    await runMigration();

    const meetingAfter = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(meetingAfter.tenantId).toBe(tenantB); // reparada
    expect(meetingAfter.clientId).toBe(client.id); // intocado
    expect(meetingAfter.dealId).toBe(dealId); // intocado
  });

  it("Meeting e Task já corretas (mesmo tenant) — nenhuma alteração", async () => {
    const tenantB = `tenant-test-${randomUUID().slice(0, 8)}`;
    const { task, meeting } = await createLegacyFixture({
      meetingTenantId: tenantB,
      taskTenantId: tenantB,
    });

    await runMigration();

    const meetingAfter = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    const taskAfter = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(meetingAfter.tenantId).toBe(tenantB);
    expect(taskAfter.tenantId).toBe(tenantB);
  });

  it("idempotente: rodar a migration 2x depois de reparada não muda nada na 2ª vez", async () => {
    const tenantB = `tenant-test-${randomUUID().slice(0, 8)}`;
    const { meeting } = await createLegacyFixture({
      meetingTenantId: LEADFORGE,
      taskTenantId: tenantB,
      withProjectPlan: true,
    });

    await runMigration();
    const afterFirst = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(afterFirst.tenantId).toBe(tenantB);

    await runMigration(); // 2ª execução
    const afterSecond = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(afterSecond.tenantId).toBe(tenantB);
    expect(afterSecond.updatedAt.getTime()).toBe(
      afterFirst.updatedAt.getTime(),
    ); // não regravou
  });

  it("Meeting com taskId null — nunca é tocada (sem âncora confiável)", async () => {
    const meeting = await prisma.meeting.create({
      data: {
        tenantId: LEADFORGE,
        space: SPACE,
        taskId: null,
        title: `Reunião sem âncora ${randomUUID()}`,
        status: "ENDED",
      },
    });
    createdMeetingIds.push(meeting.id);

    await runMigration();

    const meetingAfter = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(meetingAfter.tenantId).toBe(LEADFORGE); // intocada
  });

  it("fail-closed: Meeting/Task com space divergente aborta a migration inteira", async () => {
    const tenantB = `tenant-test-${randomUUID().slice(0, 8)}`;
    await createLegacyFixture({
      meetingTenantId: LEADFORGE,
      taskTenantId: tenantB,
      meetingSpace: "marketing",
      taskSpace: "solar", // space DIVERGENTE — fora do padrão conhecido
    });

    await expect(runMigration()).rejects.toThrow(/division by zero/i);
  });
});
