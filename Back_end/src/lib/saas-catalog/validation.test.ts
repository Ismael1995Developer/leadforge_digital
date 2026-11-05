import { describe, expect, it } from "vitest";
import {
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
