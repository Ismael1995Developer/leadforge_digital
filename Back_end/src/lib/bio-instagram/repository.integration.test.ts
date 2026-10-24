/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre `unlockAndGenerate` (o caller real de `registerLead`, privada) — a
 * migração pra `findOrCreateClientIdentity` (Etapa 3 — PR 1, ajuste #3):
 * primeiro lead cria Client, segundo lead com a mesma identidade reutiliza
 * (nunca duplica), e o retorno continua no mesmo formato de sempre.
 *
 * `bio-ai/client` é mockado — a geração de bio em si não é o que está sendo
 * testado aqui, e não deve depender de configuração de IA/rede.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- bio-instagram/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mesmo problema documentado em clientes/repository.test.ts — algum import
// transitivo (crm/pipelines) puxa next-auth. Não usado por estes testes.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/bio-ai/client", () => ({
  configured: () => true,
  generateBios: vi.fn().mockResolvedValue({
    variants: [{ label: "Profissional", text: "Bio de teste." }],
    emojiSuggestions: ["✨"],
    ctaSuggestion: "Chama no direct!",
  }),
}));

import { prisma } from "@backend/lib/prisma";
import { unlockAndGenerate } from "./repository";
import type { DesbloquearInput } from "./types";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdClientIds: string[] = [];
const createdVisitorIds: string[] = [];
const createdPaymentIds: string[] = [];

afterEach(async () => {
  const visitorIds = createdVisitorIds.splice(0);
  if (visitorIds.length) {
    await prisma.bioGeneration.deleteMany({
      where: { visitorToken: { in: visitorIds } },
    });
  }
  const paymentIds = createdPaymentIds.splice(0);
  if (paymentIds.length) {
    await prisma.bioCreditGrant.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  }
  await prisma.bioVisitor.deleteMany({ where: { id: { in: visitorIds } } });
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.deal.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

async function createApprovedPayment(): Promise<{ id: string; token: string }> {
  const token = randomUUID();
  const payment = await prisma.payment.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      provider: "mercadopago",
      status: "approved",
      amount: 4.9,
      reference: token,
    },
  });
  createdPaymentIds.push(payment.id);

  const visitor = await prisma.bioVisitor.create({
    data: { tenantId: TENANT_ID, space: SPACE, token },
  });
  createdVisitorIds.push(visitor.id);

  return { id: payment.id, token };
}

function desbloquearInput(
  overrides: Partial<DesbloquearInput> & {
    visitorToken: string;
    paymentId: string;
  },
): DesbloquearInput {
  return {
    activity: "consultoria de marketing",
    goal: "vender_mais",
    style: "profissional",
    consent: true,
    ...overrides,
  };
}

describe("unlockAndGenerate — registerLead migrado pra findOrCreateClientIdentity", () => {
  it("1. primeiro lead com consentimento cria um Client e vincula ao BioVisitor", async () => {
    const { id: paymentId, token } = await createApprovedPayment();
    const email = `bio-${randomUUID()}@example.com`;

    const result = await unlockAndGenerate(
      desbloquearInput({
        visitorToken: token,
        paymentId,
        contactName: "Lead Bio",
        contactEmail: email,
      }),
    );

    expect(result.token).toBeTruthy();

    const visitor = await prisma.bioVisitor.findUnique({ where: { token } });
    expect(visitor?.clientId).not.toBeNull();
    if (visitor?.clientId) createdClientIds.push(visitor.clientId);

    const client = await prisma.client.findUnique({
      where: { id: visitor!.clientId! },
    });
    expect(client?.email).toBe(email);
    expect(client?.tenantId).toBe(TENANT_ID);
    expect(client?.space).toBe(SPACE);
  });

  it("2. segundo lead com o MESMO e-mail reutiliza o Client — nunca duplica", async () => {
    const email = `bio-${randomUUID()}@example.com`;

    const first = await createApprovedPayment();
    await unlockAndGenerate(
      desbloquearInput({
        visitorToken: first.token,
        paymentId: first.id,
        contactName: "Primeira compra",
        contactEmail: email,
      }),
    );
    const firstVisitor = await prisma.bioVisitor.findUnique({
      where: { token: first.token },
    });
    if (firstVisitor?.clientId) createdClientIds.push(firstVisitor.clientId);

    const second = await createApprovedPayment();
    await unlockAndGenerate(
      desbloquearInput({
        visitorToken: second.token,
        paymentId: second.id,
        contactName: "Segunda compra, mesma pessoa",
        contactEmail: email,
      }),
    );
    const secondVisitor = await prisma.bioVisitor.findUnique({
      where: { token: second.token },
    });

    expect(secondVisitor?.clientId).toBe(firstVisitor?.clientId);
    const count = await prisma.client.count({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        email: { equals: email, mode: "insensitive" },
      },
    });
    expect(count).toBe(1);
  });

  it("3. sem consentimento ou sem contato, nenhum Client é criado — retorno continua compatível", async () => {
    const { id: paymentId, token } = await createApprovedPayment();

    const result = await unlockAndGenerate(
      desbloquearInput({ visitorToken: token, paymentId, consent: false }),
    );

    expect(result.token).toBeTruthy();
    const visitor = await prisma.bioVisitor.findUnique({ where: { token } });
    expect(visitor?.clientId).toBeNull();
  });

  it("4. retry idempotente (mesmo paymentId 2x) devolve o mesmo token, sem criar um segundo Client", async () => {
    const { id: paymentId, token } = await createApprovedPayment();
    const email = `bio-${randomUUID()}@example.com`;
    const input = desbloquearInput({
      visitorToken: token,
      paymentId,
      contactName: "Retry",
      contactEmail: email,
    });

    const first = await unlockAndGenerate(input);
    const visitor = await prisma.bioVisitor.findUnique({ where: { token } });
    if (visitor?.clientId) createdClientIds.push(visitor.clientId);

    const second = await unlockAndGenerate(input);

    expect(second.token).toBe(first.token);
    const count = await prisma.client.count({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        email: { equals: email, mode: "insensitive" },
      },
    });
    expect(count).toBe(1);
  });
});
