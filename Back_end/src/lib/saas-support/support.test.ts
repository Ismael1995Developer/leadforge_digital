import { describe, expect, it } from "vitest";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_TICKET_TYPE,
  supportStatusOf,
} from "./types";
import { supportRequestIdSchema, supportRequestSchema } from "./validation";

const ok = {
  category: "BILLING",
  subject: "Cobrança duplicada",
  description: "Vi duas cobranças do mesmo plano neste mês.",
  idempotencyKey: "form-1234abcd",
};

describe("supportStatusOf", () => {
  it("sem ticket é Recebido; os status do ticket viram o que o cliente entende", () => {
    expect(supportStatusOf(null)).toBe("RECEIVED");
    expect(supportStatusOf("OPEN")).toBe("OPEN");
    expect(supportStatusOf("IN_QUEUE")).toBe("IN_PROGRESS");
    expect(supportStatusOf("IN_PROGRESS")).toBe("IN_PROGRESS");
    expect(supportStatusOf("WAITING")).toBe("WAITING");
    expect(supportStatusOf("RESOLVED")).toBe("RESOLVED");
    expect(supportStatusOf("CLOSED")).toBe("RESOLVED");
    expect(supportStatusOf("CANCELLED")).toBe("CANCELLED");
  });

  it("status desconhecido cai em Em análise, nunca em Resolvido", () => {
    expect(supportStatusOf("NOVO_STATUS")).toBe("OPEN");
  });
});

describe("categorias", () => {
  it("toda categoria tem rótulo e um tipo de ticket do espaço da agência", () => {
    const tiposDoEspaco = [
      "suporte",
      "solicitacao",
      "trafego",
      "site",
      "duvida",
    ];
    for (const c of SUPPORT_CATEGORIES) {
      expect(SUPPORT_CATEGORY_LABEL[c].length).toBeGreaterThan(3);
      expect(tiposDoEspaco).toContain(SUPPORT_TICKET_TYPE[c]);
    }
  });
});

describe("supportRequestSchema", () => {
  it("aceita o pedido completo", () => {
    expect(supportRequestSchema.safeParse(ok).success).toBe(true);
  });

  it("recusa campo extra: organização, autor e ticket nunca vêm do corpo", () => {
    for (const extra of [
      { organizationId: "x" },
      { requesterUserId: "x" },
      { ticketId: "x" },
      { space: "solar" },
    ]) {
      expect(
        supportRequestSchema.safeParse({ ...ok, ...extra }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });

  it("recusa assunto/descrição curtos ou longos e controle no assunto", () => {
    for (const bad of [
      { subject: "ab" },
      { subject: "a".repeat(121) },
      { subject: "a\nb c" },
      { description: "curta" },
      { description: "a".repeat(2001) },
      { description: "texto\u0000nulo válido?" },
      { category: "OUTRA" },
      { idempotencyKey: "curta" },
      { idempotencyKey: "tem espaço na chave" },
    ]) {
      expect(
        supportRequestSchema.safeParse({ ...ok, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("a descrição aceita quebra de linha", () => {
    expect(
      supportRequestSchema.safeParse({
        ...ok,
        description: "linha 1\nlinha 2 com mais detalhes",
      }).success,
    ).toBe(true);
  });
});

describe("supportRequestIdSchema", () => {
  it("aceita cuid e recusa o resto", () => {
    expect(
      supportRequestIdSchema.safeParse("cm" + "a".repeat(23)).success,
    ).toBe(true);
    for (const id of ["x", "../etc", "A".repeat(25), ""]) {
      expect(supportRequestIdSchema.safeParse(id).success, id).toBe(false);
    }
  });
});
