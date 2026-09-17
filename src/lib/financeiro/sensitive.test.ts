import { describe, expect, it } from "vitest";
import {
  applySensitiveScope,
  isSensitiveInvoice,
  PARTNER_PAYOUT_CATEGORY,
  SENSITIVE_CATEGORIES,
  SENSITIVE_TERMS,
} from "./sensitive";

describe("isSensitiveInvoice", () => {
  it("o vínculo com o cargo marca remuneração", () => {
    expect(isSensitiveInvoice({ userSpaceRoleId: "role-1" })).toBe(true);
  });

  it("folha lançada À MÃO, sem vínculo, também é sensível", () => {
    // É o caso real do banco: 4 linhas de folha com userSpaceRoleId nulo.
    // Depender só do vínculo protegeria zero salários.
    expect(
      isSensitiveInvoice({
        category: "Folha de pagamento",
        userSpaceRoleId: null,
      }),
    ).toBe(true);
  });

  it("pagamento de terceiro e distribuição de lucro entram", () => {
    expect(isSensitiveInvoice({ category: "Terceiros" })).toBe(true);
    expect(isSensitiveInvoice({ category: "Distribuição de lucro" })).toBe(
      true,
    );
  });

  it("não se engana com caixa ou espaço em branco", () => {
    expect(isSensitiveInvoice({ category: "folha de pagamento" })).toBe(true);
    expect(isSensitiveInvoice({ category: "  Terceiros  " })).toBe(true);
  });

  it("custo operacional comum não é sensível", () => {
    expect(isSensitiveInvoice({ category: "Internet" })).toBe(false);
    expect(isSensitiveInvoice({ category: null })).toBe(false);
    expect(isSensitiveInvoice({})).toBe(false);
  });

  it("a categoria de distribuição está na lista protegida", () => {
    // O nome tem um dono só (este módulo) e `stats.ts` reexporta — assim o
    // cálculo e a proteção nunca divergem em silêncio.
    expect(SENSITIVE_CATEGORIES).toContain(PARTNER_PAYOUT_CATEGORY);
  });
});

describe("applySensitiveScope", () => {
  it("com permissão, o where passa intacto", () => {
    const base = { tenantId: "t1", space: "marketing" };
    expect(applySensitiveScope(base, true)).toBe(base);
  });

  it("sem permissão, acrescenta o filtro sem perder o where original", () => {
    const base = { tenantId: "t1", space: "marketing" };
    const escopado = applySensitiveScope(base, false);
    expect(escopado.AND).toHaveLength(2);
    expect((escopado.AND as object[])[0]).toEqual(base);
    // O filtro exige: sem vínculo com cargo E (revisado como operacional OU
    // não revisado e sem nenhum termo de remuneração no texto). Os dois ramos
    // do OR são os três estados de `confidential` — a mesma precedência de
    // `isSensitiveInvoice`, para os dois lados nunca divergirem.
    const filtro = (escopado.AND as Record<string, unknown>[])[1];
    expect(filtro.userSpaceRoleId).toBeNull();
    const ramos = filtro.OR as Record<string, unknown>[];
    expect(ramos).toHaveLength(2);
    expect(ramos[0]).toEqual({ confidential: false });
    // O ramo do "não revisado" traz uma cláusula por termo da lista.
    const naoRevisado = ramos[1].AND as Record<string, unknown>[];
    expect(naoRevisado[0]).toEqual({ confidential: null });
    expect((naoRevisado[1].AND as unknown[]).length).toBe(
      SENSITIVE_TERMS.length,
    );
  });

  it("o filtro é de BANCO, não de tela — é o que faz o total fechar", () => {
    const escopado = applySensitiveScope({ space: "marketing" }, false);
    // Serializável para o Prisma: nada de função ou predicado JS.
    expect(() => JSON.stringify(escopado)).not.toThrow();
  });
});
