/**
 * Criação de projeto e transição de etapas contra Postgres real.
 *
 * O que só aparece com banco: o template aplicado de verdade na criação, o
 * congelamento de `warrantyDaysSnapshot` no momento em que o Beta encerra, e
 * o fato de mudar a configuração DEPOIS não mexer em projeto já criado.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { ConflictError } from "@backend/lib/api";
import { createProjectPlan, completeProjectPlanStage } from "./repository";
import { warrantyWindow } from "./stage-flow";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const createdPlanIds: string[] = [];

async function novoProjeto(
  overrides: Partial<Parameters<typeof createProjectPlan>[0]> = {},
  origin: "MANUAL" | "MEETING" | "TICKET" = "MANUAL",
) {
  const plan = await createProjectPlan(
    {
      name: `Projeto ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
      ...overrides,
    },
    origin,
  );
  createdPlanIds.push(plan.id);
  return plan;
}

async function definirGarantia(dias: number) {
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, warrantyDefaultDays: dias },
    update: { warrantyDefaultDays: dias },
  });
}

/** Conclui em sequência até (inclusive) o code informado. */
async function avancarAte(planId: string, code: string) {
  const ordem = [
    "BACKLOG",
    "PLANNING",
    "DEVELOPMENT",
    "QA",
    "BETA",
    "WARRANTY",
    "CLOSING",
  ] as const;
  for (const c of ordem) {
    await completeProjectPlanStage(planId, c);
    if (c === code) return;
  }
}

beforeEach(async () => {
  await definirGarantia(30);
});

afterEach(async () => {
  const ids = createdPlanIds.splice(0);
  if (ids.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: ids } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: ids } } });
  }
  await definirGarantia(30);
});

describe("createProjectPlan", () => {
  it("projeto manual nasce com as 7 etapas do template, ordenadas", async () => {
    const plan = await novoProjeto();

    const stages = await prisma.projectPlanStage.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
    });
    expect(stages.map((s) => s.code)).toEqual([
      "BACKLOG",
      "PLANNING",
      "DEVELOPMENT",
      "QA",
      "BETA",
      "WARRANTY",
      "CLOSING",
    ]);
  });

  it("grava a origem explicitamente — nunca herda o default do schema", async () => {
    const manual = await novoProjeto({}, "MANUAL");
    const doChamado = await novoProjeto({}, "TICKET");

    expect(manual.origin).toBe("MANUAL");
    expect(doChamado.origin).toBe("TICKET");
    expect(manual.meetingId).toBeNull();
  });

  it("horas de planejamento e reserva do Beta vêm da configuração e ficam nas etapas", async () => {
    const plan = await novoProjeto();
    const settings = await prisma.pricingSettings.findUniqueOrThrow({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    });
    const stages = await prisma.projectPlanStage.findMany({
      where: { projectPlanId: plan.id },
    });

    expect(stages.find((s) => s.code === "PLANNING")?.estimatedMinutes).toBe(
      settings.planningDefaultMinutes,
    );
    expect(stages.find((s) => s.code === "BETA")?.estimatedMinutes).toBe(
      settings.betaReserveDefaultMinutes,
    );
  });

  it("override de planejamento é respeitado dentro do teto", async () => {
    const plan = await novoProjeto({ planningMinutes: 300 });
    const planning = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: plan.id, code: "PLANNING" },
    });
    expect(planning.estimatedMinutes).toBe(300);
    expect(plan.plannedEstimatedMinutes).toBe(300);
  });

  it("planejamento acima do teto é recusado, e nada é criado", async () => {
    // Conta pelo nome único: outras suítes criam projetos em paralelo, então
    // o total geral de projetos não prova nada.
    const name = `Acima do teto ${randomUUID()}`;
    await expect(
      novoProjeto({ name, planningMinutes: 100_000 }),
    ).rejects.toThrow(/planejamento/i);
    await expect(prisma.projectPlan.count({ where: { name } })).resolves.toBe(
      0,
    );
  });

  it("objetivo livre é persistido", async () => {
    const plan = await novoProjeto({ objective: "Integrar B2B e B2C" });
    expect(plan.objective).toBe("Integrar B2B e B2C");
  });
});

describe("completeProjectPlanStage", () => {
  it("conclui a atual e inicia a seguinte, carimbando as datas", async () => {
    const plan = await novoProjeto();

    const r = await completeProjectPlanStage(plan.id, "BACKLOG");
    expect(r.completedCode).toBe("BACKLOG");
    expect(r.startedCode).toBe("PLANNING");

    const stages = await prisma.projectPlanStage.findMany({
      where: { projectPlanId: plan.id },
    });
    const backlog = stages.find((s) => s.code === "BACKLOG")!;
    const planning = stages.find((s) => s.code === "PLANNING")!;
    expect(backlog.status).toBe("DONE");
    expect(backlog.completedAt).not.toBeNull();
    expect(planning.status).toBe("IN_PROGRESS");
    expect(planning.startedAt).not.toBeNull();
  });

  it("pular etapa é recusado pelo BACKEND, não só pela UI", async () => {
    const plan = await novoProjeto();
    await expect(
      completeProjectPlanStage(plan.id, "BETA"),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("concluir a mesma etapa duas vezes é recusado", async () => {
    const plan = await novoProjeto();
    await completeProjectPlanStage(plan.id, "BACKLOG");
    await expect(
      completeProjectPlanStage(plan.id, "BACKLOG"),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("projeto de OUTRO espaço não é alcançado", async () => {
    const outro = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing",
        name: `Projeto outro espaço ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
        origin: "MANUAL",
      },
    });
    createdPlanIds.push(outro.id);

    await expect(completeProjectPlanStage(outro.id, "BACKLOG")).rejects.toThrow(
      /não encontrado/i,
    );
  });
});

describe("garantia — snapshot no encerramento do Beta", () => {
  it("concluir o BETA congela os dias de garantia vigentes", async () => {
    await definirGarantia(45);
    const plan = await novoProjeto();

    await avancarAte(plan.id, "BETA");

    const relido = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(relido.warrantyDaysSnapshot).toBe(45);
  });

  it("antes do Beta não existe snapshot — garantia não começou", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");

    const relido = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(relido.warrantyDaysSnapshot).toBeNull();
  });

  it("mudar a configuração DEPOIS não altera a garantia já iniciada", async () => {
    await definirGarantia(30);
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BETA");

    await definirGarantia(90); // admin mexeu na configuração

    const relido = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(relido.warrantyDaysSnapshot).toBe(30); // promessa preservada
  });

  it("a janela de garantia começa no completedAt do BETA — fonte única", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BETA");

    const beta = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: plan.id, code: "BETA" },
    });
    const relido = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });

    const janela = warrantyWindow({
      betaCompletedAt: beta.completedAt,
      warrantyDaysSnapshot: relido.warrantyDaysSnapshot,
      now: new Date(),
    });
    expect(janela).not.toBeNull();
    expect(janela!.startAt).toEqual(beta.completedAt);
    expect(janela!.active).toBe(true);
  });
});
