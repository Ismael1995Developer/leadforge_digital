/**
 * Feature-062 — cadastro complementar contra o Postgres de teste.
 * O e-mail é um notifier injetado: este arquivo não chama SMTP.
 */

import { createHash, randomUUID } from "node:crypto";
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
import {
  completeProposalRegistration,
  getRegistrationView,
  issueProposalRegistration,
} from "./registration";

const proposalIds: string[] = [];
const invoiceIds: string[] = [];
const clientIds: string[] = [];
const silent = async () => {};

function validCpf(seed: number): string {
  const digits = String(100000000 + (Math.abs(seed) % 899999999))
    .slice(0, 9)
    .split("")
    .map(Number);
  const dv = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += digits[i] * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  digits.push(dv(9));
  digits.push(dv(10));
  const cpf = digits.join("");
  return /^(\d)\1{10}$/.test(cpf) ? validCpf(seed + 1) : cpf;
}

async function createLeadProposal(space: string) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: "leadforge",
      space,
      clientId: null,
      shareToken: randomUUID(),
      title: `Lead ${randomUUID()}`,
      items: [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Avulso",
          price: 100,
          billingType: "ONE_TIME",
        },
      ],
      total: 100,
      status: "ACCEPTED",
    },
  });
  proposalIds.push(proposal.id);
  return proposal;
}

async function pay(proposalId: string, space: string) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: "leadforge",
      space,
      proposalId,
      description: "Cobrança do teste",
      amount: 100,
      dueDate: new Date(),
      status: "PAID",
      type: "RECEIVABLE",
    },
  });
  invoiceIds.push(invoice.id);
}

function payload(cpf: string) {
  return {
    personType: "PF" as const,
    companyName: "Maria Lead",
    cpfCnpj: cpf,
    email: `maria-${randomUUID()}@example.com`,
    whatsapp: "51999998888",
    zipCode: "90000000",
    streetName: "Rua A",
    streetNumber: "10",
    neighborhood: "Centro",
    city: "Porto Alegre",
    state: "RS",
    acceptedTerms: true as const,
  };
}

afterEach(async () => {
  await prisma.invoice.deleteMany({
    where: { id: { in: invoiceIds.splice(0) } },
  });
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
});

describe("cadastro complementar da proposta de lead", () => {
  it("guarda só o hash e não converte com pagamento pendente ou link vencido", async () => {
    const proposal = await createLeadProposal("marketing");
    const issued = await issueProposalRegistration({
      proposalId: proposal.id,
      tenantId: "leadforge",
      space: "marketing",
      notify: silent,
    });
    expect(issued.kind).toBe("skipped");

    await pay(proposal.id, "marketing");
    const open = await issueProposalRegistration({
      proposalId: proposal.id,
      tenantId: "leadforge",
      space: "marketing",
      notify: silent,
    });
    expect(open.kind).toBe("issued");
    if (open.kind !== "issued") return;
    const token = open.url.split("/").pop() ?? "";
    const row = await prisma.proposalRegistration.findUniqueOrThrow({
      where: { proposalId: proposal.id },
    });
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toBe(
      createHash("sha256").update(token).digest("hex"),
    );

    const view = await getRegistrationView(token);
    expect(view.state).toBe("form");
    expect(JSON.stringify(view)).not.toMatch(/cpf/i);

    await prisma.proposalRegistration.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await expect(
      completeProposalRegistration(token, payload(validCpf(123456789))),
    ).rejects.toThrow(/expirou/);
    const still = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(still.clientId).toBeNull();
  });

  it("converte uma vez, no espaço da proposta, e recusa documento de outro cliente", async () => {
    const proposal = await createLeadProposal("solar");
    await pay(proposal.id, "solar");
    const open = await issueProposalRegistration({
      proposalId: proposal.id,
      tenantId: "leadforge",
      space: "solar",
      notify: silent,
    });
    expect(open.kind).toBe("issued");
    if (open.kind !== "issued") return;
    const token = open.url.split("/").pop() ?? "";
    const cpf = validCpf(Date.now() % 100000000);

    const other = await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space: "solar",
        companyName: "Outro",
        personType: "PF",
        cpfCnpj: cpf,
      },
    });
    clientIds.push(other.id);
    await expect(
      completeProposalRegistration(token, payload(cpf)),
    ).rejects.toThrow(/outro cliente/);
    const blocked = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(blocked.clientId).toBeNull();

    await prisma.client.delete({ where: { id: other.id } });
    clientIds.pop();
    const fresh = validCpf((Date.now() + 17) % 100000000);
    const body = payload(fresh);
    await completeProposalRegistration(token, body);
    await completeProposalRegistration(token, body);
    const linked = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
      include: { client: true },
    });
    expect(linked.client?.space).toBe("solar");
    expect(linked.client?.tenantId).toBe("leadforge");
    clientIds.push(linked.clientId!);
    const twins = await prisma.client.count({
      where: { email: body.email, space: "solar", tenantId: "leadforge" },
    });
    expect(twins).toBe(1);
  });
});
