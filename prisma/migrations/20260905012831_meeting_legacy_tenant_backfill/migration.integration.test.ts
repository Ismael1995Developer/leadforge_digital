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
 * Hotfix de atomicidade (2026-09-05, revisão pós-#292, P1): o projeto roda
 * Prisma 5.22.0 — não confiamos em transação implícita do Prisma Migrate
 * nesta versão. O `.sql` real agora declara `BEGIN`/`COMMIT` explícitos
 * (ver migration.sql). Duas camadas de prova aqui:
 *
 *   Camada A (estrutural) — lê o texto do `.sql` e afirma que `BEGIN`
 *   aparece antes do primeiro `UPDATE`, `COMMIT` aparece depois do
 *   assertion fail-closed, e nenhum `COMMIT` aparece antes dele.
 *
 *   Camada B (comportamento) — `runMigration()` lê os statements do
 *   arquivo real (mesma técnica de `crm/pipelines/repository.prospeccao-
 *   migration.integration.test.ts`), ignora APENAS os dois comandos de
 *   controle `BEGIN`/`COMMIT` (texto literal enviado via
 *   `$executeRawUnsafe` não garante conexão única através do pool do
 *   Prisma Client — não adianta nada), e roda o restante dentro de
 *   `prisma.$transaction(async (tx) => {...})`, que SIM garante uma única
 *   conexão/transação real pro teste, com rollback automático se qualquer
 *   statement do meio lançar. Os UPDATEs e o assertion nunca são
 *   reimplementados — sempre lidos do arquivo.
 *
 * O teste decisivo é "ROLLBACK REAL" abaixo: cria uma fixture reparável
 * (que sozinha seria corrigida com sucesso) JUNTO com uma fixture ambígua
 * na MESMA execução — depois da rejeição esperada, a fixture reparável
 * precisa continuar EXATAMENTE como estava antes (nenhum UPDATE parcial
 * sobrevive). Só `rejects.toThrow()` não prova isso sozinho.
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

function parseStatements(): string[] {
  return MIGRATION_SQL.split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Camada B (comportamento) — ver docstring do arquivo. Ignora só `BEGIN`/
 *  `COMMIT` (a transação de teste é fornecida pelo `prisma.$transaction`
 *  abaixo); os UPDATEs e o assertion continuam vindo do arquivo real. */
async function runMigration(): Promise<void> {
  const statements = parseStatements().filter(
    (s) => !/^(BEGIN|COMMIT)$/i.test(s),
  );
  await prisma.$transaction(async (tx) => {
    for (const stmt of statements) {
      await tx.$executeRawUnsafe(stmt);
    }
  });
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

describe("migration.sql — estrutura da transação explícita (Camada A, hotfix pós-#292)", () => {
  it("BEGIN aparece antes do primeiro UPDATE; COMMIT aparece depois do assertion; nenhum COMMIT antes dele", () => {
    const beginIndex = MIGRATION_SQL.search(/^\s*BEGIN\s*;/m);
    const firstUpdateIndex = MIGRATION_SQL.search(/^\s*UPDATE\s/m);
    const assertionIndex = MIGRATION_SQL.indexOf("SELECT 1 / (");
    const commitIndex = MIGRATION_SQL.search(/^\s*COMMIT\s*;/m);

    expect(beginIndex).toBeGreaterThan(-1);
    expect(firstUpdateIndex).toBeGreaterThan(-1);
    expect(assertionIndex).toBeGreaterThan(-1);
    expect(commitIndex).toBeGreaterThan(-1);

    expect(beginIndex).toBeLessThan(firstUpdateIndex);
    expect(assertionIndex).toBeGreaterThan(firstUpdateIndex);
    expect(commitIndex).toBeGreaterThan(assertionIndex);

    // Nenhum COMMIT entre BEGIN e o assertion — garante que os dois
    // UPDATEs e o assertion estão TODOS dentro da mesma transação, nunca
    // um COMMIT precoce no meio do backfill.
    const bodyBeforeAssertion = MIGRATION_SQL.slice(beginIndex, assertionIndex);
    expect(bodyBeforeAssertion).not.toMatch(/^\s*COMMIT\s*;/m);
  });

  it("statements de controle (BEGIN/COMMIT) aparecem exatamente 1 vez cada no arquivo real", () => {
    const statements = parseStatements();
    const controlStatements = statements.filter((s) =>
      /^(BEGIN|COMMIT)$/i.test(s),
    );
    expect(controlStatements.map((s) => s.toUpperCase())).toEqual([
      "BEGIN",
      "COMMIT",
    ]);
  });
});

describe("migration 20260905012831 — backfill de tenant legado de Meeting/ProjectPlan (Camada B)", () => {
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

  it("ROLLBACK REAL: fixture reparável + fixture ambígua na MESMA execução — migration rejeita, e a reparável continua EXATAMENTE como estava (nenhum UPDATE parcial sobrevive)", async () => {
    const tenantB = `tenant-test-${randomUUID().slice(0, 8)}`;
    const tenantC = `tenant-test-${randomUUID().slice(0, 8)}`;

    // A) reparável — padrão conhecido, com ProjectPlan legado. Sozinha,
    // esta fixture seria corrigida com sucesso (já provado no 1º teste
    // acima) — o que este teste prova é que ela NUNCA fica parcialmente
    // corrigida quando outra linha, na MESMA execução, força o abort.
    const {
      task: taskA,
      meeting: meetingA,
      projectPlan: planA,
    } = await createLegacyFixture({
      meetingTenantId: LEADFORGE,
      taskTenantId: tenantB,
      withProjectPlan: true,
    });

    // B) ambígua — space divergente, fora do padrão conhecido, força o
    // assertion fail-closed a abortar a transação inteira.
    await createLegacyFixture({
      meetingTenantId: LEADFORGE,
      taskTenantId: tenantC,
      meetingSpace: "marketing",
      taskSpace: "solar",
    });

    await expect(runMigration()).rejects.toThrow(/division by zero/i);

    const meetingAAfter = await prisma.meeting.findUniqueOrThrow({
      where: { id: meetingA.id },
    });
    const planAAfter = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: planA!.id },
    });
    const taskAAfter = await prisma.task.findUniqueOrThrow({
      where: { id: taskA.id },
    });

    // Prova de ROLLBACK real: a fixture A é exatamente o padrão que os
    // testes acima provam que a migration CORRIGE com sucesso quando roda
    // sozinha — aqui ela precisa continuar no tenant ORIGINAL, porque a
    // transação inteira foi desfeita por causa da fixture B.
    expect(meetingAAfter.tenantId).toBe(LEADFORGE); // NUNCA tenantB
    expect(planAAfter.tenantId).toBe(LEADFORGE); // NUNCA tenantB
    expect(taskAAfter.tenantId).toBe(tenantB); // Task nunca é alvo de UPDATE
  });
});
