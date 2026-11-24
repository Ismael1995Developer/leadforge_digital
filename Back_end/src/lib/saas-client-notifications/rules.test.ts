import { describe, expect, it } from "vitest";
import {
  ALWAYS_ON,
  CLIENT_CATEGORIES,
  SUBJECT_PATTERN,
  defaultEnabled,
  isDeliverable,
} from "./types";
import { isSafeNotificationHref, notifyInputSchema } from "./validation";

describe("preferência (regra pura)", () => {
  it("promoções só com opt-in; as demais ligadas por padrão", () => {
    expect(defaultEnabled("PROMOTIONS")).toBe(false);
    for (const c of CLIENT_CATEGORIES.filter((x) => x !== "PROMOTIONS")) {
      expect(defaultEnabled(c)).toBe(true);
    }
    expect(
      isDeliverable({ category: "PROMOTIONS", critical: false }, undefined),
    ).toBe(false);
    expect(
      isDeliverable({ category: "PROMOTIONS", critical: false }, true),
    ).toBe(true);
  });
  it("crítica e categorias obrigatórias ignoram o desligar", () => {
    expect(isDeliverable({ category: "UPDATES", critical: true }, false)).toBe(
      true,
    );
    for (const c of ALWAYS_ON) {
      expect(isDeliverable({ category: c, critical: false }, false)).toBe(true);
    }
    expect(isDeliverable({ category: "UPDATES", critical: false }, false)).toBe(
      false,
    );
  });
  it("notificação crítica de promoção continua sendo entregue? só se marcada crítica", () => {
    expect(
      isDeliverable({ category: "PROMOTIONS", critical: true }, false),
    ).toBe(true);
  });
});

describe("link da notificação", () => {
  it("aceita só caminho do próprio produto", () => {
    expect(isSafeNotificationHref("leadforge_flow", "/flow/crm")).toBe(true);
    expect(isSafeNotificationHref("leadforge_flow", "/flow")).toBe(true);
    expect(isSafeNotificationHref("erp_juridico", "/painel/clientes")).toBe(
      true,
    );
  });
  it("recusa host, esquema, query, barra dupla e produto trocado", () => {
    for (const [p, h] of [
      ["leadforge_flow", "//evil.test"],
      ["leadforge_flow", "https://evil.test"],
      ["leadforge_flow", "/flow/crm?token=abc"],
      ["leadforge_flow", "/flow//x"],
      ["leadforge_flow", "/painel/clientes"],
      ["erp_juridico", "/flow/crm"],
      ["leadforge_flow", "/flow/../x"],
      ["outro", "/flow"],
    ] as const) {
      expect(isSafeNotificationHref(p, h)).toBe(false);
    }
  });
});

describe("entrada da notificação", () => {
  const base = {
    organizationId: "org1",
    productKey: "leadforge_flow" as const,
    category: "UPDATES" as const,
    title: "<b>Novidade</b>",
    body: "Texto",
    dedupKey: "k1",
  };
  it("limpa marcas de tag e aplica padrões", () => {
    const r = notifyInputSchema.safeParse(base);
    expect(r.success && r.data.title).toBe("Novidade");
    expect(r.success && r.data.critical).toBe(false);
  });
  it("recusa campo extra, link ruim e validade antes do início", () => {
    expect(notifyInputSchema.safeParse({ ...base, x: 1 }).success).toBe(false);
    expect(
      notifyInputSchema.safeParse({ ...base, href: "https://evil.test" })
        .success,
    ).toBe(false);
    expect(
      notifyInputSchema.safeParse({
        ...base,
        startsAt: new Date("2026-12-02"),
        expiresAt: new Date("2026-12-01"),
      }).success,
    ).toBe(false);
  });
  it("identificador da pessoa tem formato fechado", () => {
    expect(SUBJECT_PATTERN.test("lf:abc123")).toBe(true);
    expect(SUBJECT_PATTERN.test("lp:42")).toBe(true);
    expect(SUBJECT_PATTERN.test("xx:1")).toBe(false);
    expect(SUBJECT_PATTERN.test("lf:a b")).toBe(false);
  });
});
