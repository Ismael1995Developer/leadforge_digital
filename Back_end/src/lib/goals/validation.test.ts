/**
 * Borda das metas (GOALS.2): corpo `.strict()`, métrica só da primeira onda,
 * valores inteiros >= 0 e nada de tenant/espaço/campo de sistema vindo do
 * usuário.
 */

import { describe, expect, it } from "vitest";
import {
  GOAL_REASON_MAX,
  GOAL_TARGET_MAX,
  goalArchiveSchema,
  goalCreateSchema,
  goalListQuerySchema,
  goalUpdateSchema,
} from "./validation";

const valido = { year: 2030, metric: "SALES_COUNT", annualTarget: 120 };

describe("goalCreateSchema", () => {
  it("aceita o mínimo e trata motivo vazio como ausente", () => {
    expect(goalCreateSchema.parse({ ...valido, reason: "  " })).toEqual(valido);
    expect(
      goalCreateSchema.parse({ ...valido, distribution: "UNIFORM" }),
    ).toMatchObject({ distribution: "UNIFORM" });
  });

  it.each([
    "tenantId",
    "space",
    "createdById",
    "createdAt",
    "updatedAt",
    "closedAt",
    "realizedAtClose",
    "version",
    "archivedAt",
  ])("recusa %s no corpo (mass assignment)", (campo) => {
    expect(
      goalCreateSchema.safeParse({ ...valido, [campo]: "x" }).success,
    ).toBe(false);
  });

  it("ano fora de 2000–2100 ou fracionário é inválido", () => {
    for (const year of [1999, 2101, 2030.5, "2030"]) {
      expect(goalCreateSchema.safeParse({ ...valido, year }).success).toBe(
        false,
      );
    }
  });

  it("meta negativa, fracionária, texto ou acima do INTEGER é inválida", () => {
    for (const annualTarget of [-1, 1.5, "100", GOAL_TARGET_MAX + 1]) {
      expect(
        goalCreateSchema.safeParse({ ...valido, annualTarget }).success,
      ).toBe(false);
    }
    expect(
      goalCreateSchema.safeParse({ ...valido, annualTarget: 0 }).success,
    ).toBe(true);
  });

  it("só métricas da primeira onda; nada de string livre", () => {
    for (const metric of [
      "REVENUE_RECEIVED",
      "SALES_COUNT",
      "NEW_LEADS",
      "PROPOSALS_SENT",
      "HOURS_BILLABLE",
      "BILLABLE_VALUE",
    ]) {
      expect(goalCreateSchema.safeParse({ ...valido, metric }).success).toBe(
        true,
      );
    }
    for (const metric of ["NEW_CLIENTS", "MRR", "sales_count", "'; DROP"]) {
      expect(goalCreateSchema.safeParse({ ...valido, metric }).success).toBe(
        false,
      );
    }
  });

  it("distribuição manual ainda não é aceita", () => {
    expect(
      goalCreateSchema.safeParse({ ...valido, distribution: "MANUAL" }).success,
    ).toBe(false);
  });

  it("motivo acima do limite é recusado", () => {
    expect(
      goalCreateSchema.safeParse({
        ...valido,
        reason: "x".repeat(GOAL_REASON_MAX + 1),
      }).success,
    ).toBe(false);
  });

  it("corpo ausente (JSON inválido vira null) é 400, não 500", () => {
    expect(goalCreateSchema.safeParse(null).success).toBe(false);
  });
});

describe("goalUpdateSchema / goalArchiveSchema", () => {
  it("edição exige version e só muda a meta anual", () => {
    expect(
      goalUpdateSchema.parse({
        version: 1,
        annualTarget: 10,
        reason: "ajuste",
      }),
    ).toEqual({ version: 1, annualTarget: 10, reason: "ajuste" });
    expect(goalUpdateSchema.safeParse({ annualTarget: 10 }).success).toBe(
      false,
    );
    for (const campo of [
      "year",
      "metric",
      "tenantId",
      "space",
      "createdById",
      "distribution",
    ]) {
      expect(
        goalUpdateSchema.safeParse({
          version: 1,
          annualTarget: 10,
          [campo]: "x",
        }).success,
      ).toBe(false);
    }
    expect(
      goalUpdateSchema.safeParse({ version: 0, annualTarget: 10 }).success,
    ).toBe(false);
  });

  it("arquivar exige version e aceita só o motivo", () => {
    expect(goalArchiveSchema.parse({ version: 3 })).toEqual({ version: 3 });
    expect(goalArchiveSchema.safeParse({}).success).toBe(false);
    expect(
      goalArchiveSchema.safeParse({ version: 3, archivedAt: "2030-01-01" })
        .success,
    ).toBe(false);
  });
});

describe("goalListQuerySchema", () => {
  it("ano opcional (da query string) e includeArchived só true/false", () => {
    expect(goalListQuerySchema.parse({ year: "2030" })).toEqual({ year: 2030 });
    expect(goalListQuerySchema.parse({})).toEqual({});
    expect(
      goalListQuerySchema.safeParse({ includeArchived: "sim" }).success,
    ).toBe(false);
    expect(goalListQuerySchema.safeParse({ tenantId: "x" }).success).toBe(
      false,
    );
  });
});
