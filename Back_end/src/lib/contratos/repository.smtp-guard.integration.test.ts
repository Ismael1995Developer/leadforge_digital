/**
 * Regressão: o aceite de uma proposta gera o contrato e o ENVIA por e-mail
 * (`acceptOrDeclineProposal` → `sendContract` → `sendEmail`). O teste de lock
 * de contrato (`repository.create-lock`) percorria esse caminho sem mock
 * nenhum — com as credenciais do `.env` no processo, cada aceite de teste
 * tentava mandar o contrato ao cliente fictício pelo SMTP real.
 *
 * Aqui o mesmo aceite roda SEM mock do sender e com credenciais e host "de
 * verdade" no ambiente (falsos, e com um nome que não resolve). O que se prova:
 *   - o aceite se completa e o contrato existe (falha de e-mail nunca derruba
 *     o aceite — regra do fluxo comercial);
 *   - a falha do envio vira evento na trilha, com texto genérico;
 *   - o envio foi barrado no limite de saída SMTP, antes do transporte e sem
 *     socket.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- contratos/repository.smtp-guard
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { takeSmtpGuardAttempts } from "../../../../test/guard-smtp";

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
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import { acceptOrDeclineProposal } from "@backend/lib/propostas/repository";
import type { ProposalItem } from "@backend/lib/propostas/types";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const proposalIds: string[] = [];
const clientIds: string[] = [];

async function propostaEnviada() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste trava SMTP ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
    },
  });
  clientIds.push(client.id);
  const items: ProposalItem[] = [
    {
      kind: "service",
      refId: randomUUID(),
      name: "Serviço de teste (trava SMTP)",
      price: 500,
      billingType: "RECURRING",
    },
  ];
  const shareToken = randomUUID();
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      shareToken,
      title: `Proposta de teste (trava SMTP) ${randomUUID()}`,
      items: items as unknown as Prisma.InputJsonValue,
      total: 500,
      status: "SENT",
      validUntil: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
    },
  });
  proposalIds.push(proposal.id);
  return { proposal, client, shareToken };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  if (vi.isMockFunction(console.error)) vi.mocked(console.error).mockRestore();
  const pIds = proposalIds.splice(0);
  const cIds = clientIds.splice(0);
  const contracts = await prisma.contract.findMany({
    where: { proposalId: { in: pIds } },
    select: { id: true },
  });
  const contractIds = contracts.map((c) => c.id);
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ proposalId: { in: pIds } }, { contractId: { in: contractIds } }],
    },
  });
  await prisma.invoice.deleteMany({
    where: {
      OR: [{ proposalId: { in: pIds } }, { contractId: { in: contractIds } }],
    },
  });
  await prisma.contract.deleteMany({ where: { proposalId: { in: pIds } } });
  await prisma.proposal.deleteMany({ where: { id: { in: pIds } } });
  for (const id of cIds) {
    await prisma.client.delete({ where: { id } }).catch(() => {});
  }
});

describe("aceite de proposta sem mock do sender", () => {
  it("o aceite se completa, o contrato existe, e o envio é barrado no limite de saída — sem socket", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("SMTP_HOST", "smtp.provedor-real.invalid");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "remetente-da-plataforma@smtp.test");
    vi.stubEnv("SMTP_PASS", "nao-e-senha-real");
    const { proposal, shareToken } = await propostaEnviada();

    await acceptOrDeclineProposal(shareToken, "ACCEPT", {
      ip: null,
      userAgent: null,
      paymentMethod: null,
    });

    const final = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(final.status).toBe("ACCEPTED");
    const contratos = await prisma.contract.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(contratos).toHaveLength(1);
    // Não foi enviado — e não finge que foi.
    expect(contratos[0].sentAt).toBeNull();

    const barradas = takeSmtpGuardAttempts();
    expect(barradas.length).toBeGreaterThan(0);
    expect(barradas).toEqual(
      barradas.map(() => ({
        layer: "transport",
        target: "smtp.provedor-real.invalid:465",
      })),
    );

    // A falha fica na trilha, com texto genérico: sem credencial, sem host.
    const falha = await prisma.commercialFlowEvent.findFirst({
      where: { proposalId: proposal.id, type: "contract.send_failed" },
    });
    expect(falha).not.toBeNull();
    const trilha = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id },
    });
    expect(JSON.stringify(trilha)).not.toMatch(
      /nao-e-senha-real|remetente-da-plataforma|provedor-real/,
    );
  });
});
