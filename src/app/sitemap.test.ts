import { describe, expect, it } from "vitest";
import sitemap from "./sitemap";
import { absoluteUrl } from "@backend/lib/site";

describe("sitemap — lastmod", () => {
  const entradas = sitemap();

  it("toda URL tem data de atualização própria, no formato AAAA-MM-DD", () => {
    for (const e of entradas) {
      expect(e.lastModified, e.url).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("nenhuma data no futuro", () => {
    const hoje = new Date().toISOString().slice(0, 10);
    for (const e of entradas) {
      expect(String(e.lastModified) <= hoje, e.url).toBe(true);
    }
  });

  it("não volta a ser a mesma data em todas as páginas", () => {
    const datas = new Set(entradas.map((e) => e.lastModified));
    expect(datas.size).toBeGreaterThan(1);
  });

  it("página regional sem data própria herda a da região", () => {
    const porUrl = new Map(entradas.map((e) => [e.url, e.lastModified]));
    expect(porUrl.get(absoluteUrl("/atendimento/rs/caxias-do-sul"))).toBe(
      "2026-10-12",
    );
    expect(porUrl.get(absoluteUrl("/atendimento/rs"))).toBe("2026-10-06");
  });
});
