/**
 * Concessão `CONSOLIDATED` (Feature-005) contra o Postgres real de TESTE:
 * só agente de IA, só no espaço hub, independente de READ, e revogada quando
 * o conjunto salvo do espaço não a inclui.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/financeiro/access-grants.consolidated
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  hasConsolidatedGrant,
  listFinanceGrants,
  setFinanceGrants,
} from "./access-grants";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const run = randomUUID().slice(0, 8);
const T = `fin-consol-${run}`;
const SCOPE = { tenantId: T, actorId: `dono-${run}`, master: false };
const IA = `ia-${run}`;
const PESSOA = `pessoa-${run}`;

beforeAll(async () => {
  requireTestDatabaseUrl();
  await prisma.tenant.create({ data: { id: T, slug: T, name: T } });
  for (const [id, kind] of [
    [IA, "AI"],
    [PESSOA, "HUMAN"],
  ] as const) {
    await prisma.user.create({
      data: {
        id,
        email: `${id}@teste.invalid`,
        password: "x",
        name: id,
        role: "colaborador",
        kind,
        spaces: ["marketing", "myfamily"],
      },
    });
    await prisma.tenantMembership.create({
      data: { tenantId: T, userId: id, role: "member" },
    });
  }
});

afterAll(async () => {
  await prisma.financeAccessGrant.deleteMany({ where: { tenantId: T } });
  await prisma.userActivityEvent.deleteMany({ where: { tenantId: T } });
  await prisma.user.deleteMany({ where: { id: { in: [IA, PESSOA] } } });
  await prisma.tenant.delete({ where: { id: T } });
});

describe("CONSOLIDATED", () => {
  it("agente recebe no hub, sem precisar de READ, e a tela oferece a opção só ali", async () => {
    const spaces = await setFinanceGrants(
      IA,
      "marketing",
      ["CONSOLIDATED"],
      SCOPE,
    );
    const hub = spaces.find((s) => s.space === "marketing");
    expect(hub).toMatchObject({
      capabilities: ["CONSOLIDATED"],
      consolidatedAllowed: true,
    });
    expect(
      spaces.filter((s) => s.consolidatedAllowed).map((s) => s.space),
    ).toEqual(["marketing"]);
    await expect(hasConsolidatedGrant(T, IA)).resolves.toBe(true);
  });

  it("salvar o espaço sem a opção revoga a visão (a linha fica no histórico)", async () => {
    await setFinanceGrants(IA, "marketing", ["READ"], SCOPE);
    await expect(hasConsolidatedGrant(T, IA)).resolves.toBe(false);
    const revogada = await prisma.financeAccessGrant.findFirst({
      where: { tenantId: T, userId: IA, capability: "CONSOLIDATED" },
    });
    expect(revogada?.revokedAt).not.toBeNull();
  });

  it("fora do hub é recusada e nada é gravado", async () => {
    await expect(
      setFinanceGrants(IA, "myfamily", ["CONSOLIDATED"], SCOPE),
    ).rejects.toThrow(/só no espaço/);
    const ativas = await prisma.financeAccessGrant.count({
      where: { tenantId: T, userId: IA, space: "myfamily", revokedAt: null },
    });
    expect(ativas).toBe(0);
  });

  it("pessoa nunca recebe, e a tela não oferece a opção", async () => {
    await expect(
      setFinanceGrants(PESSOA, "marketing", ["READ", "CONSOLIDATED"], SCOPE),
    ).rejects.toThrow(/só para agentes de IA/);
    const spaces = await listFinanceGrants(PESSOA, SCOPE);
    expect(spaces.every((s) => !s.consolidatedAllowed)).toBe(true);
    await expect(hasConsolidatedGrant(T, PESSOA)).resolves.toBe(false);
  });
});
