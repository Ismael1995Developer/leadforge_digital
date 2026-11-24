import { describe, expect, it } from "vitest";
import {
  offerPatchBodySchema,
  organizationIdSchema,
  organizationListQuerySchema,
} from "./validation";

describe("consulta SaaS — validação", () => {
  it("aceita página e produto e descarta busca vazia", () => {
    const parsed = organizationListQuerySchema.parse({
      page: "2",
      pageSize: "50",
      q: "  ",
      product: "erp_juridico",
    });
    expect(parsed).toEqual({
      page: 2,
      pageSize: 50,
      product: "erp_juridico",
    });
  });

  it("recusa página zero, tamanho acima de 50 e produto desconhecido", () => {
    expect(organizationListQuerySchema.safeParse({ page: "0" }).success).toBe(
      false,
    );
    expect(
      organizationListQuerySchema.safeParse({ pageSize: "51" }).success,
    ).toBe(false);
    expect(
      organizationListQuerySchema.safeParse({ product: "leadforge" }).success,
    ).toBe(false);
  });

  it("id curto ou com outro caractere não passa", () => {
    expect(organizationIdSchema.safeParse("curto").success).toBe(false);
    expect(organizationIdSchema.safeParse("org/../admin").success).toBe(false);
    expect(organizationIdSchema.safeParse("org_missing_00000001").success).toBe(
      true,
    );
  });
});

describe("patch da oferta — recursos extras (029)", () => {
  const head = {
    baseVersionId: "ver_00000001",
    reason: "Criar recurso extra de teste",
  };
  const extra = {
    stack: "add",
    moduleKey: "flow.crm",
    metric: "openDeals",
    amount: 5,
    packages: ["plus"],
    monthlyCents: 1900,
  };
  const ok = (addons: unknown) =>
    offerPatchBodySchema.safeParse({ ...head, addons }).success;

  it("aceita criar, editar e remover (null) um extra", () => {
    expect(ok({ usuario_extra: extra })).toBe(true);
    expect(ok({ usuario_extra: null })).toBe(true);
  });

  it("recusa chave inválida, campo desconhecido, preço zero e pacote vazio ou repetido", () => {
    expect(ok({ "Usuario Extra": extra })).toBe(false);
    expect(ok({ usuario_extra: { ...extra, desconto: 1 } })).toBe(false);
    expect(ok({ usuario_extra: { ...extra, monthlyCents: 0 } })).toBe(false);
    expect(ok({ usuario_extra: { ...extra, packages: [] } })).toBe(false);
    expect(ok({ usuario_extra: { ...extra, packages: ["gold"] } })).toBe(false);
    expect(
      ok({
        usuario_extra: {
          ...extra,
          packages: ["free", "plus", "premium", "plus"],
        },
      }),
    ).toBe(false);
  });

  // Bug-040: o Essencial (free) pago aceita extra (028.2) e a tela manda
  // "Máximo por cliente" e "Cobrar proporcional" (042.3); a borda recusava os três.
  it("aceita o Essencial (free) nos planos do extra — a regra do Basic pago fica no núcleo", () => {
    expect(
      ok({
        usuario_extra: { ...extra, packages: ["free", "plus", "premium"] },
      }),
    ).toBe(true);
  });

  it("aceita maxUnits (1 a 10) e immediate", () => {
    expect(ok({ usuario_extra: { ...extra, maxUnits: 4 } })).toBe(true);
    expect(ok({ usuario_extra: { ...extra, immediate: true } })).toBe(true);
    expect(ok({ usuario_extra: { ...extra, maxUnits: 0 } })).toBe(false);
    expect(ok({ usuario_extra: { ...extra, maxUnits: 11 } })).toBe(false);
    expect(ok({ usuario_extra: { ...extra, maxUnits: 1.5 } })).toBe(false);
    expect(ok({ usuario_extra: { ...extra, immediate: "sim" } })).toBe(false);
  });
});
