import { describe, expect, it } from "vitest";
import { TITULO_MAX } from "@backend/lib/site";
import {
  LEGISPRO,
  LEGISPRO_CADASTRO_PATH,
  LEGISPRO_FAQ,
  LEGISPRO_SEO,
  legisproSoftwareSchema,
  legisproTextos,
  legisproWhatsappUrl,
} from "./legispro";

const todos = legisproTextos().join("\n").toLowerCase();

describe("landing do Legispro", () => {
  it("sem valor, prazo, resultado inventado ou promessa absoluta", () => {
    expect(todos).not.toMatch(/r\$/);
    expect(todos).not.toMatch(/\d+\s*%/);
    expect(todos).not.toMatch(/gr[áa]tis|checkout|assine|contrate/);
    expect(todos).not.toMatch(/aumente|dobre|garant|100%|sem falhas/);
  });

  it("o botão principal leva ao cadastro do produto certo", () => {
    expect(LEGISPRO_CADASTRO_PATH).toBe("/cadastro?produto=erp_juridico");
  });

  it("título dentro do limite e descrição preenchida", () => {
    expect(LEGISPRO_SEO.title.length).toBeLessThanOrEqual(TITULO_MAX);
    expect(LEGISPRO_SEO.description.length).toBeGreaterThan(50);
  });

  it("FAQ, WhatsApp e schema coerentes com o caminho", () => {
    expect(LEGISPRO_FAQ.length).toBeGreaterThanOrEqual(3);
    expect(legisproWhatsappUrl()).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
    const schema = legisproSoftwareSchema();
    expect(schema.url.endsWith(LEGISPRO.path)).toBe(true);
    expect(schema).not.toHaveProperty("offers");
  });
});
