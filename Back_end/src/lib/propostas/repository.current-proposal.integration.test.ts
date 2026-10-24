/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre PR 6 (Proposal ↔ Deal):
 * - `isCurrent` setado automaticamente só na 1ª Proposal de um Deal
 *   (nunca numa 2ª+ criada depois — decisão aprovada "nunca decide por
 *   criada mais recente"), serializado por advisory lock por Deal;
 * - ACCEPTED/COMPLETED também viram `isCurrent` (consistência do flag);
 * - o fix de `resolveClientId`/`updateProposal` (antes buscava o Deal sem
 *   tenantId/space e sem gate de qualificação — agora usa
 *   `assertProposalQualification`, igual à criação).
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  // O aceite avulso agora envia a cobrança inicial na hora (FIX.12): nenhum
  // teste alcança SMTP real.
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import {
  completeProposalAfterSignature,
  createProposal,
  setProposalAsCurrent,
  updateProposal,
} from "./repository";
import { deriveCanonicalProposal } from "./proposal-selection";

const dealIds: string[] = [];
const clientIds: string[] = [];
const proposalIds: string[] = [];
const serviceIds: string[] = [];

async function createQualifiedClient(tenantId: string, space: string) {
  const client = await prisma.client.create({
    data: {
      tenantId,
      space,
      companyName: `Cliente qualificado ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email: `qualificado-${randomUUID()}@example.com`,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createIncompleteClient(tenantId: string, space: string) {
  const client = await prisma.client.create({
    data: {
      tenantId,
      space,
      companyName: `Cliente incompleto ${randomUUID()}`,
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createTestDeal(
  tenantId: string,
  space: string,
  clientId: string,
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId,
      space,
      title: `Deal teste current ${randomUUID()}`,
      clientId,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

async function createCatalogService(tenantId: string, space: string) {
  const service = await prisma.service.create({
    data: {
      tenantId,
      space,
      name: `Serviço current ${randomUUID()}`,
      type: "ONE_OFF",
      idealPrice: 500,
    },
  });
  serviceIds.push(service.id);
  return service;
}

// `vi.restoreAllMocks()` (abaixo) zera as implementações de vi.fn(): sem
// reaplicar, `getActiveSpaceId` devolvia undefined a partir do 2º teste e o
// evento `deal.proposal_generated` era gravado sem `space` (ruído de log).
beforeEach(async () => {
  const spaces = await import("@backend/lib/spaces/server");
  vi.mocked(spaces.getActiveSpaceId).mockResolvedValue("marketing");
  vi.mocked(spaces.getActiveSpace).mockResolvedValue({
    id: "marketing",
  } as never);
});

afterEach(async () => {
  // Rede de segurança: garante que nenhum mock de outro teste (ex.: os
  // módulos mockados no topo do arquivo) vaze entre testes.
  vi.restoreAllMocks();
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds.splice(0) } } });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
  await prisma.service.deleteMany({
    where: { id: { in: serviceIds.splice(0) } },
  });
});

describe("isCurrent — 1ª Proposal de um Deal vira atual automaticamente", () => {
  it("1. 1ª Proposal do Deal: isCurrent true", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const service = await createCatalogService("leadforge", "marketing");

    const proposal = await createProposal({
      title: "Proposta 1",
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);

    expect(proposal.isCurrent).toBe(true);
  });

  it("2. 2ª Proposal do MESMO Deal (1ª ainda viva): NÃO vira atual sozinha (decisão aprovada — nunca decide por criada mais recente)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const service = await createCatalogService("leadforge", "marketing");

    const first = await createProposal({
      title: "Proposta 1",
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(first.id);
    const second = await createProposal({
      title: "Proposta 2 (alternativa)",
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(second.id);

    expect(second.isCurrent).toBe(false);
    const firstReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(firstReloaded.isCurrent).toBe(true); // continua a atual, intocada
  });

  it("3. Proposal avulsa (sem dealId): não quebra, isCurrent fica false (sem grupo pra disputar)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const service = await createCatalogService("leadforge", "marketing");

    const proposal = await createProposal({
      title: "Proposta avulsa",
      clientId: client.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);

    expect(proposal.isCurrent).toBe(false);
  });

  it("4. 2 criações concorrentes (Promise.all) pro MESMO Deal novo: exatamente 1 vira isCurrent, nunca 0 nem 2", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const service = await createCatalogService("leadforge", "marketing");

    const [a, b] = await Promise.all([
      createProposal({
        title: "Concorrente A",
        dealId: deal.id,
        items: [{ kind: "service", refId: service.id }],
      }),
      createProposal({
        title: "Concorrente B",
        dealId: deal.id,
        items: [{ kind: "service", refId: service.id }],
      }),
    ]);
    proposalIds.push(a.id, b.id);

    const rows = await prisma.proposal.findMany({
      where: { dealId: deal.id },
      select: { isCurrent: true },
    });
    const currentCount = rows.filter((r) => r.isCurrent).length;
    expect(currentCount).toBe(1);
  });
});

describe("ACCEPTED/COMPLETED também viram isCurrent (consistência do flag)", () => {
  it("5. updateProposal pra ACCEPTED: vira isCurrent, desmarca a que estava flagada antes", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const service = await createCatalogService("leadforge", "marketing");

    const current = await createProposal({
      title: "Atual (será substituída)",
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(current.id);
    const toAccept = await createProposal({
      title: "Vai ser aceita",
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(toAccept.id);
    expect(toAccept.isCurrent).toBe(false); // 2ª proposta, não é atual ainda

    const accepted = await updateProposal(
      toAccept.id,
      { status: "ACCEPTED" },
      undefined,
      "marketing",
    );
    expect(accepted.isCurrent).toBe(true);

    const currentReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: current.id },
    });
    expect(currentReloaded.isCurrent).toBe(false); // desmarcada
  });

  it("6. completeProposalAfterSignature (ACCEPTED → COMPLETED): também vira isCurrent, mesmo se outra estava flagada (dado legado)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const legacyFlagged = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Flagada por engano (dado legado)",
        items: [],
        total: 500,
        status: "DRAFT",
        isCurrent: true,
      },
    });
    proposalIds.push(legacyFlagged.id);
    const toComplete = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Vai ser concluída",
        items: [],
        total: 1000,
        status: "ACCEPTED",
        isCurrent: false,
      },
    });
    proposalIds.push(toComplete.id);

    await completeProposalAfterSignature(toComplete.id, "marketing");

    const completedReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: toComplete.id },
    });
    expect(completedReloaded.status).toBe("COMPLETED");
    expect(completedReloaded.isCurrent).toBe(true);

    const legacyReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: legacyFlagged.id },
    });
    expect(legacyReloaded.isCurrent).toBe(false);
  });
});

describe("resolveClientId — fix de escopo/gate ausente em updateProposal (PR 6, decisão 7)", () => {
  it("7. PATCH dealId de OUTRO space: rejeita (antes era aceito silenciosamente, sem escopo)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const avulsa = await createProposal({
      title: "Avulsa a ser re-vinculada",
      clientId: client.id,
      items: [],
    });
    proposalIds.push(avulsa.id);

    const otherSpaceClient = await createQualifiedClient("leadforge", "solar");
    const otherSpaceDeal = await createTestDeal(
      "leadforge",
      "solar",
      otherSpaceClient.id,
    );

    await expect(
      updateProposal(
        avulsa.id,
        { dealId: otherSpaceDeal.id },
        undefined,
        "marketing",
      ),
    ).rejects.toThrow(/não encontrado/);
  });

  it("8. PATCH clientId pra um Client com cadastro incompleto: rejeita (gate de qualificação agora se aplica)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const avulsa = await createProposal({
      title: "Avulsa qualificada",
      clientId: client.id,
      items: [],
    });
    proposalIds.push(avulsa.id);

    const incomplete = await createIncompleteClient("leadforge", "marketing");

    await expect(
      updateProposal(
        avulsa.id,
        { clientId: incomplete.id },
        undefined,
        "marketing",
      ),
    ).rejects.toThrow(/cadastro incompleto/);
  });

  it("9. PATCH que não toca dealId nem clientId: continua funcionando sem revalidar (nenhum comportamento novo)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const proposal = await createProposal({
      title: "Só vai mudar o desconto",
      clientId: client.id,
      items: [],
    });
    proposalIds.push(proposal.id);

    const updated = await updateProposal(
      proposal.id,
      { discount: 10 },
      undefined,
      "marketing",
    );
    expect(updated.discount).toBe(10);
    expect(updated.clientId).toBe(client.id); // clientId preservado, sem revalidação
  });

  it("10. dealId === '' (clear explícito) com clientId válido junto: aceita e atualiza (mesma semântica de antes, agora escopada)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const proposal = await createProposal({
      title: "Vinculada a um Deal",
      dealId: deal.id,
      items: [],
    });
    proposalIds.push(proposal.id);

    const otherClient = await createQualifiedClient("leadforge", "marketing");
    const updated = await updateProposal(
      proposal.id,
      { dealId: "", clientId: otherClient.id },
      undefined,
      "marketing",
    );
    expect(updated.dealId).toBeNull();
    expect(updated.clientId).toBe(otherClient.id);
  });
});

describe("isCurrent — reconciliação ao reatribuir dealId por PATCH (achado do revisor automático, PR #260 — item P2)", () => {
  it("11. reatribuída pra um Deal NOVO onde é a única: zera na origem, promove no destino", async () => {
    const clientA = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", clientA.id);
    const proposal = await createProposal({
      title: "Só do Deal A",
      dealId: dealA.id,
      items: [],
    });
    proposalIds.push(proposal.id);
    expect(proposal.isCurrent).toBe(true); // 1ª (e única) do Deal A

    const clientB = await createQualifiedClient("leadforge", "marketing");
    const dealB = await createTestDeal("leadforge", "marketing", clientB.id);

    const updated = await updateProposal(
      proposal.id,
      { dealId: dealB.id },
      undefined,
      "marketing",
    );
    expect(updated.isCurrent).toBe(true); // sozinha no destino, promovida
    expect(updated.dealId).toBe(dealB.id);
  });

  it("12. reatribuída pra um Deal que JÁ TEM uma atual: NÃO vira atual sozinha, e a do destino não é desmarcada (nunca ambíguo)", async () => {
    const clientA = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", clientA.id);
    const proposal = await createProposal({
      title: "Vinda do Deal A",
      dealId: dealA.id,
      items: [],
    });
    proposalIds.push(proposal.id);

    const clientB = await createQualifiedClient("leadforge", "marketing");
    const dealB = await createTestDeal("leadforge", "marketing", clientB.id);
    const existingCurrentAtB = await createProposal({
      title: "Já atual no Deal B",
      dealId: dealB.id,
      items: [],
    });
    proposalIds.push(existingCurrentAtB.id);
    expect(existingCurrentAtB.isCurrent).toBe(true);

    const updated = await updateProposal(
      proposal.id,
      { dealId: dealB.id },
      undefined,
      "marketing",
    );
    expect(updated.isCurrent).toBe(false); // não promovida — Deal B já tem uma

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: existingCurrentAtB.id },
    });
    expect(reloaded.isCurrent).toBe(true); // intocada — nunca 2 no mesmo Deal
  });

  it("13. limpar o dealId (dealId: '') de uma proposta que era atual: isCurrent vira false (sem grupo pra pertencer)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const proposal = await createProposal({
      title: "Vai virar avulsa",
      dealId: deal.id,
      items: [],
    });
    proposalIds.push(proposal.id);
    expect(proposal.isCurrent).toBe(true);

    const otherClient = await createQualifiedClient("leadforge", "marketing");
    const updated = await updateProposal(
      proposal.id,
      { dealId: "", clientId: otherClient.id },
      undefined,
      "marketing",
    );
    expect(updated.isCurrent).toBe(false);
  });
});

describe("setProposalAsCurrent — ação 'Definir como atual' (PR 6, decisão 9: só resolve ambiguidade real)", () => {
  it("14. resolve ambiguidade REAL (2 não-terminais, nenhuma flagada): marca a escolhida, a outra continua desmarcada", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    // Criadas direto via prisma (não `createProposal`) pra simular o estado
    // genuinamente ambíguo que a derivação reporta: 2 não-terminais, NENHUMA
    // flagada isCurrent — `createProposal` sempre promove a 1ª automaticamente,
    // então não dá pra chegar nesse estado por ele sozinho.
    const a = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Alternativa A",
        items: [],
        total: 1000,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(a.id);
    const b = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Alternativa B",
        items: [],
        total: 1200,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(b.id);

    const chosen = await setProposalAsCurrent(b.id, "marketing");
    expect(chosen.isCurrent).toBe(true);

    const aReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: a.id },
    });
    expect(aReloaded.isCurrent).toBe(false);
  });

  it("14b. SEM ambiguidade (uma já é canônica): rejeita — regra server-side, não confia só na UI (revisão final #260, blocker 2)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const a = await createProposal({
      title: "Já é a atual",
      dealId: deal.id,
      items: [],
    });
    proposalIds.push(a.id);
    const b = await createProposal({
      title: "Alternativa não-atual",
      dealId: deal.id,
      items: [],
    });
    proposalIds.push(b.id);
    expect(a.isCurrent).toBe(true); // 1ª, promovida — sem ambiguidade

    await expect(setProposalAsCurrent(b.id, "marketing")).rejects.toThrow(
      /já possui uma proposta atual/,
    );
    const aReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: a.id },
    });
    expect(aReloaded.isCurrent).toBe(true); // intocada
  });

  it("14c. ACCEPTED canônica não pode ser substituída por POST manual", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const accepted = await createProposal({
      title: "Aceita",
      dealId: deal.id,
      items: [],
    });
    proposalIds.push(accepted.id);
    await updateProposal(
      accepted.id,
      { status: "ACCEPTED" },
      undefined,
      "marketing",
    );
    const alternative = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Alternativa depois do aceite",
        items: [],
        total: 500,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(alternative.id);

    await expect(
      setProposalAsCurrent(alternative.id, "marketing"),
    ).rejects.toThrow(/já possui uma proposta atual/);
  });

  it("14d. múltiplas ACCEPTED legadas + uma DRAFT: escolher a DRAFT rejeita (não resolveria a ambiguidade — só ACCEPTED/COMPLETED são elegíveis nesse caso)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const acceptedA = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "ACCEPTED legada A",
        items: [],
        total: 1000,
        status: "ACCEPTED",
        isCurrent: false,
      },
    });
    proposalIds.push(acceptedA.id);
    const acceptedB = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "ACCEPTED legada B",
        items: [],
        total: 1200,
        status: "COMPLETED",
        isCurrent: false,
      },
    });
    proposalIds.push(acceptedB.id);
    const draft = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "DRAFT irrelevante",
        items: [],
        total: 300,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(draft.id);

    await expect(setProposalAsCurrent(draft.id, "marketing")).rejects.toThrow(
      /não é uma candidata válida/,
    );
  });

  it("14e. múltiplas ACCEPTED/COMPLETED legadas: escolher UMA delas resolve — canonical vira a escolhida, ambiguous some", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    const acceptedA = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "ACCEPTED legada A",
        items: [],
        total: 1000,
        status: "ACCEPTED",
        isCurrent: false,
      },
    });
    proposalIds.push(acceptedA.id);
    const completedB = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "COMPLETED legada B",
        items: [],
        total: 1200,
        status: "COMPLETED",
        isCurrent: false,
      },
    });
    proposalIds.push(completedB.id);

    const chosen = await setProposalAsCurrent(completedB.id, "marketing");
    expect(chosen.isCurrent).toBe(true);

    // Pós-operação (revisão final #261, item 5): o estado real, relido do
    // banco, precisa concordar — ambiguous:false e canonical === escolhida.
    const group = await prisma.proposal.findMany({
      where: { dealId: deal.id, tenantId: "leadforge", space: "marketing" },
      select: { id: true, status: true, isCurrent: true },
    });
    const after = deriveCanonicalProposal(group);
    expect(after.ambiguous).toBe(false);
    expect(after.proposal?.id).toBe(completedB.id);

    const acceptedAReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: acceptedA.id },
    });
    expect(acceptedAReloaded.isCurrent).toBe(false);
  });

  it("15. proposta sem dealId (avulsa): rejeita — nada a desambiguar", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const avulsa = await createProposal({
      title: "Avulsa",
      clientId: client.id,
      items: [],
    });
    proposalIds.push(avulsa.id);

    await expect(setProposalAsCurrent(avulsa.id, "marketing")).rejects.toThrow(
      /não há ambiguidade/,
    );
  });

  it("16. proposta REJECTED dentro de um grupo genuinamente ambíguo: nunca é candidata elegível (revisão final #261, blocker 2)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deal = await createTestDeal("leadforge", "marketing", client.id);
    // Ambiguidade real entre estas duas (nenhuma flagada).
    const a = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Candidata A",
        items: [],
        total: 500,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(a.id);
    const b = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Candidata B",
        items: [],
        total: 600,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(b.id);
    // Terceira proposta do MESMO Deal, mas recusada — nunca elegível, mesmo
    // o grupo estando ambíguo por causa de A/B.
    const rejected = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deal.id,
        title: "Recusada",
        items: [],
        total: 400,
        status: "REJECTED",
        isCurrent: false,
      },
    });
    proposalIds.push(rejected.id);

    await expect(
      setProposalAsCurrent(rejected.id, "marketing"),
    ).rejects.toThrow(/não é uma candidata válida/);
  });

  it("17. proposta inexistente: rejeita", async () => {
    await expect(
      setProposalAsCurrent(`nao-existe-${randomUUID()}`, "marketing"),
    ).rejects.toThrow(/não encontrada/);
  });
});

describe("setProposalAsCurrent — corrida Deal A/Deal B (revisão final #260, item 3)", () => {
  it("18. Proposal reatribuída CONCORRENTEMENTE (A→B) entre a leitura inicial e o lock: nunca decide sob o lock do grupo errado, nunca limpa flags do Deal A", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", client.id);
    const dealB = await createTestDeal("leadforge", "marketing", client.id);

    // Proposal lida inicialmente como pertencente ao Deal A, junto de uma
    // irmã (estado ambíguo em A — irrelevante pro resultado, só prova que
    // o Deal A nunca é tocado).
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Proposal que vai migrar de Deal no meio do caminho",
        items: [],
        total: 1000,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(proposal.id);
    const siblingInA = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Irmã que fica no Deal A",
        items: [],
        total: 800,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(siblingInA.id);

    // Deal B já tem 2 candidatas ambíguas (nenhuma flagada) — a proposta
    // que está migrando pra lá vira uma 3ª candidata.
    const qB1 = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealB.id,
        title: "Candidata 1 do Deal B",
        items: [],
        total: 500,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(qB1.id);
    const qB2 = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealB.id,
        title: "Candidata 2 do Deal B",
        items: [],
        total: 600,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(qB2.id);

    // Simula a corrida de forma determinística (sem sleep): assim que a
    // leitura INICIAL (sem lock, dentro de `getProposal`) resolve, outra
    // requisição reatribui a proposta pro Deal B — antes de
    // `setProposalAsCurrent` conseguir adquirir qualquer lock.
    // Monkey-patch manual (nunca `vi.spyOn`/`mockRestore` — restaurar um
    // model delegate do Prisma via bookkeeping do vitest se mostrou frágil
    // entre testes deste arquivo): guarda a função original, troca por uma
    // versão que só na 1ª chamada dispara o efeito colateral e delega pro
    // original, restaura no `finally` com uma atribuição direta.
    const originalFindFirst = prisma.proposal.findFirst.bind(prisma.proposal);
    let callCount = 0;
    (prisma.proposal as unknown as { findFirst: unknown }).findFirst = async (
      args: unknown,
    ) => {
      callCount += 1;
      const result = await originalFindFirst(args as never);
      if (callCount === 1) {
        // Só a 1ª chamada (a leitura inicial de `setProposalAsCurrent`, sem
        // lock) dispara o efeito colateral — a `tx.proposal.findFirst` sob
        // lock usa um client de transação separado (nunca este patch), e a
        // releitura final também precisa ver o estado real.
        await prisma.proposal.update({
          where: { id: proposal.id },
          data: { dealId: dealB.id },
        });
      }
      return result;
    };

    try {
      const chosen = await setProposalAsCurrent(proposal.id, "marketing");
      expect(chosen.dealId).toBe(dealB.id);
      expect(chosen.isCurrent).toBe(true);
    } finally {
      (prisma.proposal as unknown as { findFirst: unknown }).findFirst =
        originalFindFirst;
    }

    // Deal A NUNCA foi tocado — nem a irmã que ficou lá teve seu flag mexido
    // (ela já era `false`, mas o ponto é que nenhuma escrita aconteceu no
    // grupo de A sob o lock errado).
    const siblingReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: siblingInA.id },
    });
    expect(siblingReloaded.isCurrent).toBe(false);
    expect(siblingReloaded.dealId).toBe(dealA.id);

    // Deal B: só a proposta migrada virou atual; as 2 que já estavam lá continuam false.
    const qB1Reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: qB1.id },
    });
    const qB2Reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: qB2.id },
    });
    expect(qB1Reloaded.isCurrent).toBe(false);
    expect(qB2Reloaded.isCurrent).toBe(false);
  });
});

describe("updateProposal(dealIdChanging) participa do MESMO lock de proposal-current (revisão final #261, blocker 1)", () => {
  it("19. setProposalAsCurrent (Deal A) concorrente com updateProposal movendo a MESMA Proposal A→B (Promise.all real, sem sleep): nunca corrompe nenhum dos dois grupos, seja qual for a ordem", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", client.id);
    const dealB = await createTestDeal("leadforge", "marketing", client.id);

    // Deal A: ambíguo (a Proposal em teste + uma irmã, nenhuma flagada).
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Proposal em disputa",
        items: [],
        total: 1000,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(proposal.id);
    const siblingA = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Fica no Deal A",
        items: [],
        total: 700,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(siblingA.id);
    // Deal B: também ambíguo (2 candidatas já lá).
    const qB1 = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealB.id,
        title: "Candidata 1 do Deal B",
        items: [],
        total: 500,
        status: "DRAFT",
        isCurrent: false,
      },
    });
    proposalIds.push(qB1.id);
    const qB2 = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealB.id,
        title: "Candidata 2 do Deal B",
        items: [],
        total: 600,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(qB2.id);

    // Corrida REAL (Promise.all contra Postgres, sem mock/sleep) — nenhuma
    // das duas chamadas sabe da outra. Qualquer uma pode "vencer" a ordem
    // real de agendamento; o teste verifica invariantes que precisam valer
    // nos DOIS casos, nunca uma ordem específica.
    const [setCurrentResult, updateResult] = await Promise.allSettled([
      setProposalAsCurrent(proposal.id, "marketing"),
      updateProposal(proposal.id, { dealId: dealB.id }, undefined, "marketing"),
    ]);

    // Ambas as chamadas precisam terminar (nunca travar/deadlock).
    expect(["fulfilled", "rejected"]).toContain(setCurrentResult.status);
    expect(["fulfilled", "rejected"]).toContain(updateResult.status);

    // updateProposal SEMPRE efetiva a mudança de dealId (não há regra de
    // negócio que a impeça) — a proposta acaba em B, nunca "presa" em A.
    const finalProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(finalProposal.dealId).toBe(dealB.id);

    // Invariante 1: o Deal A NUNCA fica com uma proposta current incorreta —
    // a irmã que ficou em A nunca é marcada current por essa disputa.
    const siblingAReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: siblingA.id },
    });
    expect(siblingAReloaded.isCurrent).toBe(false);
    expect(siblingAReloaded.dealId).toBe(dealA.id);

    // Invariante 2: o estado FINAL do Deal B é sempre internamente
    // consistente — se `proposal` está `isCurrent: true`, a derivação
    // sobre o grupo real de B tem que concordar (nunca "isCurrent: true"
    // sem ninguém reconciliar as outras — o bug que o lock compartilhado
    // existe pra evitar).
    const dealBGroup = await prisma.proposal.findMany({
      where: { dealId: dealB.id, tenantId: "leadforge", space: "marketing" },
      select: { id: true, status: true, isCurrent: true },
    });
    const currentInB = dealBGroup.filter((p) => p.isCurrent);
    expect(currentInB.length).toBeLessThanOrEqual(1); // nunca 2 current no mesmo Deal
    if (finalProposal.isCurrent) {
      expect(currentInB.map((p) => p.id)).toEqual([proposal.id]);
    }
  });

  it("20. duas reatribuições OPOSTAS concorrentes (A→B e B→A) não deadlockam — ordem determinística dos locks", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", client.id);
    const dealB = await createTestDeal("leadforge", "marketing", client.id);
    const p1 = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "P1 (A→B)",
        items: [],
        total: 500,
        status: "DRAFT",
        isCurrent: true,
      },
    });
    proposalIds.push(p1.id);
    const p2 = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealB.id,
        title: "P2 (B→A)",
        items: [],
        total: 600,
        status: "DRAFT",
        isCurrent: true,
      },
    });
    proposalIds.push(p2.id);

    // Se as duas transações adquirissem os locks em ordens diferentes, isso
    // deadlockaria (Postgres detectaria e uma das duas falharia com erro de
    // deadlock, ou pior, travaria). Com ordem determinística (dealIdsToLock),
    // as duas sempre disputam as MESMAS 2 chaves na MESMA ordem — nunca
    // deadlock, só espera serializada.
    await expect(
      Promise.all([
        updateProposal(p1.id, { dealId: dealB.id }, undefined, "marketing"),
        updateProposal(p2.id, { dealId: dealA.id }, undefined, "marketing"),
      ]),
    ).resolves.toBeDefined();

    const p1Reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: p1.id },
    });
    const p2Reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: p2.id },
    });
    expect(p1Reloaded.dealId).toBe(dealB.id);
    expect(p2Reloaded.dealId).toBe(dealA.id);
  });
});

describe("hotfix final — janelas restantes de concorrência de dealId", () => {
  it("21. duas reatribuições simultâneas da MESMA Proposal (A→B e A→C): uma vence, a outra falha por concorrência — nunca escreve sob a origem obsoleta", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", client.id);
    const dealB = await createTestDeal("leadforge", "marketing", client.id);
    const dealC = await createTestDeal("leadforge", "marketing", client.id);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Disputada entre B e C",
        items: [],
        total: 1000,
        status: "DRAFT",
        isCurrent: true,
      },
    });
    proposalIds.push(proposal.id);

    const [toB, toC] = await Promise.allSettled([
      updateProposal(proposal.id, { dealId: dealB.id }, undefined, "marketing"),
      updateProposal(proposal.id, { dealId: dealC.id }, undefined, "marketing"),
    ]);

    // Exatamente uma vence; a outra falha explicitamente por concorrência
    // (nunca as duas aplicam, nunca as duas falham).
    const outcomes = [toB, toC];
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toMatch(
      /alterada por outra requisição/,
    );

    const finalProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    // A Proposal foi pra EXATAMENTE um dos dois destinos, nunca ficou em A.
    expect([dealB.id, dealC.id]).toContain(finalProposal.dealId);

    // O Deal que NÃO recebeu a Proposal continua com zero propostas — a
    // tentativa que falhou nunca chegou a escrever nada nele.
    const loserDealId = finalProposal.dealId === dealB.id ? dealC.id : dealB.id;
    const loserGroup = await prisma.proposal.findMany({
      where: { dealId: loserDealId, tenantId: "leadforge", space: "marketing" },
    });
    expect(loserGroup).toHaveLength(0);

    // O Deal vencedor tem a Proposal, e ela é a canônica (única lá).
    const winnerGroup = await prisma.proposal.findMany({
      where: {
        dealId: finalProposal.dealId!,
        tenantId: "leadforge",
        space: "marketing",
      },
      select: { id: true, status: true, isCurrent: true },
    });
    expect(winnerGroup).toHaveLength(1);
    expect(deriveCanonicalProposal(winnerGroup).proposal?.id).toBe(proposal.id);
  });

  it("22. ACCEPTED concorrente com reatribuição A→B: isCurrent nunca é aplicado ao Deal errado, canonical do Deal final permanece correto", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", client.id);
    const dealB = await createTestDeal("leadforge", "marketing", client.id);
    const siblingInA = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Fica em A",
        items: [],
        total: 300,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(siblingInA.id);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Vai ser aceita e reatribuída",
        items: [],
        total: 1000,
        status: "DRAFT",
        isCurrent: true,
      },
    });
    proposalIds.push(proposal.id);

    // Simula, de forma determinística (sem sleep/mock em `tx`): assim que
    // `promoteCanonicalProposalCurrent` faz sua leitura INICIAL (fora de
    // qualquer lock, via `prisma.proposal.findFirst` de nível superior),
    // outra requisição reatribui a Proposal pra B — antes de qualquer lock
    // ser adquirido.
    const originalFindFirst = prisma.proposal.findFirst.bind(prisma.proposal);
    (prisma.proposal as unknown as { findFirst: unknown }).findFirst =
      async (args: { select?: { dealId?: boolean } }) => {
        const result = await originalFindFirst(args as never);
        if (args?.select?.dealId === true) {
          // Só a leitura "inicial" de `promoteCanonicalProposalCurrent`
          // (select minimalista, `{ dealId: true }`) dispara o efeito
          // colateral — nunca a leitura via `getProposal` (que usa `include`).
          await prisma.proposal.update({
            where: { id: proposal.id },
            data: { dealId: dealB.id },
          });
        }
        return result;
      };

    try {
      // O aceite em si (status ACCEPTED) é uma escrita de status pura —
      // não toca `dealId` — então o DTO devolvido reflete o commit da
      // proposta ANTES da reatribuição concorrente injetada abaixo (que só
      // dispara dentro de `promoteCanonicalProposalCurrent`, chamado
      // depois). A verdade pós-corrida é sempre a releitura do banco, não
      // o DTO devolvido por esta chamada.
      const accepted = await updateProposal(
        proposal.id,
        { status: "ACCEPTED" },
        undefined,
        "marketing",
      );
      expect(accepted.status).toBe("ACCEPTED");
    } finally {
      (prisma.proposal as unknown as { findFirst: unknown }).findFirst =
        originalFindFirst;
    }

    const proposalReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalReloaded.dealId).toBe(dealB.id);
    expect(proposalReloaded.isCurrent).toBe(true);

    // Deal A nunca é corrompido — a irmã que ficou lá nunca vira current.
    const siblingReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: siblingInA.id },
    });
    expect(siblingReloaded.isCurrent).toBe(false);
    expect(siblingReloaded.dealId).toBe(dealA.id);

    // O estado FINAL de B é internamente consistente.
    const dealBGroup = await prisma.proposal.findMany({
      where: { dealId: dealB.id, tenantId: "leadforge", space: "marketing" },
      select: { id: true, status: true, isCurrent: true },
    });
    expect(deriveCanonicalProposal(dealBGroup).proposal?.id).toBe(proposal.id);
  });

  it("23. COMPLETED concorrente com reatribuição A→B: mesmo requisito de 22", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const dealA = await createTestDeal("leadforge", "marketing", client.id);
    const dealB = await createTestDeal("leadforge", "marketing", client.id);
    const siblingInA = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Fica em A",
        items: [],
        total: 300,
        status: "SENT",
        isCurrent: false,
      },
    });
    proposalIds.push(siblingInA.id);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: dealA.id,
        title: "Vai ser concluída e reatribuída",
        items: [],
        total: 1000,
        status: "ACCEPTED",
        isCurrent: true,
      },
    });
    proposalIds.push(proposal.id);

    const originalFindFirst = prisma.proposal.findFirst.bind(prisma.proposal);
    (prisma.proposal as unknown as { findFirst: unknown }).findFirst =
      async (args: { select?: { dealId?: boolean } }) => {
        const result = await originalFindFirst(args as never);
        if (args?.select?.dealId === true) {
          await prisma.proposal.update({
            where: { id: proposal.id },
            data: { dealId: dealB.id },
          });
        }
        return result;
      };

    try {
      await completeProposalAfterSignature(proposal.id, "marketing");
    } finally {
      (prisma.proposal as unknown as { findFirst: unknown }).findFirst =
        originalFindFirst;
    }

    const proposalReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalReloaded.dealId).toBe(dealB.id);
    expect(proposalReloaded.status).toBe("COMPLETED");
    expect(proposalReloaded.isCurrent).toBe(true);

    const siblingReloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: siblingInA.id },
    });
    expect(siblingReloaded.isCurrent).toBe(false);

    const dealBGroup = await prisma.proposal.findMany({
      where: { dealId: dealB.id, tenantId: "leadforge", space: "marketing" },
      select: { id: true, status: true, isCurrent: true },
    });
    expect(deriveCanonicalProposal(dealBGroup).proposal?.id).toBe(proposal.id);
  });

  it("24. dealId muda em TODAS as tentativas (retry exaure): promoção desiste sem corromper nenhum grupo (nunca aplica isCurrent sob um lock que não é mais do grupo certo)", async () => {
    const client = await createQualifiedClient("leadforge", "marketing");
    const deals = await Promise.all(
      Array.from({ length: 4 }, () =>
        createTestDeal("leadforge", "marketing", client.id),
      ),
    );
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        dealId: deals[0].id,
        title: "Persegue e nunca alcança",
        items: [],
        total: 1000,
        status: "ACCEPTED",
        isCurrent: true,
      },
    });
    proposalIds.push(proposal.id);

    // A cada leitura "inicial" de `promoteCanonicalProposalCurrent`
    // (incluindo as de retry), reatribui a Proposal pro PRÓXIMO Deal da
    // lista — o alvo nunca para de se mover, esgotando as tentativas.
    let moveIndex = 1;
    const originalFindFirst = prisma.proposal.findFirst.bind(prisma.proposal);
    (prisma.proposal as unknown as { findFirst: unknown }).findFirst =
      async (args: { select?: { dealId?: boolean } }) => {
        const result = await originalFindFirst(args as never);
        if (args?.select?.dealId === true && moveIndex < deals.length) {
          await prisma.proposal.update({
            where: { id: proposal.id },
            data: { dealId: deals[moveIndex].id },
          });
          moveIndex += 1;
        }
        return result;
      };

    try {
      // Proposal já nasce ACCEPTED — aciona `promoteCanonicalProposalCurrent`
      // via completeProposalAfterSignature (ACCEPTED → COMPLETED).
      await completeProposalAfterSignature(proposal.id, "marketing");
    } finally {
      (prisma.proposal as unknown as { findFirst: unknown }).findFirst =
        originalFindFirst;
    }

    // A Proposal sempre termina em ALGUM Deal, com status avançado
    // normalmente (o bookkeeping de `isCurrent` é secundário e nunca
    // impede a transição principal) — mas nenhum grupo fica corrompido:
    // cada Deal, olhado isoladamente, continua internamente consistente.
    const finalProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(finalProposal.status).toBe("COMPLETED");

    for (const deal of deals) {
      const group = await prisma.proposal.findMany({
        where: {
          dealId: deal.id,
          tenantId: "leadforge",
          space: "marketing",
        },
        select: { id: true, status: true, isCurrent: true },
      });
      const currentCount = group.filter((p) => p.isCurrent).length;
      expect(currentCount).toBeLessThanOrEqual(1); // nunca 2+ current no mesmo Deal
    }
  });
});
