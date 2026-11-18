/**
 * Teste de INTEGRAÇÃO contra o Postgres real — mesma exceção documentada
 * nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre os filtros de `getBoard` (aba Funil do CRM): busca por nome do
 * negócio/empresa, responsável, origem, temperatura, tags e próxima ação —
 * sozinhos, combinados, limpos (sem filtro = volta ao total), estado vazio
 * (nenhuma correspondência) e isolamento por pipeline/space/tenant. Não
 * cobre drag-and-drop nem contadores da UI (`CRMBoard.tsx`) — esses lêem
 * `board.columns` direto, então corretude aqui já garante os dois.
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
vi.mock("@backend/lib/tenant/context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tenant/context")>();
  return { ...actual, getCurrentTenantId: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import * as spacesServer from "@backend/lib/spaces/server";
import type { SpaceId } from "@backend/lib/spaces/config";
import { createDeal, getBoard } from "./repository";
import { createPipeline } from "./pipelines/repository";
import type { DealDTO } from "./types";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const OUTRO_TENANT = `outro-${randomUUID().slice(0, 8)}`;

vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);

const dealIds: string[] = [];
const clientIds: string[] = [];
const pipelineIds: string[] = [];
const userIds: string[] = [];

async function createTestPipeline(space = SPACE) {
  // isDefault: false — não mexe no pipeline padrão compartilhado por outros
  // arquivos de teste rodando em paralelo (mesmo motivo de
  // repository.lost-manual/won-guard.integration.test.ts).
  const pipeline = await createPipeline(TENANT_ID, space, {
    name: `Pipeline de teste (board-filters) ${randomUUID()}`,
    isDefault: false,
  });
  pipelineIds.push(pipeline.id);
  const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
  return { pipeline, newLead: stages.get("novo_lead")! };
}

async function seedClient(companyName: string, space = SPACE) {
  const client = await prisma.client.create({
    data: { tenantId: TENANT_ID, space, companyName, status: "LEAD" },
  });
  clientIds.push(client.id);
  return client;
}

async function seedUser() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Vendedor Teste",
      role: "admin",
    },
  });
  userIds.push(user.id);
  return user;
}

async function seedDeal(
  pipelineId: string,
  stageId: string,
  overrides: Partial<{
    title: string;
    clientId: string;
    assigneeId: string;
    temperature: "COLD" | "WARM" | "HOT";
    tagNames: string[];
    source: string;
    nextAction: string;
    nextActionAt: string;
    space: SpaceId;
  }> = {},
): Promise<DealDTO> {
  const space = overrides.space ?? SPACE;
  const deal = await createDeal(
    {
      title: overrides.title ?? `Negócio ${randomUUID()}`,
      pipelineId,
      stageId,
      clientId: overrides.clientId,
      assigneeId: overrides.assigneeId,
      temperature: overrides.temperature,
      tagNames: overrides.tagNames,
      source: overrides.source,
      nextAction: overrides.nextAction,
      nextActionAt: overrides.nextActionAt,
    },
    undefined,
    space,
  );
  dealIds.push(deal.id);
  return deal;
}

/** IDs de negócios presentes em QUALQUER coluna do board devolvido. */
function idsInBoard(board: Awaited<ReturnType<typeof getBoard>>): string[] {
  return Object.values(board.columns).flatMap((deals) =>
    deals.map((d) => d.id),
  );
}

afterEach(async () => {
  const ids = dealIds.splice(0);
  if (ids.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { dealId: { in: ids } },
    });
    await prisma.deal.deleteMany({ where: { id: { in: ids } } });
  }
  const cIds = clientIds.splice(0);
  if (cIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: cIds } } });
  }
  const pIds = pipelineIds.splice(0);
  if (pIds.length) {
    await prisma.pipeline.deleteMany({ where: { id: { in: pIds } } });
  }
  const uIds = userIds.splice(0);
  if (uIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: uIds } } });
  }
});

describe("getBoard — busca por nome/empresa (q)", () => {
  it("casa pelo TÍTULO do negócio", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      title: "Reforma da fachada — Padaria Sol Nascente",
    });
    await seedDeal(pipeline.id, newLead.id, { title: "Outro negócio" });

    const board = await getBoard(pipeline.id, { q: "fachada" });
    expect(idsInBoard(board)).toEqual([alvo.id]);
  });

  it("casa pelo NOME DA EMPRESA (Client.companyName vinculado) — o achado desta auditoria", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const client = await seedClient("Padaria Sol Nascente Ltda");
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      title: "Negócio sem nada a ver com a busca",
      clientId: client.id,
    });
    await seedDeal(pipeline.id, newLead.id, { title: "Outro negócio" });

    const board = await getBoard(pipeline.id, { q: "sol nascente" });
    expect(idsInBoard(board)).toEqual([alvo.id]);
  });

  it("busca é case-insensitive e por substring", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      title: "Consultoria ESTRATÉGICA Completa",
    });
    const board = await getBoard(pipeline.id, { q: "estratégica" });
    expect(idsInBoard(board)).toContain(alvo.id);
  });
});

describe("getBoard — responsável, origem, temperatura, tags (isolados)", () => {
  it("filtra por assigneeId", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const vendedor = await seedUser();
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      assigneeId: vendedor.id,
    });
    await seedDeal(pipeline.id, newLead.id, {});

    const board = await getBoard(pipeline.id, { assigneeId: vendedor.id });
    expect(idsInBoard(board)).toEqual([alvo.id]);
  });

  it("filtra por origem (source) — igualdade exata", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      source: "Indicação",
    });
    await seedDeal(pipeline.id, newLead.id, { source: "Site" });

    const board = await getBoard(pipeline.id, { source: "Indicação" });
    expect(idsInBoard(board)).toEqual([alvo.id]);
  });

  it("filtra por temperatura", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      temperature: "HOT",
    });
    await seedDeal(pipeline.id, newLead.id, { temperature: "COLD" });

    const board = await getBoard(pipeline.id, { temperature: "HOT" });
    expect(idsInBoard(board)).toEqual([alvo.id]);
  });

  it("filtra por tag", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      tagNames: ["VIP", "Recorrente"],
    });
    await seedDeal(pipeline.id, newLead.id, { tagNames: ["Recorrente"] });

    const board = await getBoard(pipeline.id, { tag: "VIP" });
    expect(idsInBoard(board)).toEqual([alvo.id]);
  });
});

describe("getBoard — próxima ação (OVERDUE/NONE, mesmo critério do card do Kanban)", () => {
  it("OVERDUE: nextActionAt no passado e negócio ainda aberto", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const ontem = new Date(Date.now() - 24 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const amanha = new Date(Date.now() + 24 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const atrasado = await seedDeal(pipeline.id, newLead.id, {
      nextAction: "Ligar",
      nextActionAt: ontem,
    });
    await seedDeal(pipeline.id, newLead.id, {
      nextAction: "Enviar proposta",
      nextActionAt: amanha,
    });
    await seedDeal(pipeline.id, newLead.id, {}); // sem próxima ação nenhuma

    const board = await getBoard(pipeline.id, { nextAction: "OVERDUE" });
    expect(idsInBoard(board)).toEqual([atrasado.id]);
  });

  it("OVERDUE nunca inclui negócio já fechado (WON/LOST) — mesma regra do card", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const ontem = new Date(Date.now() - 24 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const atrasadoAberto = await seedDeal(pipeline.id, newLead.id, {
      nextActionAt: ontem,
    });
    // Move outro pra uma etapa terminal (LOST) via update direto — o que
    // importa aqui é só o `stage` gravado, não o fluxo de perda em si.
    const fechado = await seedDeal(pipeline.id, newLead.id, {
      nextActionAt: ontem,
    });
    await prisma.deal.update({
      where: { id: fechado.id },
      data: { stage: "LOST" },
    });

    const board = await getBoard(pipeline.id, { nextAction: "OVERDUE" });
    const ids = idsInBoard(board);
    expect(ids).toContain(atrasadoAberto.id);
    expect(ids).not.toContain(fechado.id);
  });

  it("NONE: só negócios sem nextActionAt definido", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const semAcao = await seedDeal(pipeline.id, newLead.id, {});
    const amanha = new Date(Date.now() + 24 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    await seedDeal(pipeline.id, newLead.id, { nextActionAt: amanha });

    const board = await getBoard(pipeline.id, { nextAction: "NONE" });
    expect(idsInBoard(board)).toEqual([semAcao.id]);
  });
});

describe("getBoard — combinação de filtros (AND, nunca OR)", () => {
  it("temperatura + tag + responsável juntos: só o negócio que bate com TODOS", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const vendedor = await seedUser();
    const alvo = await seedDeal(pipeline.id, newLead.id, {
      temperature: "HOT",
      tagNames: ["VIP"],
      assigneeId: vendedor.id,
    });
    // Bate em 2 dos 3 critérios, não nos 3 — nunca deve aparecer.
    await seedDeal(pipeline.id, newLead.id, {
      temperature: "HOT",
      tagNames: ["VIP"],
    });
    await seedDeal(pipeline.id, newLead.id, {
      temperature: "COLD",
      tagNames: ["VIP"],
      assigneeId: vendedor.id,
    });

    const board = await getBoard(pipeline.id, {
      temperature: "HOT",
      tag: "VIP",
      assigneeId: vendedor.id,
    });
    expect(idsInBoard(board)).toEqual([alvo.id]);
  });
});

describe("getBoard — limpeza de filtros", () => {
  it("chamar sem filtros depois de uma chamada filtrada devolve o total de novo", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const a = await seedDeal(pipeline.id, newLead.id, { temperature: "HOT" });
    const b = await seedDeal(pipeline.id, newLead.id, { temperature: "COLD" });

    const filtrado = await getBoard(pipeline.id, { temperature: "HOT" });
    expect(idsInBoard(filtrado)).toEqual([a.id]);

    const limpo = await getBoard(pipeline.id, {});
    const idsLimpos = idsInBoard(limpo);
    expect(idsLimpos).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(idsLimpos).toHaveLength(2);
  });
});

describe("getBoard — estado vazio", () => {
  it("filtro que não bate em nada devolve TODAS as colunas vazias, sem erro", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    await seedDeal(pipeline.id, newLead.id, { source: "Site" });

    const board = await getBoard(pipeline.id, {
      source: "origem-que-nao-existe-em-lugar-nenhum",
    });
    expect(idsInBoard(board)).toEqual([]);
    // As colunas continuam presentes (uma por etapa), só vazias — a UI
    // renderiza o funil normalmente, cada coluna mostrando 0.
    for (const stage of pipeline.stages) {
      expect(board.columns[stage.id]).toEqual([]);
    }
  });
});

describe("getBoard — isolamento (pipeline, space, tenant)", () => {
  it("negócio de OUTRO pipeline nunca aparece, mesmo batendo no filtro", async () => {
    const { pipeline: p1, newLead: lead1 } = await createTestPipeline();
    const { pipeline: p2, newLead: lead2 } = await createTestPipeline();
    const doP1 = await seedDeal(p1.id, lead1.id, { source: "Indicação" });
    await seedDeal(p2.id, lead2.id, { source: "Indicação" });

    const board = await getBoard(p1.id, { source: "Indicação" });
    expect(idsInBoard(board)).toEqual([doP1.id]);
  });

  it("negócio de outro SPACE nunca aparece", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const { pipeline: pipelineSolar, newLead: leadSolar } =
      await createTestPipeline("solar");
    const doMarketing = await seedDeal(pipeline.id, newLead.id, {
      source: "Indicação",
    });
    await seedDeal(pipelineSolar.id, leadSolar.id, {
      source: "Indicação",
      space: "solar",
    });

    vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValueOnce(SPACE);
    const board = await getBoard(pipeline.id, { source: "Indicação" });
    expect(idsInBoard(board)).toEqual([doMarketing.id]);
  });

  it("negócio de outro TENANT nunca aparece, mesmo com o mesmo pipelineId por coincidência", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const doTenant = await seedDeal(pipeline.id, newLead.id, {
      source: "Indicação",
    });

    // Um Deal de outro tenant, escrito direto (fora do fluxo normal, só pra
    // provar isolamento) — mesmo pipelineId por coincidência de dado de
    // teste nunca deveria bastar pra aparecer.
    const alheio = await prisma.deal.create({
      data: {
        tenantId: OUTRO_TENANT,
        space: SPACE,
        title: "Negócio de outro tenant",
        pipelineId: pipeline.id,
        stageId: newLead.id,
        stage: "NEW_LEAD",
        source: "Indicação",
        position: 0,
      },
    });
    try {
      const board = await getBoard(pipeline.id, { source: "Indicação" });
      const ids = idsInBoard(board);
      expect(ids).toContain(doTenant.id);
      expect(ids).not.toContain(alheio.id);
    } finally {
      await prisma.deal.delete({ where: { id: alheio.id } });
    }
  });
});

describe("getBoard — Ganho/Perdido só com os mais recentes (Feature-045.5)", () => {
  it("coluna fechada traz o fim da coluna e o total inteiro; aberta vem inteira", async () => {
    const { pipeline, newLead } = await createTestPipeline();
    const won = pipeline.stages.find((s) => s.category === "WON")!;
    const aberto = await seedDeal(pipeline.id, newLead.id);
    const fechados: DealDTO[] = [];
    for (let i = 0; i < 3; i++) {
      const d = await seedDeal(pipeline.id, newLead.id);
      await prisma.deal.update({
        where: { id: d.id },
        data: {
          stageId: won.id,
          stage: "WON",
          position: i,
          estimatedValue: 100,
        },
      });
      fechados.push(d);
    }

    const board = await getBoard(pipeline.id, {}, { closedLimit: 2 });
    // O fechado entra no fim da coluna: os 2 mais recentes são as posições 1 e 2.
    expect(board.columns[won.id].map((d) => d.id)).toEqual([
      fechados[1].id,
      fechados[2].id,
    ]);
    expect(board.totals?.[won.id]).toEqual({ count: 3, value: 300 });
    expect(board.columns[newLead.id].map((d) => d.id)).toEqual([aberto.id]);
    expect(board.totals?.[newLead.id]).toBeUndefined();

    // Sem limite pedido: padrão (50) traz a coluna toda neste caso.
    const padrao = await getBoard(pipeline.id);
    expect(padrao.columns[won.id]).toHaveLength(3);
    // Limite inválido cai no padrão em vez de quebrar a consulta.
    const invalido = await getBoard(pipeline.id, {}, { closedLimit: NaN });
    expect(invalido.columns[won.id]).toHaveLength(3);
  });
});
