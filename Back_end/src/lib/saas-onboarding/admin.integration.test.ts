/**
 * Gestão dos passos de onboarding (Feature-052.3) no banco real: criar, editar,
 * reordenar e apagar sem perder o progresso, e a ordem chegando ao cliente.
 */
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import {
  createStep,
  deleteStep,
  listAdminSteps,
  reorderSteps,
  updateStep,
} from "./admin";

const created: string[] = [];

afterAll(async () => {
  // Restaura a semente: o que o teste apagou ou desativou volta ao estado da migration.
  await prisma.saasOnboardingStep.deleteMany({
    where: { id: { in: created } },
  });
  await prisma.saasOnboardingStep.updateMany({
    where: { id: { startsWith: "onb-flow-" } },
    data: { deletedAt: null, active: true },
  });
  await prisma.saasOnboardingStep.update({
    where: { id: "onb-flow-file" },
    data: { title: "Envie um arquivo", description: null },
  });
  const order = ["contact", "deal", "task", "file", "team"];
  for (const [i, k] of order.entries()) {
    await prisma.saasOnboardingStep.update({
      where: { id: `onb-flow-${k}` },
      data: { sortOrder: (i + 1) * 10 },
    });
  }
});

describe("passos de onboarding (052.3)", () => {
  it("apagar e recriar o mesmo fato reaproveita o registro e o progresso", async () => {
    const seed = await prisma.saasOnboardingStep.findUniqueOrThrow({
      where: { id: "onb-flow-file" },
    });
    await deleteStep(prisma, seed.id);
    expect((await listAdminSteps(prisma)).some((s) => s.id === seed.id)).toBe(
      false,
    );
    const again = await createStep(prisma, {
      productKey: "leadforge_flow",
      title: "Envie um arquivo (novo texto)",
      href: "/flow/arquivos",
      factKey: "flow.file",
    });
    expect(again.id).toBe(seed.id);
    expect(again.title).toBe("Envie um arquivo (novo texto)");
  });

  it("recusa passo duplicado para o mesmo fato", async () => {
    await expect(
      createStep(prisma, {
        productKey: "leadforge_flow",
        title: "Outro contato",
        href: "/flow/contatos",
        factKey: "flow.contact",
      }),
    ).rejects.toThrow();
  });

  it("edita só o que veio e rejeita passo inexistente", async () => {
    const out = await updateStep(prisma, "onb-flow-task", { active: false });
    expect(out.active).toBe(false);
    expect(out.title).toBe("Crie uma tarefa");
    await expect(
      updateStep(prisma, "nao-existe-123", { active: true }),
    ).rejects.toThrow();
  });

  it("reordena e exige a lista exata dos passos vivos", async () => {
    const live = (await listAdminSteps(prisma))
      .filter((s) => s.productKey === "leadforge_flow")
      .map((s) => s.id);
    const invertida = [...live].reverse();
    await reorderSteps(prisma, "leadforge_flow", invertida);
    const depois = (await listAdminSteps(prisma))
      .filter((s) => s.productKey === "leadforge_flow")
      .map((s) => s.id);
    expect(depois).toEqual(invertida);
    await expect(
      reorderSteps(prisma, "leadforge_flow", invertida.slice(1)),
    ).rejects.toThrow();
    await expect(
      reorderSteps(prisma, "leadforge_flow", [
        ...invertida.slice(1),
        invertida[1]!,
      ]),
    ).rejects.toThrow();
  });
});
