/**
 * Feature-036 — quem abre o checkout do LegisPro (PostgreSQL real, leadforge_test).
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { loadCheckoutState, maskDocument } from "./state";

requireTestDatabaseUrl();

const ids: string[] = [];

async function user(opts: { master?: boolean; draft?: boolean } = {}) {
  const row = await prisma.user.create({
    data: {
      email: `checkout-${randomUUID().slice(0, 8)}@exemplo.test`,
      password: "x",
      name: "Pessoa Checkout",
      role: "colaborador",
      kind: "HUMAN",
      isMasterAdmin: opts.master ?? false,
      emailVerifiedAt: new Date(),
    },
  });
  ids.push(row.id);
  if (opts.draft) {
    await prisma.saasSignupDraft.create({
      data: {
        userId: row.id,
        organizationName: "Escritório Checkout",
        productKey: "erp_juridico",
        contactName: "Maria da Silva",
        personType: "PF",
        cpfCnpj: "52998224725",
        packageCode: "plus",
        billingCycle: "yearly",
      },
    });
  }
  return row.id;
}

afterAll(async () => {
  await prisma.saasSignupDraft.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe("estado do checkout (Feature-036)", () => {
  it("sem sessão: cadastro + pagamento na mesma tela", async () => {
    expect(await loadCheckoutState(null, prisma)).toEqual({ kind: "anon" });
  });

  it("Master: mensagem própria, nunca o formulário", async () => {
    expect(
      await loadCheckoutState(await user({ master: true }), prisma),
    ).toEqual({
      kind: "master",
    });
  });

  it("e-mail confirmado sem organização: plano do rascunho e documento mascarado", async () => {
    const state = await loadCheckoutState(await user({ draft: true }), prisma);
    expect(state).toMatchObject({
      kind: "needs_org",
      organizationName: "Escritório Checkout",
      draftPlan: { plano: "plus", ciclo: "yearly" },
      contact: { fullName: "Maria da Silva", documentMasked: "•••.•••.247-25" },
    });
    // o documento inteiro nunca volta
    expect(JSON.stringify(state)).not.toContain("52998224725");
  });

  it("máscara de CPF e CNPJ", () => {
    expect(maskDocument("52998224725")).toBe("•••.•••.247-25");
    expect(maskDocument("11222333000181")).toBe("••.•••.•••/0001-81");
    expect(maskDocument(null)).toBeNull();
    expect(maskDocument("123")).toBeNull();
  });
});
