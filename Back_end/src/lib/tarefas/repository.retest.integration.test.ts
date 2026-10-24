import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectPlanStageCode } from "@prisma/client";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("round4-retest"),
}));
vi.mock("@backend/lib/spaces/server", async () => {
  const { getSpace } = await import("@backend/lib/spaces/config");
  return {
    getActiveSpace: vi.fn().mockResolvedValue(getSpace("myfamily")),
    getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
  };
});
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
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { createTask, updateTask, moveTask, softDeleteTask } from "./repository";
import {
  approveProjectPlan,
  classifyProjectTask,
} from "@backend/lib/planejamentos/repository";
import { stageGateBlockers } from "@backend/lib/planejamentos/stage-flow";

const TENANT = "round4-retest";
const plans: string[] = [];
const meetings: string[] = [];

function context(space: SpaceId) {
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(space));
  vi.mocked(getActiveSpaceId).mockResolvedValue(space);
}

async function fixture(
  code: ProjectPlanStageCode = "QA",
  space: SpaceId = "myfamily",
) {
  context(space);
  const meeting = await prisma.meeting.create({
    data: { tenantId: TENANT, space, title: randomUUID(), status: "ENDED" },
  });
  meetings.push(meeting.id);
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space,
      meetingId: meeting.id,
      name: randomUUID(),
      startDate: new Date("2026-09-01"),
      endDate: new Date("2026-10-01"),
    },
  });
  plans.push(plan.id);
  const stage = await prisma.projectPlanStage.create({
    data: {
      tenantId: TENANT,
      space,
      projectPlanId: plan.id,
      code,
      label: code,
      position: 0,
    },
  });
  const link = {
    projectPlanId: plan.id,
    projectPlanStageId: stage.id,
    requiredForStageCompletion: true,
  };
  const original = await createTask({ title: "Validar critério", ...link });
  return { plan, stage, original, link };
}

afterEach(async () => {
  const ids = plans.splice(0);
  await prisma.task.deleteMany({
    where: { projectPlanId: { in: ids }, tenantId: TENANT },
  });
  await prisma.projectPlan.deleteMany({
    where: { id: { in: ids }, tenantId: TENANT },
  });
  await prisma.meeting.deleteMany({
    where: { id: { in: meetings.splice(0) }, tenantId: TENANT },
  });
  context("myfamily");
});

describe("Rodada 4 — retestes e histórico persistidos", () => {
  it("arraste com snapshot anterior à conclusão não reabre QA fora do MyFamily", async () => {
    const { original } = await fixture("QA", "marketing");
    const snapshot = await prisma.task.findUniqueOrThrow({
      where: { id: original.id },
    });
    await updateTask(original.id, {
      status: "DONE",
      stageOutcome: "REJECTED",
    });
    // Simula a leitura inicial feita antes de outra requisição concluir.
    // A releitura transacional é real e precisa prevalecer sobre o snapshot.
    // Não usar vi.spyOn no delegate Prisma: mockRestore deixa findFirst
    // quebrado ("is not a function") e contamina o restante da suíte.
    const realFindFirst = prisma.task.findFirst.bind(prisma.task);
    let staleOnce = true;
    prisma.task.findFirst = (async (args) => {
      if (staleOnce) {
        staleOnce = false;
        return snapshot;
      }
      return realFindFirst(args);
    }) as typeof prisma.task.findFirst;
    try {
      await expect(moveTask(original.id, snapshot.status, 0)).rejects.toThrow(
        /histórico/,
      );
      expect(
        (await prisma.task.findUniqueOrThrow({ where: { id: original.id } }))
          .status,
      ).toBe("DONE");
    } finally {
      prisma.task.findFirst = realFindFirst;
    }
  });

  it.each(["QA", "BETA"] as const)(
    "%s exige resultado e conclui atomicamente; rejeição mantém IN_PROGRESS",
    async (code) => {
      const { original, plan } = await fixture(code);
      await expect(updateTask(original.id, { status: "DONE" })).rejects.toThrow(
        /resultado/,
      );
      await expect(moveTask(original.id, "DONE", 0)).rejects.toThrow(
        /resultado/,
      );
      expect(
        (await prisma.task.findUniqueOrThrow({ where: { id: original.id } }))
          .status,
      ).toBe(original.status);
      const stageOutcome = code === "QA" ? "REJECTED" : "CHANGES_REQUESTED";
      const done = await updateTask(original.id, {
        status: "DONE",
        stageOutcome,
      });
      expect(done).toMatchObject({ status: "DONE", stageOutcome });
      expect(
        (await prisma.projectPlan.findUniqueOrThrow({ where: { id: plan.id } }))
          .status,
      ).toBe("IN_PROGRESS");
      await prisma.projectPlan.update({
        where: { id: plan.id },
        data: { status: "IN_REVIEW" },
      });
      await expect(approveProjectPlan(plan.id)).rejects.toThrow(
        /sem aprovação/,
      );
    },
  );

  it("duas criações concorrentes produzem somente um reteste obrigatório/PENDING", async () => {
    const { original, link } = await fixture();
    await updateTask(original.id, { status: "DONE", stageOutcome: "REJECTED" });
    const input = {
      ...link,
      title: "Reteste",
      retestOfTaskId: original.id,
      requiredForStageCompletion: false,
      stageOutcome: "APPROVED" as const,
    };
    const results = await Promise.allSettled([
      createTask(input),
      createTask(input),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const rows = await prisma.task.findMany({
      where: { retestOfTaskId: original.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      stageOutcome: "PENDING",
      requiredForStageCompletion: true,
      outcome: null,
      trackedSeconds: 0,
    });
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: original.id } }))
        .stageOutcome,
    ).toBe("REJECTED");
  });

  it("cadeia A → B → C aprovada libera revisão sem modificar A/B", async () => {
    const { original: a, link, plan } = await fixture();
    await updateTask(a.id, { status: "DONE", stageOutcome: "REJECTED" });
    const b = await createTask({ ...link, title: "B", retestOfTaskId: a.id });
    await updateTask(b.id, { status: "DONE", stageOutcome: "REJECTED" });
    const c = await createTask({ ...link, title: "C", retestOfTaskId: b.id });
    await updateTask(c.id, { status: "DONE", stageOutcome: "APPROVED" });
    expect(
      (await prisma.projectPlan.findUniqueOrThrow({ where: { id: plan.id } }))
        .status,
    ).toBe("IN_REVIEW");
    expect((await approveProjectPlan(plan.id)).status).toBe("APPROVED");
    const rows = await prisma.task.findMany({
      where: { id: { in: [a.id, b.id] } },
    });
    expect(
      rows.every((t) => t.status === "DONE" && t.stageOutcome === "REJECTED"),
    ).toBe(true);
  });

  it.each(["cancel", "delete"] as const)(
    "%s do reteste aberto reativa original e permite outra tentativa",
    async (action) => {
      const { original, link, plan } = await fixture();
      await updateTask(original.id, {
        status: "DONE",
        stageOutcome: "REJECTED",
      });
      const retest = await createTask({
        ...link,
        title: "Reteste",
        retestOfTaskId: original.id,
      });
      if (action === "cancel")
        await updateTask(retest.id, { status: "CANCELLED" });
      else await softDeleteTask(retest.id);
      const rows = await prisma.task.findMany({
        where: { projectPlanId: plan.id, deletedAt: null },
      });
      expect(stageGateBlockers(rows, ["DONE"], "QA").map((t) => t.id)).toEqual([
        original.id,
      ]);
      await expect(
        createTask({
          ...link,
          title: "Nova tentativa",
          retestOfTaskId: original.id,
        }),
      ).resolves.toMatchObject({ retestOfTaskId: original.id });
    },
  );

  it.each(["marketing", "solar", "myfamily", "particular"] as const)(
    "histórico imutável no Space %s",
    async (space) => {
      const { original, link } = await fixture("QA", space);
      const done = getSpace(space).board.doneStatuses[0];
      await updateTask(original.id, { status: done, stageOutcome: "REJECTED" });
      await expect(
        updateTask(original.id, { stageOutcome: "APPROVED" }),
      ).rejects.toThrow();
      await expect(
        updateTask(original.id, {
          status: getSpace(space).board.defaultStatus,
        }),
      ).rejects.toThrow();
      await expect(
        moveTask(original.id, getSpace(space).board.defaultStatus, 0),
      ).rejects.toThrow();
      await expect(
        classifyProjectTask({
          projectPlanId: link.projectPlanId,
          taskId: original.id,
          projectPlanStageId: null,
        }),
      ).rejects.toThrow(/histórico/);
      await expect(
        classifyProjectTask({
          projectPlanId: link.projectPlanId,
          taskId: original.id,
          requiredForStageCompletion: false,
        }),
      ).rejects.toThrow(/histórico/);
      expect(
        (await prisma.task.findUniqueOrThrow({ where: { id: original.id } }))
          .stageOutcome,
      ).toBe("REJECTED");
    },
  );

  it.each([
    "open",
    "approved",
    "development",
    "stage",
    "project",
    "space",
    "tenant",
  ] as const)("recusa tentativa inválida: %s", async (invalid) => {
    const { original, link } = await fixture(
      invalid === "development" ? "DEVELOPMENT" : "QA",
    );
    // Fixtures de legado não podem avançar o plano automaticamente.
    await prisma.task.update({
      where: { id: original.id },
      data: {
        status: invalid === "open" ? "TODO" : "DONE",
        stageOutcome: invalid === "approved" ? "APPROVED" : "REJECTED",
        ...(invalid === "space" ? { space: "marketing" } : {}),
        ...(invalid === "tenant" ? { tenantId: "other-tenant" } : {}),
      },
    });
    let target = link;
    if (invalid === "project") target = (await fixture()).link;
    if (invalid === "stage") {
      const beta = await prisma.projectPlanStage.create({
        data: {
          tenantId: TENANT,
          space: "myfamily",
          projectPlanId: link.projectPlanId,
          code: "BETA",
          label: "Beta",
          position: 1,
        },
      });
      target = { ...link, projectPlanStageId: beta.id };
    }
    try {
      await expect(
        createTask({
          ...target,
          title: "Inválido",
          retestOfTaskId: original.id,
        }),
      ).rejects.toThrow();
    } finally {
      await prisma.task.update({
        where: { id: original.id },
        data: { tenantId: TENANT, space: "myfamily" },
      });
    }
  });

  it("legado DONE sem resultado permanece sem resultado e não pode sair do gate por classificação", async () => {
    const { original, link } = await fixture();
    await prisma.task.update({
      where: { id: original.id },
      data: { status: "DONE", stageOutcome: null },
    });
    await expect(
      classifyProjectTask({
        projectPlanId: link.projectPlanId,
        taskId: original.id,
        requiredForStageCompletion: false,
      }),
    ).rejects.toThrow(/histórico/);
    await expect(
      createTask({
        ...link,
        title: "Reteste legado",
        retestOfTaskId: original.id,
      }),
    ).resolves.toMatchObject({ stageOutcome: "PENDING" });
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: original.id } }))
        .stageOutcome,
    ).toBeNull();
  });

  it("conclusão e classificação concorrentes nunca apagam veredito concluído", async () => {
    const { original, link } = await fixture("QA", "marketing");
    const results = await Promise.allSettled([
      updateTask(original.id, { status: "DONE", stageOutcome: "REJECTED" }),
      classifyProjectTask({
        projectPlanId: link.projectPlanId,
        taskId: original.id,
        projectPlanStageId: null,
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const row = await prisma.task.findUniqueOrThrow({
      where: { id: original.id },
    });
    if (row.status === "DONE")
      expect(row).toMatchObject({
        projectPlanStageId: link.projectPlanStageId,
        stageOutcome: "REJECTED",
      });
    else
      expect(row).toMatchObject({
        projectPlanStageId: null,
        stageOutcome: null,
      });
  });
});
