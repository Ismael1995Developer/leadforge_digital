/**
 * Rotas administrativas do vínculo chamado ↔ projeto, contra Postgres real.
 *
 * Só a SESSÃO é simulada (`@/auth`): `requireAdmin`, validação, service e
 * banco são os de verdade. É o que prova que o navegador não decide cobrança
 * — nem escolhendo projeto de outro espaço, nem mandando `billable` junto.
 *
 * Também cobre o fim da linha do link de aprovação superado: a rota pública
 * e a página respondem "não está mais ativa", nunca 500 e nunca aprovação.
 *
 * Como rodar localmente:
 *   npm run test -- vinculo-projeto/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
// O vínculo aprovado pode liberar o chamado e disparar QUEUE_ENTERED (2C,
// etapa 7, `deliverQueueEnteredEmail`), que importa `sendEmail` de
// `@backend/lib/email/sender` DIRETO (mesmo padrão de `opening-email.ts`). Sem
// este mock, a trava de SMTP barraria o teste de propósito.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import {
  completeProjectPlanStage,
  createProjectPlan,
} from "@backend/lib/planejamentos/repository";
import { listEligibleProjectsForCorrection } from "@backend/lib/tickets/project-link-repository";
import { triageTicket } from "@backend/lib/tickets/repository";
import { POST as aprovacaoPOST } from "@/app/api/chamados/aprovacao/route";
import AprovacaoPage from "@/app/chamados/aprovacao/page";
import { GET as elegiveisGET } from "../projetos-elegiveis/route";
import { POST } from "./route";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const OUTRO_ESPACO = "marketing";
const ADMIN = { id: "vinculo-route-admin", role: "admin" };
const COLABORADOR = { id: "vinculo-route-colab", role: "colaborador" };

const planIds: string[] = [];
const ticketIds: string[] = [];
const taskIds: string[] = [];
let seq = 70_000;

function sessao(user: { id: string; role: string } | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function postVinculo(ticketId: string, body: unknown) {
  return POST(
    new NextRequest(
      `http://localhost/api/painel/tickets/${ticketId}/vinculo-projeto`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    ),
    params(ticketId),
  );
}

function getElegiveis(ticketId: string) {
  return elegiveisGET(
    new NextRequest(
      `http://localhost/api/painel/tickets/${ticketId}/projetos-elegiveis`,
    ),
    params(ticketId),
  );
}

async function novoProjeto(space: string = SPACE) {
  const plan = await createProjectPlan(
    {
      name: `Projeto rota ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
      betaReserveMinutes: 180,
    },
    "MANUAL",
    undefined,
    space as never,
  );
  planIds.push(plan.id);
  return plan;
}

const ORDEM = ["BACKLOG", "PLANNING", "DEVELOPMENT", "QA", "BETA"] as const;

/** Conclui as etapas até `code` (inclusive), no espaço ativo. */
async function avancarAte(planId: string, code: (typeof ORDEM)[number]) {
  for (const c of ORDEM) {
    await completeProjectPlanStage(planId, c);
    if (c === code) return;
  }
}

/** Projeto em BETA em OUTRO espaço — elegível lá, nunca aqui. */
async function projetoEmBetaNoOutroEspaco() {
  const plan = await novoProjeto(OUTRO_ESPACO);
  await prisma.projectPlanStage.updateMany({
    where: {
      projectPlanId: plan.id,
      code: { in: ["BACKLOG", "PLANNING", "DEVELOPMENT", "QA"] },
    },
    data: { status: "DONE", completedAt: new Date() },
  });
  return plan;
}

async function novoChamado(
  opts: { space?: string; referenciaProjeto?: string } = {},
) {
  const space = opts.space ?? SPACE;
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Task de chamado ${randomUUID()}`,
      status: "TODO",
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space,
      number: seq,
      code: `RT-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      ...(opts.referenciaProjeto
        ? ({
            projectReference: opts.referenciaProjeto,
            projectLinkState: "REQUESTED",
            projectLinkRequestedAt: new Date(),
          } as const)
        : {}),
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return ticket;
}

beforeEach(async () => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  sessao(ADMIN);
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, warrantyDefaultDays: 30 },
    update: { warrantyDefaultDays: 30 },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  const p = planIds.splice(0);
  if (t.length) {
    await prisma.ticketApprovalToken.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
  if (p.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
});

describe("GET /projetos-elegiveis", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    const ticket = await novoChamado();
    expect((await getElegiveis(ticket.id)).status).toBe(401);
  });

  it("12. colaborador (não admin): 403", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado();
    expect((await getElegiveis(ticket.id)).status).toBe(403);
  });

  it("11. lista SOMENTE projetos elegíveis deste espaço", async () => {
    const beta = await novoProjeto();
    await avancarAte(beta.id, "QA"); // BETA atual
    const emQa = await novoProjeto();
    await avancarAte(emQa.id, "DEVELOPMENT"); // QA atual
    const garantiaVencida = await novoProjeto();
    await avancarAte(garantiaVencida.id, "BETA");
    await prisma.projectPlanStage.updateMany({
      where: { projectPlanId: garantiaVencida.id, code: "BETA" },
      data: { completedAt: new Date("2026-01-01T00:00:00.000Z") },
    });
    const outroEspaco = await projetoEmBetaNoOutroEspaco();
    // Sanidade: o do outro espaço É elegível lá — senão o teste não prova nada.
    expect(
      (await listEligibleProjectsForCorrection(OUTRO_ESPACO)).map((p) => p.id),
    ).toContain(outroEspaco.id);

    const ticket = await novoChamado({ referenciaProjeto: "Portal" });
    const res = await getElegiveis(ticket.id);
    expect(res.status).toBe(200);
    const ids = ((await res.json()).projects as { id: string }[]).map(
      (p) => p.id,
    );

    expect(ids).toContain(beta.id);
    expect(ids).not.toContain(emQa.id);
    expect(ids).not.toContain(garantiaVencida.id);
    expect(ids).not.toContain(outroEspaco.id);
  });

  it("chamado de outro espaço ou inexistente: 404", async () => {
    const deOutroEspaco = await novoChamado({ space: OUTRO_ESPACO });
    expect((await getElegiveis(deOutroEspaco.id)).status).toBe(404);
    expect((await getElegiveis(`inexistente-${randomUUID()}`)).status).toBe(
      404,
    );
  });
});

describe("POST /vinculo-projeto", () => {
  async function projetoEmBeta() {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    return plan;
  }

  it("sem sessão: 401", async () => {
    sessao(null);
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });
    const res = await postVinculo(ticket.id, {
      decision: "REJECT",
      reason: "Sem relação",
    });
    expect(res.status).toBe(401);
  });

  it("12. colaborador (não admin): 403 e nada gravado", async () => {
    sessao(COLABORADOR);
    const plan = await projetoEmBeta();
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });

    const res = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    expect(res.status).toBe(403);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.projectLinkState).toBe("REQUESTED");
    expect(row.billingKind).toBe("PENDING");
  });

  it("aprova BUG em Beta: gratuidade DERIVADA no backend, com trilha", async () => {
    const plan = await projetoEmBeta();
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });

    const res = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
      reason: "Defeito no fluxo entregue",
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.projectLinkState).toBe("APPROVED");
    expect(body.ticket.billingKind).toBe("NON_BILLABLE_PROJECT");
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.projectLinkDecisionById).toBe(ADMIN.id);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { ticketId: ticket.id, type: "ticket.project_link_decided" },
      }),
    ).toBe(1);
  });

  it.each([
    ["billable", { billable: false }],
    ["billingKind", { billingKind: "NON_BILLABLE_WARRANTY" }],
  ])(
    "RECUSA %s vindo do navegador (400) e não grava nada",
    async (_campo, extra) => {
      const plan = await projetoEmBeta();
      const ticket = await novoChamado({ referenciaProjeto: "Portal" });

      const res = await postVinculo(ticket.id, {
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "IMPROVEMENT",
        ...extra,
      });

      expect(res.status).toBe(400);
      const row = await prisma.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
      });
      expect(row.projectLinkState).toBe("REQUESTED");
      expect(row.billingKind).toBe("PENDING");
    },
  );

  it("rejeitar exige motivo; com motivo, grava a decisão", async () => {
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });
    expect((await postVinculo(ticket.id, { decision: "REJECT" })).status).toBe(
      400,
    );

    const res = await postVinculo(ticket.id, {
      decision: "REJECT",
      reason: "Não é projeto nosso",
    });
    expect(res.status).toBe(200);
    expect((await res.json()).ticket.projectLinkState).toBe("REJECTED");
  });

  it("projectPlanId arbitrário: 404", async () => {
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });
    const res = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: `plano-${randomUUID()}`,
      workKind: "BUG",
    });
    expect(res.status).toBe(404);
  });

  it("13. projeto de OUTRO espaço, mesmo elegível lá: 404", async () => {
    const outro = await projetoEmBetaNoOutroEspaco();
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });

    const res = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: outro.id,
      workKind: "BUG",
    });

    expect(res.status).toBe(404);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.projectPlanId).toBeNull();
  });

  it("13. chamado de OUTRO espaço: 404", async () => {
    const plan = await projetoEmBeta();
    const ticket = await novoChamado({ space: OUTRO_ESPACO });
    const res = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });
    expect(res.status).toBe(404);
  });

  it("chamado inexistente: 404", async () => {
    const res = await postVinculo(`inexistente-${randomUUID()}`, {
      decision: "REJECT",
      reason: "Qualquer motivo",
    });
    expect(res.status).toBe(404);
  });

  it("projeto não elegível (QA): 409", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "DEVELOPMENT");
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });

    const res = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });
    expect(res.status).toBe(409);
  });

  it("garantia expirada: 409", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BETA");
    await prisma.projectPlanStage.updateMany({
      where: { projectPlanId: plan.id, code: "BETA" },
      data: { completedAt: new Date("2026-01-01T00:00:00.000Z") },
    });
    const ticket = await novoChamado({ referenciaProjeto: "Portal" });

    const res = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });
    expect(res.status).toBe(409);
  });
});

describe("replay do link de aprovação superado", () => {
  let limiteOriginal = 0;

  beforeEach(async () => {
    const s = await prisma.pricingSettings.findUniqueOrThrow({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
      select: { ticketOpenExposureLimitCents: true },
    });
    limiteOriginal = s.ticketOpenExposureLimitCents;
    await prisma.billableRate.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
    });
    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 15000,
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      space: SPACE,
    });
    await prisma.pricingSettings.update({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
      data: { ticketOpenExposureLimitCents: 10000 },
    });
  });

  afterEach(async () => {
    await prisma.billableRate.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
    });
    await prisma.pricingSettings.update({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
      data: { ticketOpenExposureLimitCents: limiteOriginal },
    });
  });

  it("link antigo: rota pública responde 409 amigável e a página avisa — nunca aprova", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const ticket = await novoChamado();
    const triagem = await triageTicket(ticket.id, {
      priority: "HIGH",
      estimatedMinutes: 60,
      technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
      billable: true,
    });
    const token = triagem.approvalToken as string;
    expect(token).toBeTruthy();

    const vinculo = await postVinculo(ticket.id, {
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });
    expect(vinculo.status).toBe(200);
    expect((await vinculo.json()).supersededApproval).toMatchObject({
      estimatedAmountCents: 15000,
      supersededTokens: 1,
    });
    expect(
      await prisma.commercialFlowEvent.count({
        where: { ticketId: ticket.id, type: "ticket.approval_superseded" },
      }),
    ).toBe(1);

    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const res = await aprovacaoPOST(
        new NextRequest("http://localhost/api/chamados/aprovacao", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `203.0.113.${10 + tentativa}`,
          },
          body: JSON.stringify({ token, decision: "APPROVED" }),
        }),
      );
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe(
        "Esta solicitação de aprovação não está mais ativa.",
      );
    }

    const html = renderToStaticMarkup(
      await AprovacaoPage({ searchParams: Promise.resolve({ t: token }) }),
    );
    expect(html).toContain("Esta solicitação de aprovação não está mais ativa");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.clientDecisionAt).toBeNull();
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
    expect(row.triageState).toBe("READY");
  });
});
