/**
 * Teste de INTEGRAÇÃO (Postgres `_test`, ver `vitest.setup.ts`) do prazo de
 * validade da proposta: "Válida até" é inclusivo no fuso da empresa
 * (`CompanyInfo.timezone`, aqui controlado pelo mock de `getBusinessHours`),
 * e o aceite/recusa pública nunca grava depois que o último dia terminou —
 * nem pela rota, nem com o status ainda SENT/VIEWED, nem na corrida com a
 * rotina de expiração.
 *
 * Relógio fixo (`vi.setSystemTime`, só `Date`) para o "último dia" não
 * depender da hora em que a suíte roda.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ProposalStatus } from "@prisma/client";

const companyTz = vi.hoisted(() => ({ value: "America/Sao_Paulo" }));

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
vi.mock("@backend/lib/empresa/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/empresa/repository")>();
  return {
    ...actual,
    getBusinessHours: vi.fn(async () => ({
      businessDays: [1, 2, 3, 4, 5],
      businessStart: "08:00",
      businessEnd: "18:00",
      timezone: companyTz.value,
    })),
  };
});

import { prisma } from "@backend/lib/prisma";
import {
  acceptOrDeclineProposal,
  getProposalByShareToken,
  markExpiredIfPastDue,
  updateProposal,
  PROPOSAL_EXPIRED_MESSAGE,
} from "./repository";
import { runExpirationSweep } from "@backend/lib/comercial/expiracao";
import { POST as respondRoute } from "@/app/api/public/propostas/[token]/responder/route";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

// "Válida até 30/09/2026", gravado como o formulário grava.
const VALID_UNTIL = new Date("2026-09-30");
const LAST_DAY_LATE = new Date("2026-10-01T02:59:00.000Z"); // 30/09 23:59 BRT
const NEXT_DAY_START = new Date("2026-10-01T03:00:01.000Z"); // 01/10 00:00:01 BRT

const AUDIT = { ip: null, userAgent: null, paymentMethod: "pix" };

const proposalIds: string[] = [];
const clientIds: string[] = [];

async function createProposal(params: {
  status: ProposalStatus;
  validUntil: Date | null;
}) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente validade ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email: `validade-${randomUUID()}@example.com`,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      shareToken: randomUUID(),
      title: `Proposta validade ${randomUUID()}`,
      items: [],
      total: 1000,
      status: params.status,
      validUntil: params.validUntil,
    },
  });
  proposalIds.push(proposal.id);
  return proposal;
}

async function statusOf(id: string) {
  const row = await prisma.proposal.findUniqueOrThrow({
    where: { id },
    select: { status: true, acceptedAt: true },
  });
  return row;
}

async function startedMarkers(proposalId: string) {
  return prisma.commercialFlowEvent.count({
    where: { proposalId, type: "proposal.expiration_processing_started" },
  });
}

beforeEach(() => {
  companyTz.value = "America/Sao_Paulo";
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(async () => {
  vi.useRealTimers();
  const pIds = proposalIds.splice(0);
  await prisma.proposalFollowUp.deleteMany({
    where: { proposalId: { in: pIds } },
  });
  await prisma.task.deleteMany({ where: { proposalId: { in: pIds } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { proposalId: { in: pIds } },
  });
  await prisma.proposal.deleteMany({ where: { id: { in: pIds } } });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
  vi.clearAllMocks();
});

describe("prazo de validade — último dia inclusivo no fuso da empresa", () => {
  it("sem validade: nunca expira, nem pela página pública nem pela rotina", async () => {
    vi.setSystemTime(new Date("2099-01-01T12:00:00Z"));
    const p = await createProposal({ status: "SENT", validUntil: null });

    const dto = await getProposalByShareToken(p.shareToken!);
    expect((await markExpiredIfPastDue(dto!)).status).toBe("SENT");
    await runExpirationSweep();
    expect((await statusOf(p.id)).status).toBe("SENT");
  });

  it("validade futura: continua SENT", async () => {
    vi.setSystemTime(new Date("2026-09-20T12:00:00Z"));
    const p = await createProposal({ status: "SENT", validUntil: VALID_UNTIL });

    await runExpirationSweep();
    expect((await statusOf(p.id)).status).toBe("SENT");
  });

  it("último dia às 23:59 locais: ainda válida e pode ser respondida", async () => {
    vi.setSystemTime(LAST_DAY_LATE);
    const p = await createProposal({
      status: "VIEWED",
      validUntil: VALID_UNTIL,
    });

    const dto = await getProposalByShareToken(p.shareToken!);
    expect((await markExpiredIfPastDue(dto!)).status).toBe("VIEWED");
    await runExpirationSweep();
    expect((await statusOf(p.id)).status).toBe("VIEWED");

    const declined = await acceptOrDeclineProposal(
      p.shareToken!,
      "DECLINE",
      AUDIT,
    );
    expect(declined.status).toBe("REJECTED");
  });

  it("depois do fim do último dia local: página pública e rotina marcam EXPIRED", async () => {
    vi.setSystemTime(NEXT_DAY_START);
    const viaPage = await createProposal({
      status: "SENT",
      validUntil: VALID_UNTIL,
    });
    const viaCron = await createProposal({
      status: "VIEWED",
      validUntil: VALID_UNTIL,
    });

    const dto = await getProposalByShareToken(viaPage.shareToken!);
    expect((await markExpiredIfPastDue(dto!)).status).toBe("EXPIRED");

    await runExpirationSweep();
    expect((await statusOf(viaCron.id)).status).toBe("EXPIRED");
  });

  it("usa o fuso da empresa, não o UTC do servidor", async () => {
    // 30/09 22h em São Paulo = 01/10 01h UTC = 01/10 10h em Tóquio.
    vi.setSystemTime(new Date("2026-10-01T01:00:00Z"));
    const p = await createProposal({ status: "SENT", validUntil: VALID_UNTIL });
    const dto = await getProposalByShareToken(p.shareToken!);

    companyTz.value = "America/Sao_Paulo";
    expect((await markExpiredIfPastDue(dto!)).status).toBe("SENT");

    companyTz.value = "Asia/Tokyo";
    expect((await markExpiredIfPastDue(dto!)).status).toBe("EXPIRED");
  });
});

describe("aceite de proposta vencida — bloqueado no backend", () => {
  it("status ainda SENT, prazo terminado: aceite lança, nada é gravado como aceito", async () => {
    vi.setSystemTime(NEXT_DAY_START);
    const p = await createProposal({ status: "SENT", validUntil: VALID_UNTIL });

    await expect(
      acceptOrDeclineProposal(p.shareToken!, "ACCEPT", AUDIT),
    ).rejects.toThrow(PROPOSAL_EXPIRED_MESSAGE);

    const after = await statusOf(p.id);
    expect(after.status).toBe("EXPIRED");
    expect(after.acceptedAt).toBeNull();
  });

  it("chamada direta à rota pública também é bloqueada (400 com mensagem clara)", async () => {
    vi.setSystemTime(NEXT_DAY_START);
    const p = await createProposal({
      status: "VIEWED",
      validUntil: VALID_UNTIL,
    });

    const req = new NextRequest(
      `http://localhost/api/public/propostas/${p.shareToken}/responder`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "ACCEPT", paymentMethod: "pix" }),
      },
    );
    const res = await respondRoute(req, {
      params: Promise.resolve({ token: p.shareToken! }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(PROPOSAL_EXPIRED_MESSAGE);
    expect((await statusOf(p.id)).status).toBe("EXPIRED");
  });

  it("claim condicional exige validade: prazo que termina entre a checagem e a gravação não grava a resposta", async () => {
    vi.setSystemTime(NEXT_DAY_START);
    const p = await createProposal({ status: "SENT", validUntil: VALID_UNTIL });

    // Mesmo claim usado por acceptOrDeclineProposal, chamado como se a
    // checagem anterior já tivesse passado.
    await expect(
      updateProposal(
        p.id,
        { status: "REJECTED" },
        undefined,
        SPACE,
        undefined,
        "America/Sao_Paulo",
      ),
    ).rejects.toThrow();
    expect((await statusOf(p.id)).status).toBe("SENT");
  });

  it("corrida resposta × rotina de expiração: termina EXPIRED, nunca respondida, marcador 1x", async () => {
    vi.setSystemTime(NEXT_DAY_START);
    const p = await createProposal({ status: "SENT", validUntil: VALID_UNTIL });

    const results = await Promise.allSettled([
      acceptOrDeclineProposal(p.shareToken!, "DECLINE", AUDIT),
      runExpirationSweep(),
      runExpirationSweep(),
    ]);

    expect(results[0].status).toBe("rejected");
    expect((await statusOf(p.id)).status).toBe("EXPIRED");
    expect(await startedMarkers(p.id)).toBe(1);
  });
});

describe("resposta pública concorrente — a 2ª nunca regrava a 1ª", () => {
  // Janela da corrida accept × accept (contratos/repository.create-lock, teste
  // 8): as duas chamadas passaram pela checagem de `acceptOrDeclineProposal`
  // com SENT, mas a 1ª commitou antes de a 2ª reler a proposta dentro de
  // `updateProposal`.
  it("ACCEPTED relido no claim: rejeita e preserva a trilha do 1º aceite", async () => {
    vi.setSystemTime(LAST_DAY_LATE);
    const p = await createProposal({
      status: "ACCEPTED",
      validUntil: VALID_UNTIL,
    });
    const firstAcceptedAt = new Date("2026-10-01T02:00:00.000Z");
    await prisma.proposal.update({
      where: { id: p.id },
      data: {
        acceptedAt: firstAcceptedAt,
        acceptedIp: "203.0.113.1",
        acceptedUserAgent: "primeiro-aceite",
        paymentMethod: "pix",
      },
    });

    await expect(
      updateProposal(
        p.id,
        { status: "ACCEPTED" },
        undefined,
        SPACE,
        {
          acceptedAt: new Date(),
          acceptedIp: "198.51.100.2",
          acceptedUserAgent: "segundo-aceite",
          acceptedVersion: 1,
          paymentMethod: "boleto",
        },
        "America/Sao_Paulo",
      ),
    ).rejects.toThrow();

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: p.id },
      select: {
        status: true,
        acceptedAt: true,
        acceptedIp: true,
        acceptedUserAgent: true,
        paymentMethod: true,
      },
    });
    expect(after).toEqual({
      status: "ACCEPTED",
      acceptedAt: firstAcceptedAt,
      acceptedIp: "203.0.113.1",
      acceptedUserAgent: "primeiro-aceite",
      paymentMethod: "pix",
    });
  });

  it("ACCEPTED relido no claim: a recusa concorrente não desfaz o aceite", async () => {
    vi.setSystemTime(LAST_DAY_LATE);
    const p = await createProposal({
      status: "ACCEPTED",
      validUntil: VALID_UNTIL,
    });

    await expect(
      updateProposal(
        p.id,
        { status: "REJECTED" },
        undefined,
        SPACE,
        undefined,
        "America/Sao_Paulo",
      ),
    ).rejects.toThrow();
    expect((await statusOf(p.id)).status).toBe("ACCEPTED");
    expect(
      await prisma.commercialFlowEvent.count({
        where: { proposalId: p.id, type: "proposal.rejected" },
      }),
    ).toBe(0);
  });

  it("REJECTED relido no claim: a 2ª recusa também rejeita", async () => {
    vi.setSystemTime(LAST_DAY_LATE);
    const p = await createProposal({
      status: "REJECTED",
      validUntil: VALID_UNTIL,
    });

    await expect(
      updateProposal(
        p.id,
        { status: "REJECTED" },
        undefined,
        SPACE,
        undefined,
        "America/Sao_Paulo",
      ),
    ).rejects.toThrow();
    expect((await statusOf(p.id)).status).toBe("REJECTED");
  });
});

describe("somente propostas aguardando resposta podem vencer", () => {
  it.each<ProposalStatus>([
    "ACCEPTED",
    "REJECTED",
    "CANCELLED",
    "DRAFT",
    "COMPLETED",
  ])("%s com validade vencida não vira EXPIRED", async (status) => {
    vi.setSystemTime(NEXT_DAY_START);
    const p = await createProposal({ status, validUntil: VALID_UNTIL });

    const dto = await getProposalByShareToken(p.shareToken!);
    expect((await markExpiredIfPastDue(dto!)).status).toBe(status);
    await runExpirationSweep();

    expect((await statusOf(p.id)).status).toBe(status);
    expect(await startedMarkers(p.id)).toBe(0);
  });
});

describe("rotina de expiração — idempotente", () => {
  it("duas execuções seguidas e duas concorrentes: 1 transição, 1 marcador", async () => {
    vi.setSystemTime(NEXT_DAY_START);
    const p = await createProposal({ status: "SENT", validUntil: VALID_UNTIL });

    await runExpirationSweep();
    await runExpirationSweep();
    await Promise.all([runExpirationSweep(), runExpirationSweep()]);

    expect((await statusOf(p.id)).status).toBe("EXPIRED");
    expect(await startedMarkers(p.id)).toBe(1);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { proposalId: p.id, type: "proposal.expired" },
      }),
    ).toBe(1);
  });
});
