/**
 * Portal público de chamados — seleção de projeto (MyFamily), contra
 * Postgres real.
 *
 * O que este arquivo trava: o portal só mostra projeto que o admin liberou E
 * que está em Beta ou garantia válida, sem vazar nada interno; escolher um
 * projeto gera APENAS pedido de vínculo (REQUESTED), sem gratuidade; id
 * interno ou referência de outro espaço não geram vínculo nenhum.
 *
 * Como rodar localmente:
 *   npm run test -- tickets/portal-projects.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tenant/context")>();
  return {
    ...actual,
    getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
  };
});
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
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
import {
  completeProjectPlanStage,
  createProjectPlan,
} from "@backend/lib/planejamentos/repository";
import { getProjectOperationalSummary } from "@backend/lib/planejamentos/operational-summary";
import { createTicket, triageTicket } from "./repository";
import { listTicketPortalProjects } from "./portal-projects";
import { publicTicketSchema, type PublicTicketInput } from "./validation";
import { GET as portalProjectsGET } from "@/app/api/chamados/projetos/route";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";

const planIds: string[] = [];
const ticketIds: string[] = [];
const taskIds: string[] = [];

function espacoAtivo(space: SpaceId) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(space);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(space));
}

async function projeto(space: SpaceId = SPACE) {
  espacoAtivo(space);
  const plan = await createProjectPlan(
    {
      name: `Portal ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-12-01T00:00:00.000Z"),
      planningMinutes: 120,
    },
    "MANUAL",
    undefined,
    space,
  );
  planIds.push(plan.id);
  return plan;
}

const ORDEM = ["BACKLOG", "PLANNING", "DEVELOPMENT", "QA", "BETA"] as const;

async function avancarAte(
  planId: string,
  code: (typeof ORDEM)[number],
  space: SpaceId = SPACE,
) {
  espacoAtivo(space);
  for (const c of ORDEM) {
    await completeProjectPlanStage(planId, c);
    if (c === code) break;
  }
  espacoAtivo(SPACE);
}

/** Liberação como o admin faz: visível + referência opaca. */
async function liberar(planId: string) {
  const ref = `ref-${randomUUID()}`;
  await prisma.projectPlan.update({
    where: { id: planId },
    data: { ticketPortalVisible: true, ticketPortalRef: ref },
  });
  return ref;
}

async function projetoEmBetaLiberado(space: SpaceId = SPACE) {
  const plan = await projeto(space);
  await avancarAte(plan.id, "QA", space);
  const ref = await liberar(plan.id);
  return { plan, ref };
}

async function abrir(overrides: Partial<PublicTicketInput> = {}) {
  const input = publicTicketSchema.parse({
    space: SPACE,
    type: "suporte",
    subject: `Chamado portal ${randomUUID()}`,
    requesterName: "Solicitante",
    requesterEmail: `portal-${randomUUID()}@example.test`,
    priority: "MEDIUM",
    consent: true,
    ...overrides,
  });
  const { ticket } = await createTicket(input);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  return ticket;
}

beforeEach(async () => {
  espacoAtivo(SPACE);
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, warrantyDefaultDays: 30 },
    update: { warrantyDefaultDays: 30 },
  });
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
  const p = planIds.splice(0);
  if (p.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
});

describe("projetos exibidos no portal", () => {
  async function refsDoPortal(space: string = SPACE) {
    return (await listTicketPortalProjects({ tenantId: TENANT_ID, space })).map(
      (p) => p.ref,
    );
  }

  it("projeto em Beta liberado aparece como BETA", async () => {
    const { plan, ref } = await projetoEmBetaLiberado();
    const lista = await listTicketPortalProjects({
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(lista.find((p) => p.ref === ref)).toEqual({
      ref,
      name: plan.name,
      phase: "BETA",
      warrantyEndsAt: null,
    });
  });

  it("garantia ativa aparece com a data final; vencida não aparece", async () => {
    const ativa = await projeto();
    await avancarAte(ativa.id, "BETA");
    const refAtiva = await liberar(ativa.id);

    const vencida = await projeto();
    await avancarAte(vencida.id, "BETA");
    await prisma.projectPlanStage.updateMany({
      where: { projectPlanId: vencida.id, code: "BETA" },
      data: { completedAt: new Date("2026-01-01T12:00:00.000Z") },
    });
    const refVencida = await liberar(vencida.id);

    const lista = await listTicketPortalProjects({
      tenantId: TENANT_ID,
      space: SPACE,
    });
    const item = lista.find((p) => p.ref === refAtiva);
    expect(item?.phase).toBe("WARRANTY");
    expect(item?.warrantyEndsAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(lista.map((p) => p.ref)).not.toContain(refVencida);
  });

  it("projeto NÃO liberado não aparece, mesmo em Beta", async () => {
    const plan = await projeto();
    await avancarAte(plan.id, "QA");
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { ticketPortalRef: `ref-${randomUUID()}` },
    });
    const lista = await listTicketPortalProjects({
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(lista.map((p) => p.name)).not.toContain(plan.name);
  });

  it("projeto liberado fora de Beta/garantia (QA) não aparece", async () => {
    const plan = await projeto();
    await avancarAte(plan.id, "DEVELOPMENT"); // QA atual
    const ref = await liberar(plan.id);
    expect(await refsDoPortal()).not.toContain(ref);
  });

  it("isolamento: projeto liberado de outro espaço ou tenant não aparece", async () => {
    const { ref: refMarketing } = await projetoEmBetaLiberado("marketing");
    const outroTenant = await prisma.projectPlan.create({
      data: {
        tenantId: "tenant-isolado-portal",
        space: SPACE,
        origin: "MANUAL",
        name: `Portal ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
        ticketPortalVisible: true,
        ticketPortalRef: `ref-${randomUUID()}`,
        stages: {
          create: [
            {
              tenantId: "tenant-isolado-portal",
              space: SPACE,
              code: "BETA",
              label: "Beta",
              position: 4,
              status: "IN_PROGRESS",
            },
          ],
        },
      },
      select: { id: true, ticketPortalRef: true },
    });
    planIds.push(outroTenant.id);

    const refs = await refsDoPortal();
    expect(refs).not.toContain(refMarketing);
    expect(refs).not.toContain(outroTenant.ticketPortalRef);
  });

  it("rota pública devolve SÓ referência, nome, fase e fim da garantia", async () => {
    const { ref } = await projetoEmBetaLiberado();
    const res = await portalProjectsGET(
      new NextRequest(`http://localhost/api/chamados/projetos?space=${SPACE}`, {
        headers: { "x-forwarded-for": "198.51.100.40" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { projects } = await res.json();
    const item = projects.find((p: { ref: string }) => p.ref === ref);
    expect(Object.keys(item).sort()).toEqual(
      ["name", "phase", "ref", "warrantyEndsAt"].sort(),
    );
    const bruto = JSON.stringify(projects);
    for (const proibido of [
      "tenantId",
      'id"',
      "estimatedMinutes",
      "trackedSeconds",
      "tickets",
      "tasks",
      "assignee",
    ]) {
      expect(bruto).not.toContain(proibido);
    }
  });

  it("rota pública: espaço sem seleção de projeto responde 404", async () => {
    const res = await portalProjectsGET(
      new NextRequest(
        "http://localhost/api/chamados/projetos?space=marketing",
        {
          headers: { "x-forwarded-for": "198.51.100.41" },
        },
      ),
    );
    expect(res.status).toBe(404);
  });
});

describe("abertura do chamado com projeto selecionado", () => {
  it("referência válida vira SÓ pedido: REQUESTED, sem vínculo aprovado nem gratuidade", async () => {
    const { plan, ref } = await projetoEmBetaLiberado();

    const ticket = await abrir({ projectRef: ref });

    expect(ticket.projectLinkState).toBe("REQUESTED");
    expect(ticket.projectLinkRequestedAt).not.toBeNull();
    expect(ticket.requestedProjectPlanId).toBe(plan.id);
    expect(ticket.projectReference).toBe(plan.name);
    // Nada decidido pelo público.
    expect(ticket.projectPlanId).toBeNull();
    expect(ticket.workKind).toBeNull();
    expect(ticket.billingKind).toBe("PENDING");
    expect(ticket.billable).toBeNull();
    // Pedido não é chamado do projeto (nem consome reserva).
    const resumo = await getProjectOperationalSummary({
      projectPlanId: plan.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(resumo?.tickets.total).toBe(0);
  });

  it("pedido de projeto continua travando a triagem até a decisão do vínculo", async () => {
    const { ref } = await projetoEmBetaLiberado();
    const ticket = await abrir({ projectRef: ref });
    await expect(
      triageTicket(ticket.id, {
        priority: "HIGH",
        estimatedMinutes: 60,
        technicalAnalysis: "Análise técnica suficientemente longa.",
        billable: false,
      }),
    ).rejects.toThrow(/vínculo com o projeto/);
  });

  it("'Não sei' (sem referência) abre normalmente e NÃO trava a triagem", async () => {
    const ticket = await abrir();
    expect(ticket.projectLinkState).toBe("NONE");
    expect(ticket.requestedProjectPlanId).toBeNull();

    const r = await triageTicket(ticket.id, {
      priority: "HIGH",
      estimatedMinutes: 60,
      technicalAnalysis: "Análise técnica suficientemente longa.",
      billable: false,
    });
    expect(r.ticket.triageState).toBe("READY");
  });

  it("id interno do projeto no lugar da referência não gera vínculo", async () => {
    const { plan } = await projetoEmBetaLiberado();
    const ticket = await abrir({ projectRef: plan.id });
    expect(ticket.projectLinkState).toBe("NONE");
    expect(ticket.requestedProjectPlanId).toBeNull();
    expect(ticket.projectPlanId).toBeNull();
  });

  it("projectPlanId e cobrança enviados pelo navegador são descartados", async () => {
    const { plan } = await projetoEmBetaLiberado();
    const ticket = await abrir({
      ...({
        projectPlanId: plan.id,
        workKind: "BUG",
        billingKind: "NON_BILLABLE_PROJECT",
        projectLinkState: "APPROVED",
      } as unknown as Partial<PublicTicketInput>),
    });
    expect(ticket.projectPlanId).toBeNull();
    expect(ticket.projectLinkState).toBe("NONE");
    expect(ticket.workKind).toBeNull();
    expect(ticket.billingKind).toBe("PENDING");
  });

  it("referência de projeto oculto, fora do Beta ou de outro espaço não gera pedido", async () => {
    const oculto = await projeto();
    await avancarAte(oculto.id, "QA");
    const refOculto = `ref-${randomUUID()}`;
    await prisma.projectPlan.update({
      where: { id: oculto.id },
      data: { ticketPortalRef: refOculto },
    });
    const { ref: refMarketing } = await projetoEmBetaLiberado("marketing");

    for (const projectRef of [refOculto, refMarketing, `ref-${randomUUID()}`]) {
      const ticket = await abrir({ projectRef });
      expect(ticket.projectLinkState).toBe("NONE");
      expect(ticket.requestedProjectPlanId).toBeNull();
    }
  });

  it("abre sem endereço", async () => {
    const ticket = await abrir();
    expect(ticket.cep).toBeNull();
    expect(ticket.address).toBeNull();
    expect(ticket.city).toBeNull();
  });
});
