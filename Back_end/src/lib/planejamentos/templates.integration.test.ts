/**
 * Modelos de projeto e criação a partir de modelo (Fase C2.2) — Postgres real.
 *
 * O que só aparece com banco: o snapshot (editar o modelo depois NÃO mexe no
 * projeto), a criação atômica (projeto + 7 etapas + tarefas nas etapas certas,
 * ou nada) e o escopo tenant+espaço dos modelos.
 *
 * Como rodar localmente:
 *   npm run test -- planejamentos/templates.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Tenant próprio: não interfere nas contagens por espaço de outras suítes.
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("c22-templates"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import {
  createProjectTemplate,
  deleteProjectTemplate,
  getProjectTemplate,
  listProjectTemplates,
  updateProjectTemplate,
} from "./templates-repository";
import {
  applyManualEstimate,
  applyTaskComplexity,
  draftsFromTemplate,
  draftsToTaskInputs,
  type TemplateItemInput,
} from "./templates";
import {
  createProjectFromWorkspace,
  getProjectCreateOptions,
} from "./workspace-repository";

const TENANT = "c22-templates";
const SPACE: SpaceId = "myfamily";

const templateIds: string[] = [];
const planIds: string[] = [];

function espaco(id: SpaceId) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(id);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(id));
}

const TASKS: TemplateItemInput[] = [
  {
    stageCode: "DEVELOPMENT",
    title: "Criar integração",
    description: "detalhe",
    estimatedMinutes: 480,
    requiredForStageCompletion: true,
  },
  {
    stageCode: "QA",
    title: "Testes de ponta a ponta",
    description: null,
    estimatedMinutes: 300,
    requiredForStageCompletion: false,
  },
];

/** Tabela de tempos por complexidade — a fonte da sugestão. */
const TABELA: TemplateItemInput[] = [
  {
    stageCode: "PLANNING",
    title: "Arquitetura",
    description: null,
    estimatedMinutes: 120,
    simpleEstimatedMinutes: 120,
    mediumEstimatedMinutes: 240,
    highEstimatedMinutes: 480,
    requiredForStageCompletion: true,
  },
  {
    stageCode: "DEVELOPMENT",
    title: "Desenvolvimento",
    description: null,
    estimatedMinutes: 480,
    simpleEstimatedMinutes: 480,
    mediumEstimatedMinutes: 960,
    highEstimatedMinutes: 1920,
    requiredForStageCompletion: true,
  },
];

async function modelo(
  overrides: Partial<Parameters<typeof createProjectTemplate>[0]> = {},
) {
  const t = await createProjectTemplate(
    {
      name: `Modelo ${randomUUID()}`,
      description: null,
      active: true,
      isDefault: false,
      tasks: TASKS,
      ...overrides,
    },
    "tpl-actor",
  );
  templateIds.push(t.id);
  return t;
}

async function projeto(input: Record<string, unknown>) {
  const plan = await createProjectFromWorkspace(
    {
      name: `Projeto ${randomUUID()}`,
      startDate: "2026-09-01",
      endDate: "2026-12-01",
      planningMinutes: 120,
      betaReserveMinutes: 120,
      ...input,
    } as Parameters<typeof createProjectFromWorkspace>[0],
    "tpl-actor",
  );
  planIds.push(plan.id);
  return plan;
}

afterEach(async () => {
  espaco(SPACE);
  const p = planIds.splice(0);
  if (p.length) {
    await prisma.task.deleteMany({ where: { projectPlanId: { in: p } } });
    await prisma.projectPlanStageTransition.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
  const t = templateIds.splice(0);
  if (t.length) {
    await prisma.projectTemplateTask.deleteMany({
      where: { templateId: { in: t } },
    });
    await prisma.projectTemplate.deleteMany({ where: { id: { in: t } } });
  }
});

describe("CRUD de modelos", () => {
  it("cria com itens ordenados por etapa e devolve os derivados", async () => {
    espaco(SPACE);
    const t = await modelo();
    expect(t.taskCount).toBe(2);
    expect(t.totalTaskMinutes).toBe(780);
    expect(t.tasks.map((i) => [i.stageCode, i.position])).toEqual([
      ["DEVELOPMENT", 0],
      ["QA", 0],
    ]);
  });

  it("só um padrão por espaço: marcar outro desmarca o anterior", async () => {
    espaco(SPACE);
    const primeiro = await modelo({ isDefault: true });
    const segundo = await modelo({ isDefault: true });
    const lista = await listProjectTemplates();
    expect(lista.find((t) => t.id === primeiro.id)?.isDefault).toBe(false);
    expect(lista.find((t) => t.id === segundo.id)?.isDefault).toBe(true);
  });

  it("salvar substitui a lista de itens", async () => {
    espaco(SPACE);
    const t = await modelo();
    const atualizado = await updateProjectTemplate(t.id, {
      name: t.name,
      description: null,
      active: true,
      isDefault: false,
      tasks: [
        {
          stageCode: "BACKLOG",
          title: "Levantar requisitos",
          description: null,
          estimatedMinutes: 60,
          requiredForStageCompletion: true,
        },
      ],
    });
    expect(atualizado.tasks.map((i) => i.title)).toEqual([
      "Levantar requisitos",
    ]);
    expect(
      await prisma.projectTemplateTask.count({ where: { templateId: t.id } }),
    ).toBe(1);
  });

  it("remover é soft: some da lista, sem apagar histórico", async () => {
    espaco(SPACE);
    const t = await modelo();
    await deleteProjectTemplate(t.id, "tpl-actor");
    expect((await listProjectTemplates()).some((x) => x.id === t.id)).toBe(
      false,
    );
    expect(await getProjectTemplate(t.id)).toBeNull();
    expect(await prisma.projectTemplate.count({ where: { id: t.id } })).toBe(1);
  });

  it("espaços com a MESMA área não compartilham modelo (MyFamily × Ultratech)", async () => {
    // C2.3: Ultratech Sistemas passou a ter a área (com o rótulo
    // "Desenvolvimento"), então o isolamento por espaço deixou de ser
    // teórico — dá para ligar o espaço ativo no outro e conferir.
    espaco(SPACE);
    const doMyFamily = await modelo();
    espaco("solar");
    const doUltratech = await modelo();

    const listaUltratech = await listProjectTemplates();
    expect(listaUltratech.map((t) => t.id)).toContain(doUltratech.id);
    expect(listaUltratech.map((t) => t.id)).not.toContain(doMyFamily.id);
    expect(await getProjectTemplate(doMyFamily.id)).toBeNull();

    espaco(SPACE);
    const listaMyFamily = await listProjectTemplates();
    expect(listaMyFamily.map((t) => t.id)).toContain(doMyFamily.id);
    expect(listaMyFamily.map((t) => t.id)).not.toContain(doUltratech.id);
    expect(await getProjectTemplate(doUltratech.id)).toBeNull();
    await expect(
      updateProjectTemplate(doUltratech.id, {
        name: "Sequestrado",
        description: null,
        active: true,
        isDefault: false,
        tasks: [],
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("modelo é do tenant + espaço: o de outro espaço não é visto nem editado", async () => {
    espaco(SPACE);
    // Criado direto no banco em OUTRO espaço (marketing não tem a área, então
    // não dá para trocar o espaço ativo e repetir a leitura por lá).
    const alheio = await prisma.projectTemplate.create({
      data: {
        tenantId: TENANT,
        space: "marketing",
        name: `Alheio ${randomUUID()}`,
      },
    });
    templateIds.push(alheio.id);
    const deOutroTenant = await prisma.projectTemplate.create({
      data: {
        tenantId: `outro-${randomUUID()}`,
        space: SPACE,
        name: `Outro tenant ${randomUUID()}`,
      },
    });
    templateIds.push(deOutroTenant.id);

    const lista = await listProjectTemplates();
    expect(lista.some((x) => x.id === alheio.id)).toBe(false);
    expect(lista.some((x) => x.id === deOutroTenant.id)).toBe(false);
    expect(await getProjectTemplate(alheio.id)).toBeNull();
    expect(await getProjectTemplate(deOutroTenant.id)).toBeNull();
    await expect(
      updateProjectTemplate(alheio.id, {
        name: "Sequestrado",
        description: null,
        active: true,
        isDefault: false,
        tasks: [],
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      deleteProjectTemplate(deOutroTenant.id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("opções do Novo projeto trazem só modelos ATIVOS, com o padrão pré-selecionado", async () => {
    espaco(SPACE);
    const padrao = await modelo({ isDefault: true });
    const inativo = await modelo({ active: false });
    const options = await getProjectCreateOptions();
    expect(options.defaultTemplateId).toBe(padrao.id);
    expect(options.templates.some((t) => t.id === inativo.id)).toBe(false);
  });
});

describe("criação a partir de modelo", () => {
  it("cria projeto, 7 etapas e as tarefas nas etapas certas, em uma transação", async () => {
    espaco(SPACE);
    const t = await modelo();
    const plan = await projeto({ templateId: t.id, tasks: TASKS });

    const stages = await prisma.projectPlanStage.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
    });
    expect(stages).toHaveLength(7);

    const tasks = await prisma.task.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
    });
    const stageCodeById = new Map(stages.map((s) => [s.id, s.code]));
    expect(
      tasks.map((task) => [
        task.title,
        stageCodeById.get(task.projectPlanStageId ?? ""),
        task.estimatedMinutes,
        task.requiredForStageCompletion,
      ]),
    ).toEqual([
      ["Criar integração", "DEVELOPMENT", 480, true],
      ["Testes de ponta a ponta", "QA", 300, false],
    ]);
    expect(tasks.every((task) => task.projectName === plan.name)).toBe(true);
    expect(
      (await prisma.projectPlan.findUniqueOrThrow({ where: { id: plan.id } }))
        .sourceTemplateId,
    ).toBe(t.id);
  });

  it("editar o modelo DEPOIS não muda o projeto (snapshot)", async () => {
    espaco(SPACE);
    const t = await modelo();
    const plan = await projeto({ templateId: t.id, tasks: TASKS });

    await updateProjectTemplate(t.id, {
      name: "Outro nome",
      description: null,
      active: true,
      isDefault: false,
      tasks: [
        {
          stageCode: "BACKLOG",
          title: "Tarefa nova do modelo",
          description: null,
          estimatedMinutes: 30,
          requiredForStageCompletion: true,
        },
      ],
    });

    const tasks = await prisma.task.findMany({
      where: { projectPlanId: plan.id },
      select: { title: true },
    });
    expect(tasks.map((x) => x.title).sort()).toEqual([
      "Criar integração",
      "Testes de ponta a ponta",
    ]);
  });

  it("tarefas revisadas mandam no projeto — o modelo é só sugestão", async () => {
    espaco(SPACE);
    const t = await modelo();
    const plan = await projeto({
      templateId: t.id,
      tasks: [
        {
          stageCode: "DEVELOPMENT",
          title: "Só esta, com outra estimativa",
          description: null,
          estimatedMinutes: 90,
          requiredForStageCompletion: false,
        },
      ],
    });
    const tasks = await prisma.task.findMany({
      where: { projectPlanId: plan.id },
      select: {
        title: true,
        estimatedMinutes: true,
        requiredForStageCompletion: true,
      },
    });
    expect(tasks).toEqual([
      {
        title: "Só esta, com outra estimativa",
        estimatedMinutes: 90,
        requiredForStageCompletion: false,
      },
    ]);
  });

  it("a complexidade escolhida define o tempo copiado para as tarefas", async () => {
    espaco(SPACE);
    const t = await modelo({ tasks: TABELA });

    const alto = draftsFromTemplate(t, "HIGH");
    const plan = await projeto({
      templateId: t.id,
      complexity: "HIGH",
      tasks: draftsToTaskInputs(alto),
    });

    const tasks = await prisma.task.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
      select: { title: true, estimatedMinutes: true, complexity: true },
    });
    expect(tasks).toEqual([
      { title: "Arquitetura", estimatedMinutes: 480, complexity: "HIGH" },
      { title: "Desenvolvimento", estimatedMinutes: 1920, complexity: "HIGH" },
    ]);

    // O MESMO modelo, na complexidade simples, sugere outros tempos.
    expect(
      draftsFromTemplate(t, "SIMPLE").map((d) => d.estimatedMinutes),
    ).toEqual([120, 480]);
  });

  it("tempo manual prevalece e a complexidade da tarefa fica registrada", async () => {
    espaco(SPACE);
    const t = await modelo({ tasks: TABELA });
    let drafts = draftsFromTemplate(t, "SIMPLE");
    // Override individual numa tarefa, tempo digitado na outra.
    drafts = applyTaskComplexity(drafts, 0, "VERY_HIGH", "SIMPLE");
    drafts = applyManualEstimate(drafts, 1, 75);

    const plan = await projeto({
      templateId: t.id,
      complexity: "SIMPLE",
      tasks: draftsToTaskInputs(drafts),
    });
    const tasks = await prisma.task.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
      select: { title: true, estimatedMinutes: true, complexity: true },
    });
    expect(tasks).toEqual([
      // Sem tempo em VERY_HIGH no modelo: cai no padrão do item.
      { title: "Arquitetura", estimatedMinutes: 120, complexity: "VERY_HIGH" },
      // Decisão humana: o tempo digitado vence a sugestão do nível SIMPLE.
      { title: "Desenvolvimento", estimatedMinutes: 75, complexity: "SIMPLE" },
    ]);
  });

  it("mudar a tabela do modelo depois não muda os tempos do projeto", async () => {
    espaco(SPACE);
    const t = await modelo({ tasks: TABELA });
    const plan = await projeto({
      templateId: t.id,
      complexity: "MEDIUM",
      tasks: draftsToTaskInputs(draftsFromTemplate(t, "MEDIUM")),
    });

    await updateProjectTemplate(t.id, {
      name: t.name,
      description: null,
      active: true,
      isDefault: false,
      tasks: TABELA.map((i) => ({
        ...i,
        mediumEstimatedMinutes: (i.mediumEstimatedMinutes ?? 0) * 2,
      })),
    });

    const tasks = await prisma.task.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
      select: { estimatedMinutes: true },
    });
    expect(tasks.map((x) => x.estimatedMinutes)).toEqual([240, 960]);
  });

  it("estimativa acima do teto configurado é recusada — no modelo e no projeto", async () => {
    espaco(SPACE);
    const { taskEstimateMaxMinutes } = await getPricingSettings(SPACE);
    const acima = taskEstimateMaxMinutes + 1;

    await expect(
      modelo({
        tasks: [{ ...TABELA[0], highEstimatedMinutes: acima }],
      }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const t = await modelo({ tasks: TABELA });
    await expect(
      projeto({
        templateId: t.id,
        tasks: [{ ...TASKS[0], estimatedMinutes: acima }],
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("modelo de outro espaço é recusado na criação", async () => {
    espaco(SPACE);
    const alheio = await prisma.projectTemplate.create({
      data: {
        tenantId: TENANT,
        space: "marketing",
        name: `Alheio ${randomUUID()}`,
      },
    });
    templateIds.push(alheio.id);
    await expect(
      projeto({ templateId: alheio.id, tasks: TASKS }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("falha no meio: nem projeto, nem etapas, nem tarefas ficam para trás", async () => {
    espaco(SPACE);
    const name = `Rollback ${randomUUID()}`;
    await expect(
      projeto({
        name,
        // Byte nulo: o Postgres recusa o texto na hora de inserir as tarefas,
        // DEPOIS de o projeto e as etapas terem sido criados na transação.
        tasks: [
          {
            stageCode: "DEVELOPMENT",
            title: "Estouro",
            description: "quebra \u0000 aqui",
            estimatedMinutes: 60,
            requiredForStageCompletion: true,
          },
        ],
      }),
    ).rejects.toBeTruthy();

    const plans = await prisma.projectPlan.findMany({
      where: { name },
      select: { id: true },
    });
    expect(plans).toEqual([]);
    expect(await prisma.task.count({ where: { title: "Estouro" } })).toBe(0);
  });
});
