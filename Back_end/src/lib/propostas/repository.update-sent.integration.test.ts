/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre o hotfix final PR 7 ("unificar side effects do update SENT"):
 * `updateProposal({status:"SENT"})` (o `<select>` de status do painel)
 * agora chama o MESMO `runProposalSentSideEffects` compartilhado por
 * `sendProposal`/`markSentByShareToken`/`sendProposalByEmail` — em vez de
 * duplicar só `createProposalFollowUps`+`logCommercialEvent`, também
 * congela a versão (`freezeSentVersion`) e avança o Deal
 * (`advanceDealOnProposalSent`), com a MESMA garantia de autoria
 * (`becameSent` só quando esta chamada realmente venceu seu próprio
 * compare-and-swap — nunca inferido só por `existing.status != dto.status`).
 *
 * Usa o tenant/space fixos "leadforge"/"marketing" (não um tenant
 * aleatório por teste, como `repository.proposal-sent-advance.integration.test.ts`
 * faz para `advanceDealOnProposalSent` isolado) porque `updateProposal`
 * resolve `tenantId` internamente pela constante `TENANT_ID` do módulo —
 * a pipeline padrão desse tenant/space já existe persistida no Postgres de
 * desenvolvimento (usada por vários outros arquivos de teste desta
 * suíte), então só criamos Deals novos nela, nunca mexendo na definição
 * das etapas em si.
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

import { prisma } from "@backend/lib/prisma";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import { updateProposal, markSentByShareTokenDetailed } from "./repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const proposalIds: string[] = [];
const dealIds: string[] = [];
const clientIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente update-sent ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email: `update-sent-${randomUUID()}@example.com`,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createDealAtStage(
  stageId: string,
  pipelineId: string,
  category: string,
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal teste update-sent ${randomUUID()}`,
      pipelineId,
      stageId,
      stage: category as never,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

async function createTestProposal(params: {
  clientId: string;
  dealId?: string | null;
  isCurrent?: boolean;
  shareToken?: string | null;
}) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      dealId: params.dealId ?? null,
      clientId: params.clientId,
      title: `Proposta teste update-sent ${randomUUID()}`,
      items: [],
      total: 1000,
      status: "DRAFT",
      isCurrent: params.isCurrent ?? true,
      shareToken: params.shareToken === undefined ? null : params.shareToken,
    },
  });
  proposalIds.push(proposal.id);
  return proposal;
}

afterEach(async () => {
  await prisma.proposalVersion.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.task.deleteMany({ where: { proposalId: { in: proposalIds } } });
  await prisma.proposalFollowUp.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ proposalId: { in: proposalIds } }, { dealId: { in: dealIds } }],
    },
  });
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds.splice(0) } } });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
});

describe("updateProposal({status:'SENT'}) — pacote completo de side effects (hotfix final PR 7)", () => {
  it("A. sozinho, sem concorrência: congela versão, cria follow-ups, loga proposal.sent e avança o Deal elegível", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const diagnostico = stages.get("diagnostico")!;
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      diagnostico.id,
      diagnostico.pipelineId,
      diagnostico.category,
    );
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
    });

    const updated = await updateProposal(
      proposal.id,
      { status: "SENT" },
      undefined,
      SPACE,
    );
    expect(updated.status).toBe("SENT");

    // Congelou a versão (freezeSentVersion) — proposta criada via fixture
    // nunca teve nenhuma ProposalVersion antes.
    const version = await prisma.proposalVersion.findFirst({
      where: { proposalId: proposal.id, version: updated.version },
    });
    expect(version).not.toBeNull();
    expect((version!.snapshot as { status?: string }).status).toBe("SENT");

    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.length).toBeGreaterThan(0);

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1);

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(reloadedDeal.stageId).toBe(propostaEnviada.id);
  });

  it("D. Deal em renegociação: SENT via updateProposal AVANÇA pra proposta_enviada e encerra a janela de recuperação (PR 8, item 8-C)", async () => {
    const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
    const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
    const renegociacao = stages.get("renegociacao")!;
    const propostaEnviada = stages.get("proposta_enviada")!;

    const client = await createTestClient();
    const deal = await createDealAtStage(
      renegociacao.id,
      renegociacao.pipelineId,
      renegociacao.category,
    );
    // Janela de recuperação ativa (como se tivesse chegado aqui por
    // expiração automática) — enviar de verdade precisa encerrá-la.
    await prisma.deal.update({
      where: { id: deal.id },
      data: {
        proposalRecoveryDeadline: new Date(
          Date.now() + 3 * 24 * 60 * 60 * 1000,
        ),
      },
    });
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
    });

    const updated = await updateProposal(
      proposal.id,
      { status: "SENT" },
      undefined,
      SPACE,
    );
    expect(updated.status).toBe("SENT");

    const reloadedDeal = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    // PR 8 (item 8-C): renegociação entrou na allowlist de
    // `advanceDealOnProposalSent` — comportamento intencionalmente
    // diferente do que este teste cobria antes do PR 8 (ver
    // `crm/repository.proposal-sent-advance.integration.test.ts` pra
    // cobertura exaustiva da allowlist em si).
    expect(reloadedDeal.stageId).toBe(propostaEnviada.id);
    expect(reloadedDeal.proposalRecoveryDeadline).toBeNull();

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1);
  });

  it("E. Deal em fechado (WON) ou perdido (LOST): SENT via updateProposal nunca move o Deal", async () => {
    for (const slug of ["fechado", "perdido"] as const) {
      const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
      const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
      const stage = stages.get(slug)!;

      const client = await createTestClient();
      const deal = await createDealAtStage(
        stage.id,
        stage.pipelineId,
        stage.category,
      );
      const proposal = await createTestProposal({
        clientId: client.id,
        dealId: deal.id,
      });

      await updateProposal(proposal.id, { status: "SENT" }, undefined, SPACE);

      const reloadedDeal = await prisma.deal.findUniqueOrThrow({
        where: { id: deal.id },
      });
      expect(reloadedDeal.stageId).toBe(stage.id); // intocado
    }
  });
});

describe("updateProposal × markSentByShareTokenDetailed — race determinística (hotfix final PR 7)", () => {
  it("B. markSentByShareTokenDetailed vence a corrida: updateProposal detecta a derrota (compare-and-swap falha) e não roda NENHUM side effect próprio", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    // "Writer" equivalente a um markSentByShareTokenDetailed vencedor —
    // segura um row lock real na Proposal dentro de uma transação aberta e
    // controlada pelo teste, só libera quando mandado.
    let releaseWriter!: () => void;
    const writerCanCommit = new Promise<void>((resolve) => {
      releaseWriter = resolve;
    });
    let writerHasLocked!: () => void;
    const writerLocked = new Promise<void>((resolve) => {
      writerHasLocked = resolve;
    });

    const writerPromise = prisma.$transaction(async (tx) => {
      await tx.proposal.update({
        where: { id: proposal.id },
        data: { status: "SENT" },
      });
      writerHasLocked();
      await writerCanCommit;
    });

    await writerLocked;

    // updateProposal lê `existing.status === "DRAFT"` (MVCC — não vê o
    // UPDATE ainda não commitado do writer), mas seu PRÓPRIO
    // `updateMany({where:{status:"DRAFT"}})` fica preso esperando o row
    // lock do writer.
    const updatePromise = updateProposal(
      proposal.id,
      { status: "SENT" },
      undefined,
      SPACE,
    );
    // Marca a promise como "tratada" desde já (pode rejeitar antes da
    // asserção mais abaixo consumir de fato) — evita um falso positivo de
    // "unhandled rejection" no Node; a asserção real continua na mesma
    // promise mais abaixo.
    updatePromise.catch(() => {});

    await new Promise((r) => setTimeout(r, 50));
    releaseWriter();
    await writerPromise;

    await expect(updatePromise).rejects.toThrow(
      /já foi respondida ou alterada/,
    );

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT"); // do writer, não de updateProposal

    // ZERO efeitos de updateProposal — nem versão, nem follow-up, nem
    // evento (o writer aqui é só um stand-in cru, sem side effects
    // próprios — o que importa é confirmar que updateProposal não
    // adicionou nada em cima).
    const version = await prisma.proposalVersion.findMany({
      where: { proposalId: proposal.id },
    });
    expect(version).toHaveLength(0);
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps).toHaveLength(0);
    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(0);
  });

  it("C. updateProposal-equivalente vence a corrida: markSentByShareTokenDetailed retorna 'current' e não duplica NENHUM side effect (simétrico ao caso B) — Teste A, acima, já prova que o pacote completo roda exatamente 1 vez quando updateProposal vence sem concorrência", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    // "Writer" equivalente a um updateProposal vencedor (mesmo idioma do
    // caso B, na direção oposta) — segura um row lock real na Proposal
    // dentro de uma transação controlada pelo teste.
    let releaseWriter!: () => void;
    const writerCanCommit = new Promise<void>((resolve) => {
      releaseWriter = resolve;
    });
    let writerHasLocked!: () => void;
    const writerLocked = new Promise<void>((resolve) => {
      writerHasLocked = resolve;
    });

    const writerPromise = prisma.$transaction(async (tx) => {
      await tx.proposal.update({
        where: { id: proposal.id },
        data: { status: "SENT" },
      });
      writerHasLocked();
      await writerCanCommit;
    });

    await writerLocked;

    const detailedPromise = markSentByShareTokenDetailed(proposal.shareToken!);

    await new Promise((r) => setTimeout(r, 50));
    releaseWriter();
    await writerPromise;

    const outcome = await detailedPromise;
    expect(outcome.kind).toBe("current");
    if (outcome.kind === "current") {
      expect(outcome.proposal.status).toBe("SENT");
    }

    // markSentByShareTokenDetailed não rodou NENHUM efeito ao perder (já
    // garantido pelo PR #270). Uma chamada SEQUENCIAL (não mais uma
    // corrida — o estado já está settled em SENT) de updateProposal com
    // `{status:"SENT"}` não é um conflito (o compare-and-swap lê
    // `existing.status` FRESCO como "SENT", igual ao que já está gravado,
    // então "casa" trivialmente) — mas `becameSent` continua `false`
    // (`existing.status !== "SENT"` é falso), então nenhum side effect
    // roda de novo. Mesma garantia de autoria do item 2, sem lançar.
    const reaffirmed = await updateProposal(
      proposal.id,
      { status: "SENT" },
      undefined,
      SPACE,
    );
    expect(reaffirmed.status).toBe("SENT");

    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps).toHaveLength(0);
    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(0);
  });
});
