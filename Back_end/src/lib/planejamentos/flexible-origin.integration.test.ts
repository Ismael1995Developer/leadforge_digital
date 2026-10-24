/**
 * ProjectPlan sem dependência exclusiva de reunião (MyFamily Fase C).
 *
 * Prova, contra Postgres real, as três coisas que o `meetingId @unique`
 * obrigatório impedia — e que a migration passou a permitir:
 *
 * 1. projeto SEM reunião nenhuma (manual, ou vindo de chamado);
 * 2. VÁRIAS reuniões no mesmo projeto;
 * 3. projeto ANTIGO (com `meetingId` legado preenchido) continua íntegro e
 *    continua descobrível pelo vínculo novo.
 *
 * O ponto 3 é o que a migration tinha de arriscado: se o backfill falhasse,
 * um projeto existente ficaria órfão de reunião sem ninguém notar.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";

const createdPlanIds: string[] = [];
const createdMeetingIds: string[] = [];

async function criarReuniao(projectPlanId?: string) {
  const m = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Reunião ${randomUUID()}`,
      status: "ENDED",
      projectPlanId,
    },
  });
  createdMeetingIds.push(m.id);
  return m;
}

async function criarPlano(
  data: { origin?: "MANUAL" | "MEETING" | "TICKET"; meetingId?: string } = {},
) {
  const p = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: `Projeto ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
      origin: data.origin ?? "MANUAL",
      meetingId: data.meetingId,
    },
  });
  createdPlanIds.push(p.id);
  return p;
}

afterEach(async () => {
  const meetingIds = createdMeetingIds.splice(0);
  const planIds = createdPlanIds.splice(0);
  if (meetingIds.length) {
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  if (planIds.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: planIds } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  }
});

describe("ProjectPlan pode existir sem reunião", () => {
  it("projeto MANUAL não precisa de meetingId", async () => {
    const plano = await criarPlano({ origin: "MANUAL" });

    expect(plano.meetingId).toBeNull();
    expect(plano.origin).toBe("MANUAL");
  });

  it("projeto vindo de CHAMADO também nasce sem reunião", async () => {
    const plano = await criarPlano({ origin: "TICKET" });
    expect(plano.origin).toBe("TICKET");
    expect(plano.meetingId).toBeNull();
  });

  it("origem é auditoria, não relacionamento — não existe segundo caminho pra reunião", async () => {
    const plano = await criarPlano({ origin: "MANUAL" });
    const comReunioes = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plano.id },
      include: { meetings: true },
    });
    expect(comReunioes.meetings).toHaveLength(0);
  });
});

describe("várias reuniões no mesmo projeto", () => {
  it("3 reuniões apontam pro MESMO projeto — antes o @unique proibia", async () => {
    const plano = await criarPlano();
    await criarReuniao(plano.id);
    await criarReuniao(plano.id);
    await criarReuniao(plano.id);

    const comReunioes = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plano.id },
      include: { meetings: { orderBy: { startedAt: "asc" } } },
    });
    expect(comReunioes.meetings).toHaveLength(3);
  });

  it("apagar o projeto NÃO apaga a reunião — é trabalho já realizado e cronometrado", async () => {
    const plano = await criarPlano();
    const reuniao = await criarReuniao(plano.id);

    await prisma.projectPlan.delete({ where: { id: plano.id } });
    createdPlanIds.splice(createdPlanIds.indexOf(plano.id), 1);

    const relida = await prisma.meeting.findUniqueOrThrow({
      where: { id: reuniao.id },
    });
    expect(relida.projectPlanId).toBeNull(); // SetNull, não Cascade
  });

  it("uma reunião pode não gerar projeto nenhum", async () => {
    const reuniao = await criarReuniao();
    expect(reuniao.projectPlanId).toBeNull();
  });
});

describe("projeto LEGADO (meetingId preenchido) continua íntegro", () => {
  it("o legado é preservado e o vínculo novo funciona em paralelo", async () => {
    // Reproduz exatamente a forma de um projeto criado ANTES da Fase C: o
    // campo legado preenchido. A migration fez o backfill do lado novo; aqui
    // simulamos os dois lados coexistindo, que é o estado pós-migration.
    const reuniao = await criarReuniao();
    const plano = await criarPlano({
      origin: "MEETING",
      meetingId: reuniao.id,
    });
    await prisma.meeting.update({
      where: { id: reuniao.id },
      data: { projectPlanId: plano.id },
    });

    const relido = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plano.id },
      include: { meetings: true },
    });

    expect(relido.meetingId).toBe(reuniao.id); // legado intacto
    expect(relido.meetings).toHaveLength(1); // e descobrível pelo lado novo
    expect(relido.meetings[0].id).toBe(reuniao.id);
    expect(relido.origin).toBe("MEETING");
  });

  it("dois projetos legados podem apontar pro mesmo meetingId — o @unique caiu", async () => {
    // Não é um estado que o código vá produzir, mas prova que a restrição
    // deixou de existir no banco: era ela que impedia a evolução.
    const reuniao = await criarReuniao();
    await criarPlano({ origin: "MEETING", meetingId: reuniao.id });
    await expect(
      criarPlano({ origin: "MEETING", meetingId: reuniao.id }),
    ).resolves.toBeDefined();
  });
});

describe("isolamento", () => {
  it("projeto de outro espaço não é alcançado por consulta do espaço ativo", async () => {
    const outro = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing",
        name: `Projeto de outro espaço ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
        origin: "MANUAL",
      },
    });
    createdPlanIds.push(outro.id);

    const doEspaco = await prisma.projectPlan.findMany({
      where: { tenantId: TENANT_ID, space: SPACE, id: outro.id },
    });
    expect(doEspaco).toHaveLength(0);
  });
});
