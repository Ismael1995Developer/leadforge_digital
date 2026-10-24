/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `listDealOptions` (PR10 — busca leve de Negócio no
 * StartMeetingModal, hotfix pós-#290): tenant/space corretos (nunca
 * hardcoded), Deal WON/LOST aparecendo nas opções (Meeting é contexto
 * histórico/operacional, nunca uma transição comercial — não deve mais
 * excluir etapas terminais), `clientName` resolvido em lote e sempre
 * escopado (nunca vaza nome de Client de outro tenant/space), e busca (`q`).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.listDealOptions.integration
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
  };
});
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { listDealOptions } from "./repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const OTHER_SPACE = "solar";

const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdTenantIds: string[] = [];

async function createTestClient(opts?: { space?: string; tenantId?: string }) {
  const client = await prisma.client.create({
    data: {
      tenantId: opts?.tenantId ?? TENANT_ID,
      space: opts?.space ?? SPACE,
      companyName: `Cliente de teste (listDealOptions) ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(opts?: {
  clientId?: string | null;
  space?: string;
  tenantId?: string;
  stage?:
    | "NEW_LEAD"
    | "CONTACTED"
    | "DIAGNOSIS"
    | "PROPOSAL_SENT"
    | "NEGOTIATION"
    | "WON"
    | "LOST";
  title?: string;
}) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: opts?.tenantId ?? TENANT_ID,
      space: opts?.space ?? SPACE,
      title: opts?.title ?? `Negócio de teste ${randomUUID()}`,
      clientId: opts?.clientId ?? null,
      stage: opts?.stage ?? "NEW_LEAD",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function createTestTenant() {
  const tenant = await prisma.tenant.create({
    data: {
      slug: `tenant-test-${randomUUID()}`,
      name: "Tenant de teste (listDealOptions)",
    },
  });
  createdTenantIds.push(tenant.id);
  return tenant;
}

afterEach(async () => {
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
  const dealIds = createdDealIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const tenantIds = createdTenantIds.splice(0);
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  if (tenantIds.length) {
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  }
});

describe("listDealOptions — hotfix pós-#290", () => {
  it("Deal WON aparece nas opções (Meeting é contexto histórico, não bloqueia por etapa terminal)", async () => {
    const won = await createTestDeal({ stage: "WON", title: "Negócio Ganho" });

    const options = await listDealOptions(undefined);

    expect(options.some((o) => o.id === won.id)).toBe(true);
  });

  it("Deal LOST também aparece nas opções", async () => {
    const lost = await createTestDeal({
      stage: "LOST",
      title: "Negócio Perdido",
    });

    const options = await listDealOptions(undefined);

    expect(options.some((o) => o.id === lost.id)).toBe(true);
  });

  it("clientName é resolvido em lote e corretamente escopado (tenant/space)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal({
      clientId: client.id,
      title: "Negócio com cliente",
    });

    const options = await listDealOptions(undefined);
    const found = options.find((o) => o.id === deal.id);

    expect(found?.clientId).toBe(client.id);
    expect(found?.clientName).toBe(client.companyName);
  });

  it("Deal aponta pra Client de outro espaço: clientId aparece, mas clientName NUNCA vaza (não resolvido fora do escopo)", async () => {
    const otherSpaceClient = await createTestClient({ space: OTHER_SPACE });
    const deal = await createTestDeal({
      clientId: otherSpaceClient.id,
      title: "Negócio com cliente de outro espaço",
    });

    const options = await listDealOptions(undefined);
    const found = options.find((o) => o.id === deal.id);

    expect(found?.clientId).toBe(otherSpaceClient.id);
    expect(found?.clientName).toBeNull();
  });

  it("busca por título (q) filtra corretamente", async () => {
    const deal = await createTestDeal({
      title: `Negócio Único ${randomUUID()}`,
    });

    const options = await listDealOptions(deal.title);

    expect(options).toHaveLength(1);
    expect(options[0].id).toBe(deal.id);
  });

  it("cross-tenant: Deal de outro tenant nunca aparece nas opções do tenant atual", async () => {
    const tenantB = await createTestTenant();
    const dealB = await createTestDeal({
      tenantId: tenantB.id,
      title: "Negócio do tenant B",
    });

    // Contexto ainda é o tenant A (leadforge) — Deal do tenant B não deve
    // aparecer.
    const optionsA = await listDealOptions(undefined);
    expect(optionsA.some((o) => o.id === dealB.id)).toBe(false);

    // Trocando pro tenant B, o Deal aparece — prova que o filtro é real,
    // não decorativo.
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);
    const optionsB = await listDealOptions(undefined);
    expect(optionsB.some((o) => o.id === dealB.id)).toBe(true);
  });
});
