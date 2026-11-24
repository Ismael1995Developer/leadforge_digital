import { describe, expect, it } from "vitest";
import { RETENTION_MONTHS, suggestedWaitlistTexts } from "./legal-texts";
import { waitlistCreateSchema } from "./admin";

describe("textos sugeridos da lista de espera", () => {
  const t = suggestedWaitlistTexts();

  it("cabem nos limites do formulário (finalidade 400, aceite 500)", () => {
    expect(t.purpose.length).toBeLessThanOrEqual(400);
    expect(t.consentText.length).toBeLessThanOrEqual(500);
  });

  it("dizem a finalidade, o direito de sair e o prazo de guarda", () => {
    expect(t.purpose).toMatch(/avisar/);
    expect(t.purpose).toMatch(/não vendemos/i);
    expect(t.consentText).toMatch(/sair da lista/);
    expect(t.consentText).toContain(`${RETENTION_MONTHS} meses`);
  });

  it("o prazo do texto acompanha o prazo configurado", () => {
    expect(suggestedWaitlistTexts(6).consentText).toContain("6 meses");
  });

  it("passam na validação de criação da lista", () => {
    const parsed = waitlistCreateSchema.safeParse({
      productKey: "erp_juridico",
      slug: "modulo-novo",
      campaign: "c",
      title: "Título",
      description: "Descrição",
      ...t,
    });
    expect(parsed.success).toBe(true);
  });
});
